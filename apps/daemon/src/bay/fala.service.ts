import { ConflictException, Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { textoParaFalar, type EstadoFala } from '@bayeux/core';
import { access, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { EventosService } from '../eventos/eventos.service';
import { baixarFontes, codificarWav, FONTES_FALA, frases, gravar, LICENCAS_FALA } from './piper';

const TAMANHO_MB = 82;
const MARCA = 'pronto.json';
/** Pausa entre frases, em segundos. */
const PAUSA = 0.18;

/** Quem sintetiza: a Piper local ("faber"), ou um falso nos testes (`BAYEUX_VOZ=fake`). */
export interface Sintetizador {
  /** Baixa (se `baixar`) e carrega a voz em `dir`; `progresso` de 0 a 1. */
  preparar(dir: string, baixar: boolean, progresso: (fracao: number) => void): Promise<void>;
  /** Áudio de uma frase, em ponto flutuante, e a taxa de amostragem. */
  sintetizar(frase: string): Promise<{ amostras: Float32Array; taxa: number }>;
  fechar?(): Promise<void>;
}

interface ConfigPiper {
  audio: { sample_rate: number };
  espeak: { voice: string };
  inference: { noise_scale: number; length_scale: number; noise_w: number };
}

type Ort = typeof import('onnxruntime-node');
type Sessao = Awaited<ReturnType<Ort['InferenceSession']['create']>>;

/** Piper local: fonemas pelo espeak-ng (numa thread) e áudio pelo onnxruntime-node, sem rede depois do download. */
export class SintetizadorPiper implements Sintetizador {
  private ort: Ort | null = null;
  private sessao: Sessao | null = null;
  private config: ConfigPiper | null = null;
  private worker: Worker | null = null;
  private pedidos = new Map<number, { ok: (ids: number[]) => void; falha: (e: Error) => void }>();
  private proximo = 0;
  private dir = '';

  async preparar(dir: string, baixar: boolean, progresso: (fracao: number) => void): Promise<void> {
    if (baixar) await baixarFontes(FONTES_FALA, dir, progresso);
    if (this.sessao) return;
    this.dir = dir;
    this.config = JSON.parse(await readFile(join(dir, 'faber.onnx.json'), 'utf8')) as ConfigPiper;
    this.ort ??= await import('onnxruntime-node');
    this.sessao = await this.ort.InferenceSession.create(join(dir, 'faber.onnx'));
  }

  private fonemas(texto: string): Promise<number[]> {
    if (!this.worker) {
      const w = new Worker(join(__dirname, 'fonemas.worker.js'), { workerData: { dir: join(this.dir, 'fonemas') } });
      w.on('message', (r: { id: number; ids?: number[]; erro?: string }) => {
        const p = this.pedidos.get(r.id);
        this.pedidos.delete(r.id);
        // Sem pedidos, a thread não segura o processo (o daemon encerra normalmente).
        if (!this.pedidos.size) this.worker?.unref();
        if (r.erro || !r.ids) p?.falha(new Error(r.erro ?? 'Sem fonemas.'));
        else p?.ok(r.ids);
      });
      // A thread caiu (erro do espeak): os pedidos em curso falham e a próxima fala cria outra.
      const cair = (e: Error) => {
        for (const p of this.pedidos.values()) p.falha(e);
        this.pedidos.clear();
        this.worker = null;
      };
      w.on('error', cair);
      w.on('exit', () => cair(new Error('O espeak-ng parou.')));
      this.worker = w;
    }
    const id = ++this.proximo;
    return new Promise((ok, falha) => {
      this.pedidos.set(id, { ok, falha });
      this.worker!.ref();
      this.worker!.postMessage({ id, texto, voz: this.config!.espeak.voice });
    });
  }

  async sintetizar(frase: string): Promise<{ amostras: Float32Array; taxa: number }> {
    if (!this.sessao || !this.ort || !this.config) throw new Error('A voz do Bay não está carregada.');
    const taxa = this.config.audio.sample_rate;
    const ids = await this.fonemas(frase);
    if (!ids.length) return { amostras: new Float32Array(0), taxa };
    const { Tensor } = this.ort;
    const { noise_scale, length_scale, noise_w } = this.config.inference;
    const r = await this.sessao.run({
      input: new Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
      input_lengths: new Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
      scales: new Tensor('float32', Float32Array.from([noise_scale, length_scale, noise_w]), [3]),
    });
    return { amostras: r[this.sessao.outputNames[0]!]!.data as Float32Array, taxa };
  }

  async fechar(): Promise<void> {
    await this.worker?.terminate();
    this.worker = null;
  }
}

/** Testes e e2e: sem download, um tom curto do tamanho do texto. */
export class SintetizadorFalso implements Sintetizador {
  preparar(_dir: string, _baixar: boolean, progresso: (fracao: number) => void): Promise<void> {
    progresso(1);
    return Promise.resolve();
  }
  sintetizar(frase: string): Promise<{ amostras: Float32Array; taxa: number }> {
    const taxa = 22_050;
    const n = Math.round(taxa * Math.min(2, 0.05 * frase.length));
    const amostras = new Float32Array(n);
    for (let i = 0; i < n; i++) amostras[i] = Math.sin((2 * Math.PI * 220 * i) / taxa) * 0.3;
    return Promise.resolve({ amostras, taxa });
  }
}

/**
 * A voz do Bay (v0.11, D-020): "faber", da Piper, sintetizada na máquina. O download (modelo CC0 e o
 * espeak-ng, GPL-3, fora do instalador) só acontece com a confirmação do usuário; sem ele, a tela usa a
 * voz do sistema.
 */
@Injectable()
export class FalaService implements OnModuleDestroy {
  private readonly logger = new Logger('Fala');
  private readonly sintetizador: Sintetizador;
  private estadoAtual: EstadoFala = {
    modelo: 'ausente',
    progresso: null,
    tamanhoMb: TAMANHO_MB,
    nome: 'Faber (Piper, português do Brasil)',
    erro: null,
    licencas: LICENCAS_FALA,
  };
  private baixando: Promise<void> | null = null;
  private fila: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
    private readonly eventos: EventosService,
  ) {
    this.sintetizador = opcoes.sintetizador ?? (process.env.BAYEUX_VOZ === 'fake' ? new SintetizadorFalso() : new SintetizadorPiper());
  }

  private get dir(): string {
    return join(this.opcoes.dirBase, 'modelos', 'fala');
  }

  /** Com a voz baixada, já a carrega em segundo plano (~1 s). */
  async estado(aquecer = false): Promise<EstadoFala> {
    if (this.estadoAtual.modelo === 'ausente' && (await existe(join(this.dir, MARCA)))) this.mudar({ modelo: 'pronto' }, false);
    if (aquecer && this.estadoAtual.modelo === 'pronto') {
      this.fila = this.fila.then(() => this.sintetizador.preparar(this.dir, false, () => undefined)).catch((e: Error) => this.logger.warn(`Voz do Bay: ${e.message}`));
    }
    return this.estadoAtual;
  }

  /** Download confirmado pelo usuário; o progresso vai pelo evento `bay.fala`. */
  async baixar(): Promise<EstadoFala> {
    const atual = await this.estado();
    if (atual.modelo === 'pronto' || this.baixando) return atual;
    this.mudar({ modelo: 'baixando', progresso: 0, erro: null });
    this.baixando = (async () => {
      try {
        let ultimo = 0;
        await this.sintetizador.preparar(this.dir, true, (f) => {
          if (f - ultimo >= 0.02 || f === 1) {
            ultimo = f;
            this.mudar({ progresso: f });
          }
        });
        await gravar(join(this.dir, MARCA), JSON.stringify({ voz: 'faber', em: new Date().toISOString() }));
        this.mudar({ modelo: 'pronto', progresso: null });
      } catch (erro) {
        this.logger.warn(`Falha ao baixar a voz do Bay: ${(erro as Error).message}`);
        await rm(this.dir, { recursive: true, force: true });
        this.mudar({ modelo: 'erro', progresso: null, erro: `Não consegui baixar a voz do Bay: ${(erro as Error).message}` });
      } finally {
        this.baixando = null;
      }
    })();
    return this.estadoAtual;
  }

  /** O texto falado pela voz do Bay, em WAV. Uma síntese por vez. */
  falar(texto: string): Promise<Buffer> {
    const tarefa = this.fila.then(async () => {
      if ((await this.estado()).modelo !== 'pronto') throw new ConflictException({ mensagem: 'Baixe a voz do Bay antes.' });
      await this.sintetizador.preparar(this.dir, false, () => undefined);
      const partes: Float32Array[] = [];
      let taxa = 22_050;
      for (const f of frases(textoParaFalar(texto))) {
        const r = await this.sintetizador.sintetizar(f);
        taxa = r.taxa;
        if (partes.length) partes.push(new Float32Array(Math.round(taxa * PAUSA)));
        partes.push(r.amostras);
      }
      const total = partes.reduce((s, p) => s + p.length, 0);
      const audio = new Float32Array(total);
      let pos = 0;
      for (const p of partes) {
        audio.set(p, pos);
        pos += p.length;
      }
      return codificarWav(audio, taxa);
    });
    this.fila = tarefa.catch(() => undefined);
    return tarefa;
  }

  async onModuleDestroy(): Promise<void> {
    await this.sintetizador.fechar?.();
  }

  private mudar(m: Partial<EstadoFala>, emitir = true): void {
    this.estadoAtual = { ...this.estadoAtual, ...m };
    if (emitir) this.eventos.emitir({ tipo: 'bay.fala', fala: this.estadoAtual });
  }
}

async function existe(caminho: string): Promise<boolean> {
  try {
    await access(caminho);
    return true;
  } catch {
    return false;
  }
}
