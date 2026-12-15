import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, posix } from 'node:path';
import ignore, { type Ignore } from 'ignore';
import { nomeDe } from './caminhos.js';
import type { ArquivoVarrido, TipoArquivo } from './tipos.js';

/** Pastas que nunca entram no grafo, mesmo sem `.gitignore`. */
export const PASTAS_IGNORADAS = new Set([
  'node_modules',
  '.git',
  '.bayeux',
  '.bayeux-workspace',
  '.claude',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.output',
  '.svelte-kit',
  '.turbo',
  '.vercel',
  '.cache',
  'coverage',
  // Testes ficam fora do mapa do código da aplicação.
  'test',
  'tests',
  'e2e',
  '__tests__',
  '__mocks__',
  '__fixtures__',
]);

const EXTENSOES_CODIGO = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']);

/** Arquivos de configuração que viram nós `configuracao`. */
const CONFIG = [
  /^next\.config\.(js|mjs|cjs|ts|mts)$/,
  /^nest-cli\.json$/,
  /^tsconfig(\..+)?\.json$/,
  /^jsconfig\.json$/,
  /^\.env\.(example|sample|template)$/,
  /^docker-compose(\..+)?\.ya?ml$/,
  /^compose\.ya?ml$/,
  /^Dockerfile(\..+)?$/,
  /^prisma\.config\.(ts|js)$/,
  /^drizzle\.config\.(ts|js|mjs)$/,
  /^ormconfig\.(json|js|ts)$/,
];

/** Testes e declarações não entram no mapa. */
const CODIGO_IGNORADO = /(\.d\.[mc]?ts$)|(\.(spec|test|e2e-spec)\.[mc]?[jt]sx?$)|(\.min\.js$)/;

/** Arquivos maiores que isso (bundles, gerados) são ignorados. */
export const TAMANHO_MAXIMO = 1024 * 1024;

function extensao(nome: string): string {
  const i = nome.lastIndexOf('.');
  return i >= 0 ? nome.slice(i) : '';
}

/** Classifica um arquivo pelo nome; `null` quando ele não interessa ao grafo. */
export function classificar(caminho: string): TipoArquivo | null {
  const nome = nomeDe(caminho);
  if (nome === 'package.json') return 'pacote';
  if (nome.endsWith('.prisma')) return 'prisma';
  if (CONFIG.some((re) => re.test(nome))) return 'config';
  if (EXTENSOES_CODIGO.has(extensao(nome)) && !CODIGO_IGNORADO.test(nome)) return 'codigo';
  return null;
}

/**
 * Filtro rápido para o observador de arquivos: diz se uma mudança nesse caminho pode afetar o grafo.
 * Não lê `.gitignore` (a reindexação aplica as regras completas).
 */
export function ehCandidato(caminho: string): boolean {
  const partes = caminho.split('/');
  if (partes.slice(0, -1).some((p) => PASTAS_IGNORADAS.has(p))) return false;
  const nome = partes[partes.length - 1] ?? '';
  return nome === '.gitignore' || nome === '.claudeignore' || classificar(caminho) !== null;
}

interface Regras {
  /** Pasta (relativa à raiz) onde está o arquivo de regras. */
  base: string;
  ig: Ignore;
}

async function lerRegras(raiz: string, pasta: string, arquivo: string): Promise<Regras | null> {
  try {
    const conteudo = await readFile(join(raiz, pasta, arquivo), 'utf8');
    return { base: pasta, ig: ignore().add(conteudo) };
  } catch {
    return null;
  }
}

function ignorado(caminho: string, ehPasta: boolean, regras: Regras[]): boolean {
  for (const { base, ig } of regras) {
    const relativo = base === '' ? caminho : caminho.slice(base.length + 1);
    if (ig.ignores(ehPasta ? `${relativo}/` : relativo)) return true;
  }
  return false;
}

export function hashDe(conteudo: Buffer | string): string {
  return createHash('sha256').update(conteudo).digest('hex').slice(0, 12);
}

export interface OpcoesVarredura {
  /** Hash anterior por caminho: arquivos com mesmo tamanho e mtime não são relidos. */
  anteriores?: ReadonlyMap<string, { hash: string; tamanho: number; mtimeMs: number }>;
}

/**
 * Lista os arquivos que interessam ao grafo, respeitando `.gitignore` (aninhados), `.claudeignore`
 * da raiz e as pastas ignoradas por padrão. Não segue links simbólicos.
 */
export async function varrer(raiz: string, opcoes: OpcoesVarredura = {}): Promise<ArquivoVarrido[]> {
  const encontrados: { caminho: string; tipo: TipoArquivo }[] = [];
  const claude = await lerRegras(raiz, '', '.claudeignore');

  async function percorrer(pasta: string, herdadas: Regras[]): Promise<void> {
    const gitignore = await lerRegras(raiz, pasta, '.gitignore');
    const regras = gitignore ? [...herdadas, gitignore] : herdadas;
    let entradas: Dirent[];
    try {
      entradas = await readdir(join(raiz, pasta), { withFileTypes: true });
    } catch {
      return;
    }
    entradas.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const subpastas: string[] = [];
    for (const entrada of entradas) {
      const caminho = pasta === '' ? entrada.name : posix.join(pasta, entrada.name);
      if (entrada.isDirectory()) {
        if (PASTAS_IGNORADAS.has(entrada.name) || ignorado(caminho, true, regras)) continue;
        subpastas.push(caminho);
      } else if (entrada.isFile()) {
        const tipo = classificar(caminho);
        if (tipo && !ignorado(caminho, false, regras)) encontrados.push({ caminho, tipo });
      }
    }
    for (const sub of subpastas) await percorrer(sub, regras);
  }

  await percorrer('', claude ? [claude] : []);

  const resultado: (ArquivoVarrido | null)[] = new Array(encontrados.length).fill(null);
  let proximo = 0;
  async function trabalhar(): Promise<void> {
    while (proximo < encontrados.length) {
      const i = proximo++;
      const { caminho, tipo } = encontrados[i]!;
      const absoluto = join(raiz, caminho);
      try {
        const info = await stat(absoluto);
        if (info.size > TAMANHO_MAXIMO) continue;
        const anterior = opcoes.anteriores?.get(caminho);
        const hash =
          anterior && anterior.tamanho === info.size && anterior.mtimeMs === info.mtimeMs
            ? anterior.hash
            : hashDe(await readFile(absoluto));
        resultado[i] = { caminho, tipo, hash, tamanho: info.size, mtimeMs: info.mtimeMs };
      } catch {
        // O arquivo sumiu durante a varredura: fica de fora.
      }
    }
  }
  await Promise.all(Array.from({ length: 16 }, trabalhar));
  return resultado.filter((a): a is ArquivoVarrido => a !== null);
}
