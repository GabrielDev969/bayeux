import { createHash } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';

/**
 * Fontes da voz do Bay (D-020), todas fixas e conferidas por hash: o modelo "faber" (Piper, CC0) numa
 * revisão do Hugging Face, e o `piper_phonemize` (espeak-ng em WebAssembly, GPL-3) do registro do npm.
 * Nada disso vai no instalador: é baixado só depois que o usuário confirma.
 */
export interface FonteFala {
  nome: string;
  url: string;
  /** `sha256-<hex>` para arquivos; `sha512-<base64>` (integrity do npm) para o tarball. */
  hash: string;
  tamanho: number;
  /** Arquivo único: onde gravar. Tarball: os arquivos de `prefixo` vão para a pasta, sem o prefixo. */
  destino: string;
  prefixo?: string;
}

const REVISAO_HF = '58a8b9408e89ae616f72cdef2df05ebce43aa58d';
const BASE_HF = `https://huggingface.co/rhasspy/piper-voices/resolve/${REVISAO_HF}/pt/pt_BR/faber/medium`;

export const FONTES_FALA: FonteFala[] = [
  {
    nome: 'modelo',
    url: `${BASE_HF}/pt_BR-faber-medium.onnx`,
    hash: 'sha256-75e913eb463db0b6ac7ddf68d3e4c9ac19ace36dc3b710a81039b448352b8ffc',
    tamanho: 63_221_984,
    destino: 'faber.onnx',
  },
  {
    nome: 'configuração',
    url: `${BASE_HF}/pt_BR-faber-medium.onnx.json`,
    hash: 'sha256-6b6801319e5a70aa4d75c63343515f55d1cd671ecd1ac511586bc16216812261',
    tamanho: 6_257,
    destino: 'faber.onnx.json',
  },
  {
    nome: 'fonemas (espeak-ng)',
    url: 'https://registry.npmjs.org/@diffusionstudio/piper-wasm/-/piper-wasm-1.0.0.tgz',
    hash: 'sha512-4Hgh7wJ1PuGEVgVi1CpducESnyXwjFRJN4zXjYRpxgquM+Zh6Eqq8ZaiGpCKm4yXvT1Y2SPQXbv0dEckFD9NaQ==',
    tamanho: 9_204_429,
    destino: 'fonemas',
    prefixo: 'package/build/',
  },
];

export const LICENCAS_FALA = [
  { nome: 'Voz "faber" (Piper, pt-BR)', licenca: 'CC0' },
  { nome: 'espeak-ng (fonemas, baixado à parte)', licenca: 'GPL-3.0' },
];

/** Confere o hash no formato `sha256-<hex>` ou `sha512-<base64>`. */
export function confere(conteudo: Buffer, hash: string): boolean {
  const [alg, esperado] = hash.split('-', 2) as [string, string];
  const h = createHash(alg).update(conteudo);
  return alg === 'sha512' ? h.digest('base64') === hash.slice(7) : h.digest('hex') === esperado;
}

/**
 * Baixa as fontes para `dir`, conferindo cada uma antes de gravar no lugar final (hash errado: nada fica).
 * `progresso` de 0 a 1, pelo total de bytes.
 */
export async function baixarFontes(fontes: FonteFala[], dir: string, progresso: (fracao: number) => void, buscar: typeof fetch = fetch): Promise<void> {
  const total = fontes.reduce((s, f) => s + f.tamanho, 0);
  let feitos = 0;
  await mkdir(dir, { recursive: true });
  for (const f of fontes) {
    const r = await buscar(f.url, { redirect: 'follow' });
    if (!r.ok || !r.body) throw new Error(`${f.nome}: o servidor respondeu ${r.status}.`);
    const partes: Buffer[] = [];
    let lidos = 0;
    for await (const pedaco of r.body as unknown as AsyncIterable<Uint8Array>) {
      partes.push(Buffer.from(pedaco));
      lidos += pedaco.length;
      if (lidos > f.tamanho * 2 + 1_000_000) throw new Error(`${f.nome}: maior que o esperado.`);
      progresso(Math.min(0.99, (feitos + Math.min(lidos, f.tamanho)) / total));
    }
    const conteudo = Buffer.concat(partes);
    if (!confere(conteudo, f.hash)) throw new Error(`${f.nome}: o arquivo baixado não confere (hash diferente).`);
    if (f.prefixo) await extrairTar(gunzipSync(conteudo), f.prefixo, join(dir, f.destino));
    else await gravarAtomico(join(dir, f.destino), conteudo);
    feitos += f.tamanho;
    progresso(Math.min(0.99, feitos / total));
  }
  progresso(1);
}

async function gravarAtomico(caminho: string, conteudo: Buffer): Promise<void> {
  await mkdir(dirname(caminho), { recursive: true });
  const tmp = `${caminho}.parcial`;
  await writeFile(tmp, conteudo);
  await rename(tmp, caminho);
}

/** Lê um tar (ustar) e grava os arquivos comuns sob `prefixo` em `destino`, sem sair da pasta. */
export async function extrairTar(tar: Buffer, prefixo: string, destino: string): Promise<string[]> {
  await rm(destino, { recursive: true, force: true });
  await mkdir(destino, { recursive: true });
  const gravados: string[] = [];
  let pos = 0;
  while (pos + 512 <= tar.length) {
    const cab = tar.subarray(pos, pos + 512);
    if (cab.every((b) => b === 0)) break;
    const texto = (ini: number, tam: number) => cab.toString('utf8', ini, ini + tam).replace(/\0.*$/s, '');
    const nome = (texto(345, 155) ? `${texto(345, 155)}/` : '') + texto(0, 100);
    const tamanho = parseInt(texto(124, 12).trim() || '0', 8);
    const tipo = texto(156, 1) || '0';
    const corpo = pos + 512;
    if ((tipo === '0' || tipo === '') && nome.startsWith(prefixo)) {
      const relativo = normalize(nome.slice(prefixo.length));
      if (relativo && !relativo.startsWith('..') && !relativo.includes(`${sep}..${sep}`) && !relativo.startsWith(sep)) {
        await gravarAtomico(join(destino, relativo), tar.subarray(corpo, corpo + tamanho));
        gravados.push(relativo);
      }
    }
    pos = corpo + Math.ceil(tamanho / 512) * 512;
  }
  return gravados;
}

/** WAV PCM 16 bits mono, com o pico normalizado (a voz sai sempre no mesmo volume). */
export function codificarWav(amostras: Float32Array, taxa: number): Buffer {
  let pico = 0;
  for (const v of amostras) pico = Math.max(pico, Math.abs(v));
  const ganho = pico > 0.01 ? 0.9 / pico : 1;
  const pcm = Buffer.alloc(amostras.length * 2);
  for (let i = 0; i < amostras.length; i++) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, amostras[i]! * ganho)) * 32767), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(taxa, 24);
  h.writeUInt32LE(taxa * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/** Frases para sintetizar uma a uma (o modelo vai melhor com trechos curtos), com uma pausa entre elas. */
export function frases(texto: string): string[] {
  return (texto.match(/[^.!?…]+[.!?…]*/g) ?? []).map((f) => f.trim()).filter(Boolean);
}

/** Grava o arquivo de forma atômica (usado pela marca de pronto). */
export async function gravar(caminho: string, conteudo: string): Promise<void> {
  await gravarAtomico(caminho, Buffer.from(conteudo));
}
