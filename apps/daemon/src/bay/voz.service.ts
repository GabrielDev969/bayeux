import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { AUDIO_VOZ, type EstadoVoz, type Transcricao } from '@bayeux/core';
import { access, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { EventosService } from '../eventos/eventos.service';
import { ehFantasma } from './conversa';

/** Whisper small multilíngue (q8), via transformers.js e onnxruntime-node: bom em português, ~1 s para 10 s de fala no Mac (D-017). */
export const MODELO_VOZ = 'onnx-community/whisper-small';
const TAMANHO_MB = 250;
const MARCA = 'pronto.json';

/** Quem transcreve: o Whisper local, ou um falso nos testes (`BAYEUX_VOZ=fake`). */
export interface Transcritor {
  /** Baixa e carrega o modelo em `dir`; `progresso` de 0 a 1. */
  preparar(dir: string, baixar: boolean, progresso: (fracao: number) => void): Promise<void>;
  transcrever(audio: Float32Array): Promise<string>;
}

type Pipeline = (audio: Float32Array, opcoes: Record<string, unknown>) => Promise<{ text: string } | { text: string }[]>;

/** Whisper local pelo transformers.js; o modelo fica em `~/.bayeux/modelos/voz`. */
export class TranscritorWhisper implements Transcritor {
  private asr: Pipeline | null = null;

  async preparar(dir: string, baixar: boolean, progresso: (fracao: number) => void): Promise<void> {
    if (this.asr) return;
    const { pipeline, env } = await import('@huggingface/transformers');
    env.cacheDir = dir;
    // Fora do download confirmado pelo usuário, nada sai da máquina.
    env.allowRemoteModels = baixar;
    const arquivos = new Map<string, { carregado: number; total: number }>();
    const asr = await pipeline('automatic-speech-recognition', MODELO_VOZ, {
      dtype: 'q8',
      progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status !== 'progress' || !p.file || !p.total) return;
        arquivos.set(p.file, { carregado: p.loaded ?? 0, total: p.total });
        const soma = [...arquivos.values()].reduce((a, x) => ({ c: a.c + x.carregado, t: a.t + x.total }), { c: 0, t: 0 });
        progresso(Math.min(1, soma.c / Math.max(soma.t, TAMANHO_MB * 1024 * 1024)));
      },
    });
    this.asr = asr as unknown as Pipeline;
  }

  async transcrever(audio: Float32Array): Promise<string> {
    if (!this.asr) throw new Error('O modelo de voz não está carregado.');
    // Fala longa: janelas de 30 s com sobreposição (sem isso o Whisper só lê os primeiros 30 s).
    const r = await this.asr(audio, { language: 'portuguese', task: 'transcribe', chunk_length_s: 30, stride_length_s: 5 });
    return (Array.isArray(r) ? r.map((x) => x.text).join(' ') : r.text).trim();
  }
}

/** Testes e e2e: sem download, devolve um texto fixo (ou `BAYEUX_VOZ_TEXTO`). */
export class TranscritorFalso implements Transcritor {
  /** O que a próxima transcrição devolve (os testes trocam). */
  constructor(public texto = process.env.BAYEUX_VOZ_TEXTO ?? 'Olá, Bay, o que temos para hoje?') {}
  preparar(_dir: string, _baixar: boolean, progresso: (fracao: number) => void): Promise<void> {
    progresso(1);
    return Promise.resolve();
  }
  /** Quantas transcrições foram pedidas (os testes conferem que silêncio e teclado não chegam aqui). */
  chamadas = 0;
  transcrever(_audio: Float32Array): Promise<string> {
    this.chamadas++;
    return Promise.resolve(this.texto);
  }
}

/**
 * Voz do Bay (v0.11, D-017): o modelo só é baixado quando o usuário confirma; o áudio chega como WAV
 * 16 kHz mono, é transcrito na máquina e não é guardado.
 */
