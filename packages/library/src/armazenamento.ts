import {
  ArquivoItem,
  MetadadosItem,
  MetadadosPerfil,
  NOME_ITEM,
  PASTA_TIPO_ITEM,
  TIPOS_ITEM,
  VERSAO_SEMVER,
  type TipoItem,
} from '@bayeux/core';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { compararVersoes } from './versao.js';

/**
 * A biblioteca no disco (especificação, "Biblioteca global"):
 *
 * ```
 * <raiz>/<padroes|skills|agentes|equipes>/<id>/bayeux.item.json + conteúdo
 * <raiz>/<tipo>/<id>/.versoes/<versao>/                ← cópia de cada versão publicada
 * <raiz>/perfis/<perfil>/bayeux.perfil.json + <tipo>/<id>/...
 * ```
 *
 * A pasta é a fonte da verdade. Nada aqui segue links simbólicos.
 */

export const ARQUIVO_ITEM = 'bayeux.item.json';
export const ARQUIVO_PERFIL = 'bayeux.perfil.json';
export const PASTA_VERSOES = '.versoes';
export const PASTA_PERFIS = 'perfis';

/** Arquivo principal de cada tipo (o único arquivo, menos na skill). */
export const ARQUIVO_PRINCIPAL: Record<TipoItem, string> = {
  padrao: 'padrao.md',
  skill: 'SKILL.md',
  agente: 'agente.md',
  equipe: 'equipe.yaml',
};

const LIMITE_ARQUIVOS = 50;

/** Item lido da pasta. `perfil` `null` é o nível global. */
export interface ItemLido {
  metadados: MetadadosItem;
  perfil: string | null;
  atualizadoEm: string;
  /** Hash do conteúdo (arquivos do item, sem os metadados). */
  hash: string;
}

export interface PerfilLido {
  metadados: MetadadosPerfil;
}

export function pastaDoNivel(raiz: string, perfil: string | null): string {
  if (perfil !== null && !NOME_ITEM.test(perfil)) throw new Error(`Perfil inválido: ${perfil}`);
  return perfil === null ? raiz : join(raiz, PASTA_PERFIS, perfil);
}

export function pastaDoItem(raiz: string, perfil: string | null, tipo: TipoItem, id: string): string {
  if (!NOME_ITEM.test(id)) throw new Error(`Id inválido: ${id}`);
  return join(pastaDoNivel(raiz, perfil), PASTA_TIPO_ITEM[tipo], id);
}

async function ehLink(caminho: string): Promise<boolean> {
  try {
    return (await lstat(caminho)).isSymbolicLink();
  } catch {
    return false;
  }
}

