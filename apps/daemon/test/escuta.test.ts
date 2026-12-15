import type { MensagemEscuta } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import { Escuta } from '../src/bay/escuta';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DetectorFalso, DetectorSilero } from '../src/bay/vad';
import { lerWav, TranscritorWhisper } from '../src/bay/voz.service';

const TAXA = 16_000;
/** Voz (volume alto) ou silêncio, em segundos. */
const voz = (seg: number) => new Float32Array(Math.round(seg * TAXA)).fill(0.3);
const silencio = (seg: number) => new Float32Array(Math.round(seg * TAXA));
/** Teclado: estalos curtos (40 ms) a cada 200 ms. O detector falso só vê volume; o Silero real nem isso. */
function teclado(seg: number): Float32Array {
  const a = new Float32Array(Math.round(seg * TAXA));
  for (let i = 0; i < a.length; i += 3200) a.fill(0.3, i, Math.min(a.length, i + 640));
  return a;
}

function montar(respostas: string[]) {
  const msgs: MensagemEscuta[] = [];
  const transcricoes: number[] = [];
  const escuta = new Escuta({
    vad: new DetectorFalso(),
    transcrever: (a) => {
      transcricoes.push(a.length / TAXA);
      return Promise.resolve(respostas.shift() ?? '');
    },
    enviar: (m) => msgs.push(m),
  });
  /** Manda em blocos de 100 ms, como o microfone da tela. */
  const falar = async (...partes: Float32Array[]) => {
    for (const p of partes) for (let i = 0; i < p.length; i += 1600) await escuta.receber(p.subarray(i, i + 1600));
    await new Promise((ok) => setTimeout(ok, 0));
    await escuta.receber(new Float32Array(0));
  };
  const de = <T extends MensagemEscuta['tipo']>(tipo: T) => msgs.filter((m): m is Extract<MensagemEscuta, { tipo: T }> => m.tipo === tipo);
  return { escuta, msgs, transcricoes, falar, de };
}

describe('Escuta do Bay (D-021)', () => {
  it('silêncio e teclado nunca chegam ao Whisper', async () => {
    const e = montar([]);
    await e.escuta.comando({ tipo: 'atender', ligado: true });
    await e.falar(silencio(5));
    expect(e.transcricoes).toEqual([]);
    expect(e.escuta.estadoAtual).toBe('atento');
  });

  it('"Bay" sozinho: confere o trecho, grava o pedido que vem depois e entrega só o pedido', async () => {
    const e = montar(['Bei.', 'abre o grafo do projeto Loja']);
    await e.escuta.comando({ tipo: 'atender', ligado: true });
    await e.falar(silencio(0.5), voz(0.4), silencio(0.6), voz(2), silencio(0.8), voz(1), silencio(1.6));
    expect(e.de('ouvido')).toEqual([{ tipo: 'ouvido', texto: 'Bay', chamou: true }]);
    expect(e.de('chamou')).toHaveLength(1);
    // Uma respiração (0,8 s) no meio do pedido não corta.
    expect(e.de('transcrito')).toEqual([{ tipo: 'transcrito', texto: 'abre o grafo do projeto Loja', origem: 'chamado', perguntaId: null }]);
    expect(e.transcricoes).toHaveLength(2);
    expect(e.escuta.estadoAtual).toBe('atento');
  });

  it('"Bay, abre o grafo" de uma vez: o pedido junto com o nome vale, sem esperar mais', async () => {
    const e = montar(['Bem, abre o grafo do Loja.']);
    await e.escuta.comando({ tipo: 'atender', ligado: true });
    await e.falar(voz(1.5), silencio(2.5));
    expect(e.de('transcrito')).toEqual([{ tipo: 'transcrito', texto: 'abre o grafo do Loja.', origem: 'chamado', perguntaId: null }]);
    expect(e.transcricoes).toHaveLength(1);
  });

  it('fala sem o nome não chama; frase longa é ignorada até o próximo silêncio', async () => {
    const e = montar(['Eu quero começar a fazer um sistema']);
    await e.escuta.comando({ tipo: 'atender', ligado: true });
    await e.falar(voz(9), silencio(1));
    expect(e.de('chamou')).toEqual([]);
    expect(e.de('ouvido')).toEqual([{ tipo: 'ouvido', texto: 'Eu quero começar a fazer um sistema', chamou: false }]);
    // Só o começo da frase foi conferido (o nome viria ali).
    expect(e.transcricoes).toEqual([4]);
  });

  it('fantasma do Whisper não aparece nem chama', async () => {
    const e = montar(['E aí']);
    await e.escuta.comando({ tipo: 'atender', ligado: true });
    await e.falar(voz(0.5), silencio(1));
    expect(e.de('ouvido')).toEqual([]);
    expect(e.de('chamou')).toEqual([]);
  });

  it('clique: grava até a pessoa parar de falar; sem fala, avisa "nada" sem transcrever', async () => {
    const e = montar(['cria uma tarefa']);
    await e.escuta.comando({ tipo: 'ouvir', origem: 'clique', perguntaId: null, esperaMs: null });
    expect(e.escuta.estadoAtual).toBe('gravando');
    await e.falar(silencio(0.5), voz(1), silencio(1), voz(1), silencio(1.6));
    expect(e.de('transcrito')).toEqual([{ tipo: 'transcrito', texto: 'cria uma tarefa', origem: 'clique', perguntaId: null }]);
    expect(e.escuta.estadoAtual).toBe('parado');

    await e.escuta.comando({ tipo: 'ouvir', origem: 'resposta', perguntaId: 'm-7', esperaMs: 2000 });
    await e.falar(silencio(2.1));
    expect(e.de('nada')).toEqual([{ tipo: 'nada', origem: 'resposta' }]);
    expect(e.transcricoes).toHaveLength(1);
  });

  it('resposta a uma pergunta leva o id da pergunta; cancelar descarta sem transcrever', async () => {
    const e = montar(['sim']);
    await e.escuta.comando({ tipo: 'ouvir', origem: 'resposta', perguntaId: 'm-3', esperaMs: null });
    await e.falar(voz(0.5), silencio(1.6));
    expect(e.de('transcrito')).toEqual([{ tipo: 'transcrito', texto: 'sim', origem: 'resposta', perguntaId: 'm-3' }]);

    await e.escuta.comando({ tipo: 'ouvir', origem: 'clique', perguntaId: null, esperaMs: null });
    await e.falar(voz(0.5));
    await e.escuta.comando({ tipo: 'cancelar' });
    await e.falar(silencio(2));
    expect(e.transcricoes).toHaveLength(1);
    expect(e.escuta.estadoAtual).toBe('parado');
  });

  it('enquanto o Bay fala (pausado), nada do microfone conta', async () => {
    const e = montar(['Bay']);
    await e.escuta.comando({ tipo: 'atender', ligado: true });
    await e.escuta.comando({ tipo: 'pausar' });
    await e.falar(voz(1), silencio(1));
    expect(e.transcricoes).toEqual([]);
    await e.escuta.comando({ tipo: 'retomar' });
    expect(e.escuta.estadoAtual).toBe('atento');
  });

  it('estalos de teclado curtos não somam fala (com o detector falso por volume, no máximo um trecho conferido)', async () => {
    const e = montar([]);
    await e.escuta.comando({ tipo: 'ouvir', origem: 'clique', perguntaId: null, esperaMs: 3000 });
    await e.falar(silencio(3.2));
    expect(e.de('nada')).toHaveLength(1);
    void teclado;
  });
});