@Injectable()
export class VozService {
  private readonly logger = new Logger('Voz');
  private readonly transcritor: Transcritor;
  private estadoAtual: EstadoVoz = { modelo: 'ausente', progresso: null, tamanhoMb: TAMANHO_MB, nome: 'Whisper small (português)', erro: null };
  private baixando: Promise<void> | null = null;
  private fila: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
    private readonly eventos: EventosService,
  ) {
    this.transcritor = opcoes.transcritor ?? (process.env.BAYEUX_VOZ === 'fake' ? new TranscritorFalso() : new TranscritorWhisper());
  }

  private get dir(): string {
    return join(this.opcoes.dirBase, 'modelos', 'voz');
  }

  /** Com o modelo baixado, já o carrega em segundo plano (a primeira carga leva alguns segundos). */
  async estado(aquecer = false): Promise<EstadoVoz> {
    if (this.estadoAtual.modelo === 'ausente' && (await existe(join(this.dir, MARCA)))) this.mudar({ modelo: 'pronto' }, false);
    if (aquecer && this.estadoAtual.modelo === 'pronto') {
      this.fila = this.fila.then(() => this.transcritor.preparar(this.dir, false, () => undefined)).catch((e: Error) => this.logger.warn(`Modelo de voz: ${e.message}`));
    }
    return this.estadoAtual;
  }

  /** Download confirmado pelo usuário; o progresso vai pelo evento `bay.voz`. */
  async baixar(): Promise<EstadoVoz> {
    const atual = await this.estado();
    if (atual.modelo === 'pronto' || this.baixando) return atual;
    this.mudar({ modelo: 'baixando', progresso: 0, erro: null });
    this.baixando = (async () => {
      try {
        await mkdir(this.dir, { recursive: true });
        let ultimo = 0;
        await this.transcritor.preparar(this.dir, true, (f) => {
          // Um evento a cada 2%: o bastante para a barra andar.
          if (f - ultimo >= 0.02 || f === 1) {
            ultimo = f;
            this.mudar({ progresso: f });
          }
        });
        await writeFile(join(this.dir, MARCA), JSON.stringify({ modelo: MODELO_VOZ, em: new Date().toISOString() }));
        this.mudar({ modelo: 'pronto', progresso: null });
      } catch (erro) {
        this.logger.warn(`Falha ao baixar o modelo de voz: ${(erro as Error).message}`);
        await rm(join(this.dir, MARCA), { force: true });
        this.mudar({ modelo: 'erro', progresso: null, erro: `Não consegui baixar o modelo de voz: ${(erro as Error).message}` });
      } finally {
        this.baixando = null;
      }
    })();
    return this.estadoAtual;
  }

  /** Transcreve um WAV PCM 16 bits, mono, 16 kHz (até 60 s). Uma transcrição por vez. */
  async transcrever(wav: Buffer): Promise<Transcricao> {
    const r = await this.naFila(lerWav(wav));
    await this.diagnostico('wav', lerWav(wav), [r.texto, `fantasma: ${ehFantasma(r.texto)}`]);
    // Ruído vira frase no Whisper ("E aí", "..."): isso não vai para o Bay.
    return ehFantasma(r.texto) ? { ...r, texto: '' } : r;
  }

  /**
   * Diagnóstico da voz, só em dev: com BAYEUX_VOZ_DIAGNOSTICO=/pasta, guarda cada trecho recebido (WAV) e o
   * que foi entendido (.txt), para testar o reconhecimento com a voz real do usuário. Sem a variável, nada
   * é gravado (a regra da escuta de fundo).
   */
  async diagnostico(tipo: string, audio: Float32Array, linhas: string[]): Promise<void> {
    const dir = process.env.BAYEUX_VOZ_DIAGNOSTICO;
    if (!dir) return;
    try {
      await mkdir(dir, { recursive: true });
      const base = join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${tipo}`);
      await writeFile(`${base}.wav`, codificarWav(audio));
      await writeFile(`${base}.txt`, linhas.join('\n') + '\n');
    } catch (erro) {
      this.logger.warn(`Diagnóstico da voz: ${(erro as Error).message}`);
    }
  }

  /** Transcreve áudio já em PCM 16 kHz (a escuta, D-021). Uma transcrição por vez. */
  async transcreverAudio(audio: Float32Array): Promise<string> {
    return (await this.naFila(audio)).texto;
  }

  private naFila(audio: Float32Array): Promise<Transcricao> {
    const tarefa = this.fila.then(async () => {
      if ((await this.estado()).modelo !== 'pronto') throw new ConflictException({ mensagem: 'Baixe o modelo de voz antes de falar com o Bay.' });
      const inicio = Date.now();
      await this.transcritor.preparar(this.dir, false, () => undefined);
      const texto = await this.transcritor.transcrever(audio);
      return { texto, duracaoMs: Date.now() - inicio };
    });
    this.fila = tarefa.catch(() => undefined);
    return tarefa;
  }

  private mudar(m: Partial<EstadoVoz>, emitir = true): void {
    this.estadoAtual = { ...this.estadoAtual, ...m };
    if (emitir) this.eventos.emitir({ tipo: 'bay.voz', voz: this.estadoAtual });
  }
}

/** Confere o cabeçalho e devolve as amostras em ponto flutuante (-1 a 1). */
export function lerWav(buf: Buffer): Float32Array {
  const erro = (m: string) => new BadRequestException({ mensagem: `Áudio inválido: ${m}` });
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw erro('envie um WAV.');
  if (buf.length > AUDIO_VOZ.maxBytes) throw erro(`no máximo ${AUDIO_VOZ.maxSegundos} segundos.`);
  // Procura os blocos "fmt " e "data" (podem vir outros no meio).
  let pos = 12;
  let formato: { canais: number; taxa: number; bits: number; codigo: number } | null = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const tamanho = buf.readUInt32LE(pos + 4);
    const corpo = pos + 8;
    if (id === 'fmt ') {
      formato = { codigo: buf.readUInt16LE(corpo), canais: buf.readUInt16LE(corpo + 2), taxa: buf.readUInt32LE(corpo + 4), bits: buf.readUInt16LE(corpo + 14) };
    } else if (id === 'data') {
      if (!formato) throw erro('falta o bloco de formato.');
      if (formato.codigo !== 1 || formato.bits !== 16 || formato.canais !== 1 || formato.taxa !== AUDIO_VOZ.taxa) {
        throw erro('use PCM 16 bits, mono, 16 kHz.');
      }
      const fim = Math.min(buf.length, corpo + tamanho);
      const n = Math.floor((fim - corpo) / 2);
      if (n === 0) throw erro('sem som.');
      const amostras = new Float32Array(n);
      for (let i = 0; i < n; i++) amostras[i] = buf.readInt16LE(corpo + i * 2) / 32768;
      return amostras;
    }
    pos = corpo + tamanho + (tamanho % 2);
  }
  throw erro('falta o bloco de dados.');
}

async function existe(caminho: string): Promise<boolean> {
  try {
    await access(caminho);
    return true;
  } catch {
    return false;
  }
}

/** WAV PCM 16 bits mono 16 kHz (diagnóstico). */
export function codificarWav(amostras: Float32Array): Buffer {
  const b = Buffer.alloc(44 + amostras.length * 2);
  b.write('RIFF', 0, 'ascii');
  b.writeUInt32LE(36 + amostras.length * 2, 4);
  b.write('WAVE', 8, 'ascii');
  b.write('fmt ', 12, 'ascii');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(AUDIO_VOZ.taxa, 24);
  b.writeUInt32LE(AUDIO_VOZ.taxa * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'ascii');
  b.writeUInt32LE(amostras.length * 2, 40);
  for (let i = 0; i < amostras.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, amostras[i]!)) * 32767), 44 + i * 2);
  return b;
}
