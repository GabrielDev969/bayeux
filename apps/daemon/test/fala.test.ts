import { EstadoFala, type Evento } from '@bayeux/core';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { EventosService } from '../src/eventos/eventos.service';
import { baixarFontes, codificarWav, extrairTar, frases, type FonteFala } from '../src/bay/piper';
import { criarAmbiente, type Ambiente } from './ajudantes';

const limpar: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const f of limpar.splice(0).reverse()) await f();
});

/** Um tar mínimo (ustar) com os arquivos dados. */
function tar(arquivos: Record<string, string>): Buffer {
  const blocos: Buffer[] = [];
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    const cab = Buffer.alloc(512);
    cab.write(nome, 0, 100);
    cab.write('0000644\0', 100);
    cab.write(`${Buffer.byteLength(conteudo).toString(8).padStart(11, '0')}\0`, 124);
    cab.write('0', 156);
    cab.write('ustar\0', 257);
    blocos.push(cab, Buffer.from(conteudo), Buffer.alloc((512 - (Buffer.byteLength(conteudo) % 512)) % 512));
  }
  blocos.push(Buffer.alloc(1024));
  return Buffer.concat(blocos);
}

async function servidor(arquivos: Record<string, Buffer>): Promise<string> {
  const s: Server = createServer((req, res) => {
    const corpo = arquivos[req.url ?? ''];
    if (!corpo) return void res.writeHead(404).end();
    res.writeHead(200, { 'Content-Length': corpo.length }).end(corpo);
  });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  limpar.push(() => new Promise((ok) => s.close(() => ok())));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}

async function pasta(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'bayeux-fala-'));
  limpar.push(() => rm(d, { recursive: true, force: true }));
  return d;
}

describe('voz do Bay: download e áudio (D-020)', () => {
  it('baixa, confere os hashes e extrai só o prefixo do tarball, sem sair da pasta', async () => {
    const modelo = Buffer.from('modelo onnx');
    const tgz = gzipSync(tar({ 'package/build/piper_phonemize.js': 'js', 'package/build/sub/dados.data': 'dados', 'package/README.md': 'leia', 'package/build/../../fora.txt': 'x' }));
    const url = await servidor({ '/modelo.onnx': modelo, '/pacote.tgz': tgz });
    const fontes: FonteFala[] = [
      { nome: 'modelo', url: `${url}/modelo.onnx`, hash: `sha256-${createHash('sha256').update(modelo).digest('hex')}`, tamanho: modelo.length, destino: 'faber.onnx' },
      { nome: 'fonemas', url: `${url}/pacote.tgz`, hash: `sha512-${createHash('sha512').update(tgz).digest('base64')}`, tamanho: tgz.length, destino: 'fonemas', prefixo: 'package/build/' },
    ];
    const dir = await pasta();
    const progresso: number[] = [];
    await baixarFontes(fontes, dir, (f) => progresso.push(f));
    expect(await readFile(join(dir, 'faber.onnx'), 'utf8')).toBe('modelo onnx');
    expect((await readdir(join(dir, 'fonemas'), { recursive: true })).sort()).toEqual(['piper_phonemize.js', 'sub', 'sub/dados.data']);
    expect(existsSync(join(dir, 'fora.txt'))).toBe(false);
    expect(progresso.at(-1)).toBe(1);
  });

  it('hash diferente: falha e não grava nada', async () => {
    const url = await servidor({ '/modelo.onnx': Buffer.from('trocado') });
    const dir = await pasta();
    await expect(
      baixarFontes([{ nome: 'modelo', url: `${url}/modelo.onnx`, hash: `sha256-${'0'.repeat(64)}`, tamanho: 7, destino: 'faber.onnx' }], dir, () => undefined),
    ).rejects.toThrow(/não confere/);
    expect(await readdir(dir)).toEqual([]);
    await expect(baixarFontes([{ nome: 'modelo', url: `${url}/outro`, hash: 'sha256-x', tamanho: 1, destino: 'x' }], dir, () => undefined)).rejects.toThrow(/404/);
  });

  it('WAV PCM16 com o pico normalizado; frases separadas', async () => {
    const wav = codificarWav(Float32Array.from([0, 0.5, -0.25]), 22_050);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(22_050);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.readInt16LE(46)).toBe(Math.round(0.9 * 32767));
    expect(frases('Olá, Gabriel! O agente terminou. Quer ver?')).toEqual(['Olá, Gabriel!', 'O agente terminou.', 'Quer ver?']);
    expect(await extrairTar(tar({ 'a/b.txt': 'b' }), 'x/', await pasta())).toEqual([]);
  });
});

describe('voz do Bay: API (sintetizador falso)', () => {
  let amb: Ambiente;
  afterEach(async () => {
    await amb?.fechar();
  });

  it('pede o download antes de falar; depois devolve audio/wav; recusa texto vazio ou longo', async () => {
    amb = await criarAmbiente();
    const eventos: Evento[] = [];
    amb.app.get(EventosService).ouvir((e) => eventos.push(e));
    const http = request(amb.app.getHttpServer());
    const estado = EstadoFala.parse((await http.get('/bay/fala').set(amb.auth).expect(200)).body);
    expect(estado).toMatchObject({ modelo: 'ausente', tamanhoMb: 82 });
    expect(estado.licencas.map((l) => l.licenca)).toEqual(['CC0', 'GPL-3.0']);
    await http.post('/bay/fala').set(amb.auth).send({ texto: 'Oi' }).expect(409);

    await http.post('/bay/fala/baixar').set(amb.auth).expect(202);
    for (let i = 0; i < 100 && !eventos.some((e) => e.tipo === 'bay.fala' && e.fala.modelo === 'pronto'); i++) await new Promise((ok) => setTimeout(ok, 10));
    expect((await http.get('/bay/fala').set(amb.auth).expect(200)).body.modelo).toBe('pronto');

    const r = await http.post('/bay/fala').set(amb.auth).send({ texto: 'Olá, Gabriel! O agente da **T-003** terminou.' }).buffer(true).parse((res, cb) => {
      const partes: Buffer[] = [];
      res.on('data', (p: Buffer) => partes.push(p));
      res.on('end', () => cb(null, Buffer.concat(partes)));
    });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('audio/wav');
    expect((r.body as Buffer).toString('ascii', 0, 4)).toBe('RIFF');
    await http.post('/bay/fala').set(amb.auth).send({ texto: '   ' }).expect(400);
    await http.post('/bay/fala').set(amb.auth).send({ texto: 'a'.repeat(2001) }).expect(400);
  });
});

/** A Piper de verdade: `BAYEUX_FALA_REAL=/pasta` com a voz baixada (faber.onnx, faber.onnx.json, fonemas/) e o daemon compilado. */
describe.skipIf(!process.env.BAYEUX_FALA_REAL)('voz do Bay: Piper real', () => {
  it('fala uma frase em português em menos de 3 s', async () => {
    // O worker de fonemas é o compilado (dist/bay/fonemas.worker.js).
    const { SintetizadorPiper } = (await import(join(__dirname, '..', 'dist', 'bay', 'fala.service.js'))) as typeof import('../src/bay/fala.service');
    const s = new SintetizadorPiper();
    await s.preparar(process.env.BAYEUX_FALA_REAL!, false, () => undefined);
    const inicio = Date.now();
    const r = await s.sintetizar('Olá, Gabriel! O agente da T 3 está esperando você.');
    expect(Date.now() - inicio).toBeLessThan(3000);
    expect(r.taxa).toBe(22_050);
    expect(r.amostras.length / r.taxa).toBeGreaterThan(1.5);
    await s.fechar();
  }, 30_000);
});