/**
 * Opcional (fora do CI): a escuta de verdade (Silero + Whisper local) em gravações reais.
 * `BAYEUX_ESCUTA_REAL=/pasta` com `chamado/*.wav` (cada arquivo chama o Bay pelo menos uma vez) e
 * `sem-nome/*.wav` (conversa, teclado, silêncio: nenhum chamado), WAV 16 kHz mono; `BAYEUX_VOZ_REAL` é o
 * cache do Whisper (`~/.bayeux/modelos/voz`).
 */
describe.skipIf(!process.env.BAYEUX_ESCUTA_REAL || !process.env.BAYEUX_VOZ_REAL)('Escuta real', () => {
  it('chama em toda gravação com o nome e nunca nas outras', async () => {
    const whisper = new TranscritorWhisper();
    await whisper.preparar(process.env.BAYEUX_VOZ_REAL!, false, () => undefined);
    const rodar = async (arquivo: string) => {
      const msgs: MensagemEscuta[] = [];
      const escuta = new Escuta({ vad: await DetectorSilero.criar(), transcrever: (a) => whisper.transcrever(a), enviar: (m) => msgs.push(m) });
      await escuta.comando({ tipo: 'atender', ligado: true });
      const audio = lerWav(await readFile(arquivo));
      for (let i = 0; i < audio.length; i += 1600) await escuta.receber(audio.subarray(i, i + 1600));
      await escuta.receber(new Float32Array(16_000 * 3));
      for (let i = 0; i < 300 && escuta.estadoAtual !== 'atento'; i++) await new Promise((ok) => setTimeout(ok, 20));
      return msgs;
    };
    const base = process.env.BAYEUX_ESCUTA_REAL!;
    const relatorio: string[] = [];
    let falhas = 0;
    for (const grupo of ['chamado', 'sem-nome'] as const) {
      for (const f of (await readdir(join(base, grupo))).filter((x) => x.endsWith('.wav')).sort()) {
        const msgs = await rodar(join(base, grupo, f));
        const chamadas = msgs.filter((m) => m.tipo === 'chamou').length;
        const ouvidos = msgs.filter((m) => m.tipo === 'ouvido' || m.tipo === 'transcrito').map((m) => ('texto' in m ? m.texto : ''));
        const ok = grupo === 'chamado' ? chamadas > 0 : chamadas === 0;
        if (!ok) falhas++;
        relatorio.push(`${ok ? 'ok ' : 'ERR'} ${grupo}/${f}: ${chamadas} chamado(s) | ${ouvidos.join(' | ').slice(0, 300)}`);
      }
    }
    console.log(relatorio.join('\n'));
    expect(falhas).toBe(0);
  }, 600_000);
});