async function lerJson(caminho: string): Promise<unknown> {
  if (await ehLink(caminho)) return null;
  try {
    return JSON.parse(await readFile(caminho, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

async function subpastas(pasta: string): Promise<string[]> {
  try {
    return (await readdir(pasta, { withFileTypes: true }))
      .filter((i) => i.isDirectory() && !i.isSymbolicLink())
      .map((i) => i.name)
      .sort();
  } catch {
    return [];
  }
}

/** Arquivos do conteúdo de um item (sem `bayeux.item.json`, `.versoes/`, ocultos e links), em ordem. */
export async function lerArquivosDaPasta(pasta: string): Promise<ArquivoItem[]> {
  const saida: ArquivoItem[] = [];
  async function visitar(relativa: string, nivel: number): Promise<void> {
    let itens;
    try {
      itens = await readdir(join(pasta, relativa), { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of itens.sort((a, b) => a.name.localeCompare(b.name))) {
      if (item.isSymbolicLink() || item.name.startsWith('.') || item.name.endsWith('.tmp')) continue;
      const caminho = relativa === '' ? item.name : `${relativa}/${item.name}`;
      if (caminho === ARQUIVO_ITEM) continue;
      if (item.isDirectory() && nivel < 4) await visitar(caminho, nivel + 1);
      else if (item.isFile() && saida.length < LIMITE_ARQUIVOS) {
        saida.push({ caminho, conteudo: await readFile(join(pasta, caminho), 'utf8') });
      }
    }
  }
  await visitar('', 1);
  return saida;
}

export function hashDosArquivos(arquivos: ArquivoItem[]): string {
  const h = createHash('sha256');
  for (const a of [...arquivos].sort((x, y) => (x.caminho < y.caminho ? -1 : x.caminho > y.caminho ? 1 : 0))) {
    h.update(a.caminho).update('\0').update(a.conteudo.replace(/\r\n/g, '\n')).update('\0');
  }
  return h.digest('hex');
}

async function lerItemDaPasta(pasta: string, perfil: string | null, tipo: TipoItem, id: string): Promise<ItemLido | null> {
  const caminho = join(pasta, ARQUIVO_ITEM);
  const lido = MetadadosItem.safeParse(await lerJson(caminho));
  if (!lido.success || lido.data.tipo !== tipo || lido.data.id !== id) return null;
  const arquivos = await lerArquivosDaPasta(pasta);
  if (!arquivos.some((a) => a.caminho === ARQUIVO_PRINCIPAL[tipo])) return null;
  return {
    metadados: lido.data,
    perfil,
    atualizadoEm: (await stat(caminho)).mtime.toISOString(),
    hash: hashDosArquivos(arquivos),
  };
}

export async function lerItem(raiz: string, perfil: string | null, tipo: TipoItem, id: string): Promise<ItemLido | null> {
  const pasta = pastaDoItem(raiz, perfil, tipo, id);
  if (await ehLink(pasta)) return null;
  return lerItemDaPasta(pasta, perfil, tipo, id);
}

export async function lerArquivosItem(raiz: string, perfil: string | null, tipo: TipoItem, id: string): Promise<ArquivoItem[]> {
  return lerArquivosDaPasta(pastaDoItem(raiz, perfil, tipo, id));
}

/** Itens válidos de um nível (global ou perfil). Pastas sem metadados válidos ficam de fora. */
async function listarNivel(raiz: string, perfil: string | null): Promise<ItemLido[]> {
  const saida: ItemLido[] = [];
  for (const tipo of TIPOS_ITEM) {
    const base = join(pastaDoNivel(raiz, perfil), PASTA_TIPO_ITEM[tipo]);
    for (const id of await subpastas(base)) {
      if (!NOME_ITEM.test(id)) continue;
      const item = await lerItemDaPasta(join(base, id), perfil, tipo, id);
      if (item) saida.push(item);
    }
  }
  return saida;
}

export async function listarPerfis(raiz: string): Promise<PerfilLido[]> {
  const saida: PerfilLido[] = [];
  for (const nome of await subpastas(join(raiz, PASTA_PERFIS))) {
    if (!NOME_ITEM.test(nome)) continue;
    const lido = MetadadosPerfil.safeParse(await lerJson(join(raiz, PASTA_PERFIS, nome, ARQUIVO_PERFIL)));
    if (lido.success && lido.data.nome === nome) saida.push({ metadados: lido.data });
  }
  return saida;
}

/** Todos os itens: os globais e os de cada perfil válido. */
export async function listarItens(raiz: string): Promise<ItemLido[]> {
  const itens = await listarNivel(raiz, null);
  for (const perfil of await listarPerfis(raiz)) itens.push(...(await listarNivel(raiz, perfil.metadados.nome)));
  return itens;
}

async function escreverArquivos(pasta: string, arquivos: ArquivoItem[]): Promise<void> {
  for (const a of arquivos) {
    const valido = ArquivoItem.parse(a);
    const destino = join(pasta, ...valido.caminho.split('/'));
    await mkdir(dirname(destino), { recursive: true });
    await writeFile(destino, valido.conteudo);
  }
}

const json = (dado: unknown) => `${JSON.stringify(dado, null, 2)}\n`;

/**
 * Grava (ou substitui) o conteúdo e os metadados do item e guarda a cópia da versão em `.versoes/<versao>/`.
 * O conteúdo novo é montado numa pasta temporária e trocado de uma vez.
 */
export async function gravarItem(raiz: string, perfil: string | null, metadados: MetadadosItem, arquivos: ArquivoItem[]): Promise<void> {
  const meta = MetadadosItem.parse(metadados);
  const pasta = pastaDoItem(raiz, perfil, meta.tipo, meta.id);
  if (await ehLink(pasta)) throw new Error('A pasta do item é um link simbólico.');
  await mkdir(dirname(pasta), { recursive: true });

  const nova = `${pasta}.${process.pid}.${Date.now()}.tmp`;
  await mkdir(nova, { recursive: true });
  try {
    await escreverArquivos(nova, arquivos);
    await writeFile(join(nova, ARQUIVO_ITEM), json(meta));
    const versao = join(nova, PASTA_VERSOES, meta.versao);
    await escreverArquivos(versao, arquivos);
    await writeFile(join(versao, ARQUIVO_ITEM), json(meta));
    // As versões anteriores passam para a pasta nova.
    for (const anterior of await subpastas(join(pasta, PASTA_VERSOES))) {
      if (anterior === meta.versao || !VERSAO_SEMVER.test(anterior)) continue;
      await rename(join(pasta, PASTA_VERSOES, anterior), join(nova, PASTA_VERSOES, anterior));
    }
    await rm(pasta, { recursive: true, force: true });
    await rename(nova, pasta);
  } catch (erro) {
    await rm(nova, { recursive: true, force: true });
    throw erro;
  }
}

export async function removerItem(raiz: string, perfil: string | null, tipo: TipoItem, id: string): Promise<void> {
  await rm(pastaDoItem(raiz, perfil, tipo, id), { recursive: true, force: true });
}

/** Versões publicadas do item, da mais nova para a mais antiga. */
export async function listarVersoes(raiz: string, perfil: string | null, tipo: TipoItem, id: string): Promise<{ versao: string; criadaEm: string }[]> {
  const base = join(pastaDoItem(raiz, perfil, tipo, id), PASTA_VERSOES);
  const saida: { versao: string; criadaEm: string }[] = [];
  for (const versao of await subpastas(base)) {
    if (!VERSAO_SEMVER.test(versao)) continue;
    saida.push({ versao, criadaEm: (await stat(join(base, versao))).mtime.toISOString() });
  }
  return saida.sort((a, b) => compararVersoes(b.versao, a.versao));
}

/** Conteúdo de uma versão publicada; `null` se ela não foi guardada. */
export async function lerVersao(raiz: string, perfil: string | null, tipo: TipoItem, id: string, versao: string): Promise<ArquivoItem[] | null> {
  if (!VERSAO_SEMVER.test(versao)) return null;
  const pasta = join(pastaDoItem(raiz, perfil, tipo, id), PASTA_VERSOES, versao);
  if (await ehLink(pasta)) return null;
  try {
    if (!(await stat(pasta)).isDirectory()) return null;
  } catch {
    return null;
  }
  return lerArquivosDaPasta(pasta);
}

export async function gravarPerfil(raiz: string, perfil: MetadadosPerfil): Promise<void> {
  const meta = MetadadosPerfil.parse(perfil);
  const pasta = pastaDoNivel(raiz, meta.nome);
  await mkdir(pasta, { recursive: true });
  await writeFile(join(pasta, ARQUIVO_PERFIL), json(meta));
}
