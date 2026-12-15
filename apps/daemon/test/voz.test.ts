import { EstadoVoz, MensagemEscuta, PREFIXO_SUBPROTOCOLO, ROTA_MICROFONE, Transcricao, type Evento } from '@bayeux/core';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { access, cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { lerWav, TranscritorFalso, TranscritorWhisper } from '../src/bay/voz.service';
import { EventosService } from '../src/eventos/eventos.service';
import { criarAmbiente, type Ambiente } from './ajudantes';

const ambientes: Ambiente[] = [];
afterEach(async () => {
  for (const a of ambientes.splice(0).reverse()) await a.fechar();
});

/** WAV PCM 16 bits mono com `n` amostras de um tom. */
function wav(n: number, taxa = 16_000, canais = 1): Buffer {
  const dados = n * 2 * canais;
  const b = Buffer.alloc(44 + dados);
  b.write('RIFF', 0, 'ascii');
  b.writeUInt32LE(36 + dados, 4);
  b.write('WAVE', 8, 'ascii');
  b.write('fmt ', 12, 'ascii');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(canais, 22);
  b.writeUInt32LE(taxa, 24);
  b.writeUInt32LE(taxa * 2 * canais, 28);
  b.writeUInt16LE(2 * canais, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'ascii');
  b.writeUInt32LE(dados, 40);
  for (let i = 0; i < n * canais; i++) b.writeInt16LE(Math.round(Math.sin(i / 10) * 16_000), 44 + i * 2);
  return b;
}

describe('voz do Bay', () => {
  it('lê WAV 16 kHz mono e recusa outros formatos', () => {
    const a = lerWav(wav(1600));
    expect(a).toHaveLength(1600);
    expect(Math.max(...a)).toBeLessThanOrEqual(1);
    expect(() => lerWav(wav(1600, 44_100))).toThrow();
    expect(() => lerWav(wav(1600, 16_000, 2))).toThrow();
    expect(() => lerWav(Buffer.from('não é áudio'))).toThrow();
  });

  it('só transcreve depois do download confirmado; o progresso vai por evento; o áudio não é guardado', async () => {
    const amb = await criarAmbiente({ transcritor: new TranscritorFalso('Começa a T-001') });
    ambientes.push(amb);
    const eventos: Evento[] = [];
    amb.app.get(EventosService).ouvir((e) => eventos.push(e));
    const http = request(amb.app.getHttpServer());

    expect(EstadoVoz.parse((await http.get('/bay/voz').set(amb.auth).expect(200)).body).modelo).toBe('ausente');
    await http.post('/bay/voz/transcrever').set(amb.auth).set('Content-Type', 'audio/wav').send(wav(16_000)).expect(409);

    await http.post('/bay/voz/baixar').set(amb.auth).expect(202);
    const pronto = await (async () => {
      for (let i = 0; i < 200; i++) {
        const e = EstadoVoz.parse((await http.get('/bay/voz').set(amb.auth).expect(200)).body);
        if (e.modelo === 'pronto') return e;
        await new Promise((ok) => setTimeout(ok, 10));
      }
      throw new Error('não ficou pronto');
    })();
    expect(pronto.modelo).toBe('pronto');
    expect(eventos.some((e) => e.tipo === 'bay.voz' && e.voz.modelo === 'baixando')).toBe(true);
    await access(join(amb.dirBase, 'modelos', 'voz', 'pronto.json'));

    const t = Transcricao.parse((await http.post('/bay/voz/transcrever').set(amb.auth).set('Content-Type', 'audio/wav').send(wav(16_000)).expect(200)).body);
    expect(t.texto).toBe('Começa a T-001');
    await http.post('/bay/voz/transcrever').set(amb.auth).set('Content-Type', 'application/json').send({}).expect(400);
    await http.post('/bay/voz/transcrever').set(amb.auth).set('Content-Type', 'audio/wav').send(wav(16_000 * 121)).expect(413);
  });

  it('microfone por WebSocket: exige token, uma tela por vez, chama pelo nome e entrega o pedido; nada fica gravado', async () => {
    const falso = new TranscritorFalso('Bay, abre o grafo do projeto Loja.');
    const amb = await criarAmbiente({ transcritor: falso, escutar: true });
    ambientes.push(amb);
    const http = request(amb.app.getHttpServer());
    const porta = (amb.app.getHttpServer().address() as AddressInfo).port;
    const url = `ws://127.0.0.1:${porta}${ROTA_MICROFONE}`;

    // Sem token: recusado.
    await expect(
      new Promise((ok, falha) => {
        const ws = new WebSocket(url);
        ws.on('open', () => ok('abriu'));
        ws.on('error', falha);
      }),
    ).rejects.toThrow(/401/);

    const conectar = () =>
      new Promise<{ ws: WebSocket; msgs: MensagemEscuta[]; fechou: Promise<number> }>((ok, falha) => {
        const ws = new WebSocket(url, [`${PREFIXO_SUBPROTOCOLO}${amb.token}`]);
        const msgs: MensagemEscuta[] = [];
        const fechou = new Promise<number>((f) => ws.on('close', (codigo) => f(codigo)));
        ws.on('message', (d) => msgs.push(MensagemEscuta.parse(JSON.parse(String(d)))));
        ws.on('open', () => ok({ ws, msgs, fechou }));
        ws.on('error', falha);
      });
    const esperar = async (cond: () => boolean) => {
      for (let i = 0; i < 300 && !cond(); i++) await new Promise((ok) => setTimeout(ok, 10));
      expect(cond()).toBe(true);
    };
    const pcm = (seg: number, alto: boolean) => {
      const b = Buffer.alloc(Math.round(seg * 16_000) * 2);
      if (alto) for (let i = 0; i < b.length; i += 2) b.writeInt16LE(Math.round(Math.sin(i / 10) * 12_000), i);
      return b;
    };
    const mandar = async (ws: WebSocket, ...partes: Buffer[]) => {
      for (const p of partes) for (let i = 0; i < p.length; i += 3200) ws.send(p.subarray(i, i + 3200));
    };

    const a = await conectar();
    // Sem o modelo de voz, não escuta.
    a.ws.send(JSON.stringify({ tipo: 'atender', ligado: true }));
    await esperar(() => a.msgs.some((m) => m.tipo === 'erro'));
    await http.post('/bay/voz/baixar').set(amb.auth).expect(202);
    for (let i = 0; i < 200 && EstadoVoz.parse((await http.get('/bay/voz').set(amb.auth)).body).modelo !== 'pronto'; i++) await new Promise((ok) => setTimeout(ok, 10));
    const antes = await readdir(join(amb.dirBase, 'modelos', 'voz'));

    a.ws.send(JSON.stringify({ tipo: 'atender', ligado: true }));
    await esperar(() => a.msgs.some((m) => m.tipo === 'estado' && m.estado === 'atento'));
    // Silêncio não chega ao Whisper.
    await mandar(a.ws, pcm(2, false));
    await new Promise((ok) => setTimeout(ok, 100));
    expect(falso.chamadas).toBe(0);
    // "Bay, abre o grafo..." de uma vez: chama e entrega o pedido sem o nome.
    await mandar(a.ws, pcm(1, true), pcm(3, false));
    await esperar(() => a.msgs.some((m) => m.tipo === 'transcrito'));
    expect(a.msgs.filter((m) => m.tipo === 'transcrito')).toEqual([{ tipo: 'transcrito', texto: 'abre o grafo do projeto Loja.', origem: 'chamado', perguntaId: null }]);
    expect(a.msgs.some((m) => m.tipo === 'chamou')).toBe(true);

    // Comando inválido: avisa e segue.
    a.ws.send('{"tipo":"apagar-tudo"}');
    await esperar(() => a.msgs.filter((m) => m.tipo === 'erro').length === 2);

    // Outra janela conecta: a primeira é derrubada.
    const b = await conectar();
    expect(await a.fechou).toBe(4000);
    b.ws.close();

    // Nada da escuta ficou no disco.
    expect(await readdir(join(amb.dirBase, 'modelos', 'voz'))).toEqual(antes);
  });

  /**
   * Opcional (fora do CI): o Whisper de verdade com um modelo já baixado e um WAV em português.
   * `BAYEUX_VOZ_REAL=/pasta/do/cache BAYEUX_VOZ_WAV=/caminho/fala.wav pnpm --filter @bayeux/daemon test voz`
   */
  it.skipIf(!process.env.BAYEUX_VOZ_REAL || !process.env.BAYEUX_VOZ_WAV)('transcreve português com o Whisper local, sem rede', async () => {
    const amb = await criarAmbiente({ transcritor: new TranscritorWhisper() });
    ambientes.push(amb);
    const dir = join(amb.dirBase, 'modelos', 'voz');
    await mkdir(dir, { recursive: true });
    await cp(process.env.BAYEUX_VOZ_REAL!, dir, { recursive: true });
    await writeFile(join(dir, 'pronto.json'), '{}');
    const http = request(amb.app.getHttpServer());
    const wav = await readFile(process.env.BAYEUX_VOZ_WAV!);
    const t = Transcricao.parse((await http.post('/bay/voz/transcrever').set(amb.auth).set('Content-Type', 'audio/wav').send(wav).expect(200)).body);
    expect(t.texto.toLowerCase()).toMatch(/o que temos para hoje/);
    expect(t.duracaoMs).toBeLessThan(20_000);
  }, 60_000);
});
