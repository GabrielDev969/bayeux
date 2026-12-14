import { detectarStack, type Stack } from '@bayeux/core';
import { readdir, readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { parse } from 'yaml';

export type Gerenciador = 'pnpm' | 'npm' | 'yarn' | 'bun';

/** Um `package.json` do projeto (a raiz ou um pacote/subpasta). */
export interface PacoteProjeto {
  /** Pasta relativa à raiz, com `/` (`''` é a raiz). */
  pasta: string;
  nome: string | null;
  gerenciador: Gerenciador;
  scripts: Record<string, string>;
  stack: Stack;
}

export interface Comando {
  pasta: string;
  script: string;
  /** Linha pronta para o terminal, a partir da raiz do projeto. */
  linha: string;
}

/** O que o código diz sobre o projeto: pacotes, stack e comandos. */
export interface ContextoProjeto {
  pacotes: PacoteProjeto[];
  stack: Stack;
  comandos: Comando[];
}

/** Scripts que valem estar no AGENTS.md (o resto a IA acha no package.json se precisar). */
const SCRIPT_UTIL = /^(dev|start:dev|build|test|test:e2e|e2e|lint|typecheck|type-check|format|check|db:[\w:-]+|prisma:[\w:-]+)$/;
const MAX_PACOTES = 30;
const MAX_COMANDOS_POR_PACOTE = 12;
const IGNORAR = new Set(['node_modules', 'dist', 'build', 'out', 'coverage']);

interface PackageJson {
  name?: unknown;
  scripts?: unknown;
  workspaces?: unknown;
  packageManager?: unknown;
}

async function lerJson(caminho: string): Promise<PackageJson | null> {
  try {
    const dado: unknown = JSON.parse(await readFile(caminho, 'utf8'));
    return dado && typeof dado === 'object' && !Array.isArray(dado) ? (dado as PackageJson) : null;
  } catch {
    return null;
  }
}

async function nomesNaPasta(pasta: string): Promise<Set<string>> {
  try {
    return new Set(await readdir(pasta));
  } catch {
    return new Set();
  }
}

export function gerenciadorDe(arquivos: Set<string>, pkg: PackageJson | null): Gerenciador | null {
  if (typeof pkg?.packageManager === 'string') {
    const nome = pkg.packageManager.split('@')[0];
    if (nome === 'pnpm' || nome === 'npm' || nome === 'yarn' || nome === 'bun') return nome;
  }
  if (arquivos.has('pnpm-lock.yaml')) return 'pnpm';
  if (arquivos.has('yarn.lock')) return 'yarn';
  if (arquivos.has('bun.lock') || arquivos.has('bun.lockb')) return 'bun';
  if (arquivos.has('package-lock.json')) return 'npm';
  return null;
}

/** Linha de comando para rodar `script` com o gerenciador, a partir da raiz. */
export function linhaDoComando(gerenciador: Gerenciador, pasta: string, script: string): string {
  let comando: string;
  if (gerenciador === 'npm') comando = script === 'test' ? 'npm test' : `npm run ${script}`;
  else if (gerenciador === 'bun') comando = `bun run ${script}`;
  else comando = `${gerenciador} ${script}`;
  return pasta === '' ? comando : `cd ${pasta} && ${comando}`;
}

/** Padrões de workspace do `package.json` e do `pnpm-workspace.yaml` da raiz. */
async function padroesWorkspace(raiz: string, pkg: PackageJson | null): Promise<string[]> {
  const padroes: string[] = [];
  const ws = pkg?.workspaces;
  const lista = Array.isArray(ws) ? ws : ws && typeof ws === 'object' ? (ws as { packages?: unknown }).packages : null;
  if (Array.isArray(lista)) padroes.push(...lista.filter((p): p is string => typeof p === 'string'));
  try {
    const yaml: unknown = parse(await readFile(join(raiz, 'pnpm-workspace.yaml'), 'utf8'));
    const pacotes = (yaml as { packages?: unknown } | null)?.packages;
    if (Array.isArray(pacotes)) padroes.push(...pacotes.filter((p): p is string => typeof p === 'string'));
  } catch {
    // sem pnpm-workspace.yaml
  }
  return padroes;
}

/** Expande padrões simples (`apps/*`, `packages/core`); padrões negados e `**` são ignorados. */
async function expandir(raiz: string, padroes: string[]): Promise<string[]> {
  const pastas: string[] = [];
  for (const bruto of padroes) {
    const padrao = bruto.replace(/^\.\//, '').replace(/\/+$/, '');
    if (padrao === '' || padrao.startsWith('!') || padrao.includes('**') || padrao.split('/').includes('..')) continue;
    if (!padrao.includes('*')) {
      pastas.push(padrao);
      continue;
    }
    const partes = padrao.split('/');
    const indice = partes.findIndex((p) => p.includes('*'));
    if (indice !== partes.length - 1) continue;
    const base = partes.slice(0, indice).join('/');
    const re = new RegExp(`^${partes[indice]!.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
    try {
      for (const item of await readdir(join(raiz, base), { withFileTypes: true })) {
        if (item.isDirectory() && re.test(item.name) && !IGNORAR.has(item.name)) pastas.push(posix.join(base, item.name));
      }
    } catch {
      // pasta não existe
    }
  }
  return pastas;
}

/** Lê os `package.json` da raiz, dos workspaces e das subpastas de 1º nível. */
export async function coletarContexto(raiz: string): Promise<ContextoProjeto> {
  const pkgRaiz = await lerJson(join(raiz, 'package.json'));
  const arquivosRaiz = await nomesNaPasta(raiz);
  const gerenciadorRaiz = gerenciadorDe(arquivosRaiz, pkgRaiz);

  const candidatas = new Set<string>();
  if (pkgRaiz) candidatas.add('');
  for (const p of await expandir(raiz, await padroesWorkspace(raiz, pkgRaiz))) candidatas.add(p);
  try {
    for (const item of await readdir(raiz, { withFileTypes: true })) {
      if (item.isDirectory() && !item.name.startsWith('.') && !IGNORAR.has(item.name)) candidatas.add(item.name);
    }
  } catch {
    // raiz ilegível: devolve vazio
  }

  const pacotes: PacoteProjeto[] = [];
  for (const pasta of [...candidatas].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)))) {
    if (pacotes.length >= MAX_PACOTES) break;
    const pkg = pasta === '' ? pkgRaiz : await lerJson(join(raiz, pasta, 'package.json'));
    if (!pkg) continue;
    const gerenciador = gerenciadorDe(pasta === '' ? arquivosRaiz : await nomesNaPasta(join(raiz, pasta)), pkg) ?? gerenciadorRaiz ?? 'npm';
    const scripts: Record<string, string> = {};
    if (pkg.scripts && typeof pkg.scripts === 'object') {
      for (const [nome, valor] of Object.entries(pkg.scripts)) if (typeof valor === 'string') scripts[nome] = valor;
    }
    pacotes.push({ pasta, nome: typeof pkg.name === 'string' ? pkg.name : null, gerenciador, scripts, stack: detectarStack(pkg) });
  }

  const stack: Stack = {};
  for (const pacote of pacotes) for (const [k, v] of Object.entries(pacote.stack)) stack[k] ??= v;

  const comandos: Comando[] = [];
  for (const pacote of pacotes) {
    const uteis = Object.keys(pacote.scripts).filter((s) => SCRIPT_UTIL.test(s)).slice(0, MAX_COMANDOS_POR_PACOTE);
    for (const script of uteis) comandos.push({ pasta: pacote.pasta, script, linha: linhaDoComando(pacote.gerenciador, pacote.pasta, script) });
  }
  return { pacotes, stack, comandos };
}
