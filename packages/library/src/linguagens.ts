import { LINGUAGENS, type Linguagem } from '@bayeux/core';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Pastas que nunca contam na detecção (dependências e saídas de build). */
const IGNORAR = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'target', 'venv', '__pycache__']);

async function nomes(pasta: string): Promise<{ arquivos: Set<string>; pastas: string[] }> {
  try {
    const itens = await readdir(pasta, { withFileTypes: true });
    return {
      arquivos: new Set(itens.filter((i) => i.isFile()).map((i) => i.name)),
      pastas: itens.filter((i) => i.isDirectory() && !i.isSymbolicLink() && !i.name.startsWith('.') && !IGNORAR.has(i.name)).map((i) => i.name),
    };
  } catch {
    return { arquivos: new Set(), pastas: [] };
  }
}

async function usaTypescript(pasta: string): Promise<boolean> {
  try {
    const pkg = JSON.parse(await readFile(join(pasta, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, unknown>;
      devDependencies?: Record<string, unknown>;
    };
    return Boolean(pkg?.dependencies?.typescript ?? pkg?.devDependencies?.typescript);
  } catch {
    return false;
  }
}

/** Linguagens de uma pasta só (sem descer). */
export async function linguagensDaPasta(pasta: string, arquivos?: Set<string>): Promise<Set<Linguagem>> {
  const lista = arquivos ?? (await nomes(pasta)).arquivos;
  const achadas = new Set<Linguagem>();
  if (lista.has('package.json')) {
    achadas.add('js');
    if (lista.has('tsconfig.json') || (await usaTypescript(pasta))) achadas.add('ts');
  } else if (lista.has('tsconfig.json')) {
    achadas.add('ts');
  }
  if (lista.has('pom.xml')) achadas.add('java');
  if (lista.has('requirements.txt')) achadas.add('python');
  return achadas;
}

/**
 * Linguagens do projeto pela raiz e pelas subpastas de 1º nível (`frontend/` + `backend/` sem pacote na
 * raiz também contam): `package.json` → JS (e TS com `typescript` ou `tsconfig.json`), `pom.xml` → Java,
 * `requirements.txt` → Python. Projeto TS também conta como JS.
 */
export async function detectarLinguagens(raiz: string): Promise<Linguagem[]> {
  const { arquivos, pastas } = await nomes(raiz);
  const todas = await linguagensDaPasta(raiz, arquivos);
  for (const sub of pastas.slice(0, 50)) {
    for (const l of await linguagensDaPasta(join(raiz, sub))) todas.add(l);
  }
  if (todas.has('ts')) todas.add('js');
  return LINGUAGENS.filter((l) => todas.has(l));
}
