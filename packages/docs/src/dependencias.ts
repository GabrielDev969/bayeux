import type { DependenciaProjeto } from '@bayeux/core';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { versaoConcreta } from './faixa.js';

/**
 * Dependências declaradas no projeto e a versão de cada uma, para casar com os pacotes de docs:
 * `package.json` (versão instalada em `node_modules`, senão a mínima da faixa), `pom.xml` e
 * `requirements.txt`. Lê a raiz, as subpastas de 1º nível e as de `apps/`, `packages/` e `services/`.
 */

const PASTAS_DE_MONOREPO = ['apps', 'packages', 'services'];
const IGNORAR = new Set(['node_modules', '.git', '.bayeux', '.bayeux-workspace', '.claude', 'dist', 'build', 'out', '.next', 'target', 'venv', '.venv']);

async function lerTexto(caminho: string): Promise<string | null> {
  try {
    if ((await lstat(caminho)).isSymbolicLink()) return null;
    return await readFile(caminho, 'utf8');
  } catch {
    return null;
  }
}

async function subpastas(pasta: string): Promise<string[]> {
  try {
    return (await readdir(pasta, { withFileTypes: true }))
      .filter((i) => i.isDirectory() && !i.isSymbolicLink() && !i.name.startsWith('.') && !IGNORAR.has(i.name))
      .map((i) => i.name)
      .sort();
  } catch {
    return [];
  }
}

/** Pastas (relativas) onde procurar arquivos de dependências. */
async function pastasCandidatas(raiz: string): Promise<string[]> {
  const saida = [''];
  for (const nome of await subpastas(raiz)) {
    saida.push(nome);
    if (PASTAS_DE_MONOREPO.includes(nome)) for (const sub of await subpastas(join(raiz, nome))) saida.push(`${nome}/${sub}`);
  }
  return saida;
}

interface PackageJson {
  version?: unknown;
  homepage?: unknown;
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, unknown>;
  peerDependencies?: Record<string, unknown>;
}

function lerJson(texto: string | null): PackageJson | null {
  if (!texto) return null;
  try {
    const v = JSON.parse(texto) as unknown;
    return v && typeof v === 'object' ? (v as PackageJson) : null;
  } catch {
    return null;
  }
}

/** Versão instalada e homepage, de `node_modules/<nome>/package.json` na pasta ou na raiz. */
async function instalado(raiz: string, pasta: string, nome: string): Promise<{ versao: string | null; homepage: string | null }> {
  for (const base of pasta === '' ? [raiz] : [join(raiz, pasta), raiz]) {
    const pj = lerJson(await lerTexto(join(base, 'node_modules', ...nome.split('/'), 'package.json')));
    if (pj) {
      return {
        versao: typeof pj.version === 'string' ? pj.version : null,
        homepage: typeof pj.homepage === 'string' && /^https?:\/\//.test(pj.homepage) ? pj.homepage : null,
      };
    }
  }
  return { versao: null, homepage: null };
}

async function doPackageJson(raiz: string, pasta: string): Promise<DependenciaProjeto[]> {
  const pj = lerJson(await lerTexto(join(raiz, pasta, 'package.json')));
  if (!pj) return [];
  const saida: DependenciaProjeto[] = [];
  for (const grupo of [pj.dependencies, pj.devDependencies, pj.peerDependencies]) {
    if (!grupo || typeof grupo !== 'object') continue;
    for (const [nome, declarada] of Object.entries(grupo)) {
      if (typeof declarada !== 'string' || saida.some((d) => d.nome === nome)) continue;
      // `workspace:*`, `file:`, `link:` e `git+` são do próprio projeto ou sem versão publicada.
      if (/^(workspace|file|link|git\+|github):/.test(declarada)) continue;
      const inst = await instalado(raiz, pasta, nome);
      saida.push({
        nome,
        declarada,
        versao: inst.versao ?? versaoConcreta(declarada.replace(/^npm:[^@]+@/, '')),
        ecossistema: 'npm',
        pasta,
        homepage: inst.homepage,
      });
    }
  }
  return saida;
}

async function doPom(raiz: string, pasta: string): Promise<DependenciaProjeto[]> {
  const xml = await lerTexto(join(raiz, pasta, 'pom.xml'));
  if (!xml) return [];
  const saida: DependenciaProjeto[] = [];
  for (const m of xml.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
    const corpo = m[1]!;
    const grupo = /<groupId>\s*([^<\s]+)\s*<\/groupId>/.exec(corpo)?.[1];
    const artefato = /<artifactId>\s*([^<\s]+)\s*<\/artifactId>/.exec(corpo)?.[1];
    const versao = /<version>\s*([^<\s]+)\s*<\/version>/.exec(corpo)?.[1] ?? '';
    if (!artefato) continue;
    const concreta = versao.startsWith('${') ? null : versaoConcreta(versao);
    saida.push({ nome: grupo ? `${grupo}:${artefato}` : artefato, declarada: versao, versao: concreta, ecossistema: 'maven', pasta, homepage: null });
  }
  return saida;
}

async function doRequirements(raiz: string, pasta: string): Promise<DependenciaProjeto[]> {
  const texto = await lerTexto(join(raiz, pasta, 'requirements.txt'));
  if (!texto) return [];
  const saida: DependenciaProjeto[] = [];
  for (const linha of texto.split('\n')) {
    const limpa = linha.replace(/#.*/, '').trim();
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*(?:(==|>=|~=|<=|>|<|!=)\s*([^;,\s]+))?/.exec(limpa);
    if (!m || limpa.startsWith('-')) continue;
    const declarada = m[2] ? `${m[2]}${m[3]}` : '';
    saida.push({
      nome: m[1]!.toLowerCase(),
      declarada,
      versao: m[2] === '==' || m[2] === '>=' || m[2] === '~=' ? versaoConcreta(m[3]) : null,
      ecossistema: 'pip',
      pasta,
      homepage: null,
    });
  }
  return saida;
}

/** Dependências do projeto, por pasta. A mesma lib em duas pastas aparece duas vezes. */
export async function lerDependencias(raiz: string): Promise<DependenciaProjeto[]> {
  const saida: DependenciaProjeto[] = [];
  for (const pasta of await pastasCandidatas(raiz)) {
    saida.push(...(await doPackageJson(raiz, pasta)), ...(await doPom(raiz, pasta)), ...(await doRequirements(raiz, pasta)));
  }
  return saida;
}

/** A dependência de nome `nome` (sem diferenciar maiúsculas); com várias pastas, a de maior versão. */
export function acharDependencia(deps: DependenciaProjeto[], nomes: string[]): DependenciaProjeto | null {
  const alvo = new Set(nomes.map((n) => n.toLowerCase()));
  const achadas = deps.filter((d) => alvo.has(d.nome.toLowerCase()) || alvo.has(d.nome.split(':').pop()!.toLowerCase()));
  if (achadas.length === 0) return null;
  return achadas.sort((a, b) => (b.versao ?? '').localeCompare(a.versao ?? '', undefined, { numeric: true }))[0]!;
}
