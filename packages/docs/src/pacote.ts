import { ArquivoItem, ManifestoDocs, NOME_ITEM, refPacote, VERSAO_PACOTE, type AchadoInjecao } from '@bayeux/core';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { verificarInjecao } from './injecao.js';

/**
 * Um pacote de documentação no disco (especificação, "Formato de um pacote"):
 *
 * ```
 * <raiz>/<id>@<versao>/
 * ├── bayeux.doc.json   ← manifesto
 * ├── resumo.md         ← visão geral curta (sempre carregada primeiro)
 * ├── mudancas.md       ← o que mudou em relação à versão anterior
 * ├── armadilhas.md     ← erros comuns, boas práticas, segurança
 * ├── topicos/*.md      ← um arquivo por tema
 * └── exemplos/*        ← trechos de código testados nessa versão
 * ```
 *
 * A pasta é a fonte da verdade. Nada aqui segue links simbólicos.
 */

export const ARQUIVO_MANIFESTO_DOCS = 'bayeux.doc.json';
export const ARQUIVOS_FIXOS = ['resumo.md', 'mudancas.md', 'armadilhas.md'] as const;
export const PASTA_TOPICOS = 'topicos';
export const PASTA_EXEMPLOS = 'exemplos';

/** Limites do conteúdo: um pacote é resumo e trechos, não a documentação inteira. */
export const LIMITE_ARQUIVOS_PACOTE = 200;
export const LIMITE_TAMANHO_PACOTE = 8 * 1024 * 1024;

/** Extensões aceitas em `exemplos/` (código e texto; nada executável por si). */
const EXTENSOES_EXEMPLO = /\.(md|txt|js|mjs|cjs|ts|tsx|jsx|json|ya?ml|py|java|kt|go|rb|php|cs|sh|sql|html|css|toml|xml|http)$/i;

export function pastaDoPacote(raiz: string, id: string, versao: string): string {
  if (!NOME_ITEM.test(id) || !VERSAO_PACOTE.test(versao)) throw new Error(`Pacote inválido: ${id}@${versao}`);
  return join(raiz, refPacote(id, versao));
}

/** Problemas do conteúdo do pacote (lista vazia = válido). */
export function validarConteudo(arquivos: ArquivoItem[]): string[] {
  const erros: string[] = [];
  const caminhos = new Set(arquivos.map((a) => a.caminho));
  if (!caminhos.has('resumo.md')) erros.push('Falta o resumo.md.');
  else if (arquivos.find((a) => a.caminho === 'resumo.md')!.conteudo.trim() === '') erros.push('O resumo.md está vazio.');
  if (arquivos.length > LIMITE_ARQUIVOS_PACOTE) erros.push(`O pacote passou de ${LIMITE_ARQUIVOS_PACOTE} arquivos.`);
  const tamanho = arquivos.reduce((s, a) => s + Buffer.byteLength(a.conteudo), 0);
  if (tamanho > LIMITE_TAMANHO_PACOTE) erros.push('O pacote passou de 8 MB.');
  for (const a of arquivos) {
    const valido = ArquivoItem.safeParse(a);
    if (!valido.success) {
      erros.push(`Caminho inválido: ${a.caminho}`);
      continue;
    }
    const partes = a.caminho.split('/');
    if (partes.length === 1) {
      if (a.caminho === ARQUIVO_MANIFESTO_DOCS) erros.push(`${ARQUIVO_MANIFESTO_DOCS} não é conteúdo.`);
      else if (!(ARQUIVOS_FIXOS as readonly string[]).includes(a.caminho)) erros.push(`Arquivo fora do formato: ${a.caminho}`);
    } else if (partes[0] === PASTA_TOPICOS) {
      if (partes.length !== 2 || !a.caminho.endsWith('.md')) erros.push(`Tópico fora do formato (topicos/<tema>.md): ${a.caminho}`);
    } else if (partes[0] === PASTA_EXEMPLOS) {
      if (partes.length > 3 || !EXTENSOES_EXEMPLO.test(a.caminho)) erros.push(`Exemplo fora do formato: ${a.caminho}`);
    } else {
      erros.push(`Pasta fora do formato: ${a.caminho}`);
    }
  }
  return erros;
}

/** SHA-256 do conteúdo, em ordem de caminho, sem o manifesto e com quebras de linha normalizadas. */
export function checksumDocs(arquivos: ArquivoItem[]): string {
  const h = createHash('sha256');
  for (const a of [...arquivos].sort((x, y) => (x.caminho < y.caminho ? -1 : x.caminho > y.caminho ? 1 : 0))) {
    if (a.caminho === ARQUIVO_MANIFESTO_DOCS) continue;
    h.update(a.caminho).update('\0').update(a.conteudo.replace(/\r\n/g, '\n')).update('\0');
  }
  return h.digest('hex');
}

async function ehLink(caminho: string): Promise<boolean> {
  try {
    return (await lstat(caminho)).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Arquivos de conteúdo de uma pasta de pacote (sem o manifesto, ocultos e links), em ordem. */
export async function lerConteudo(pasta: string): Promise<ArquivoItem[]> {
  const saida: ArquivoItem[] = [];
  let tamanho = 0;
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
      if (caminho === ARQUIVO_MANIFESTO_DOCS) continue;
      if (item.isDirectory() && nivel < 3) await visitar(caminho, nivel + 1);
      else if (item.isFile() && saida.length < LIMITE_ARQUIVOS_PACOTE + 1 && tamanho <= LIMITE_TAMANHO_PACOTE) {
        const conteudo = await readFile(join(pasta, caminho), 'utf8');
        tamanho += Buffer.byteLength(conteudo);
        saida.push({ caminho, conteudo });
      }
    }
  }
  await visitar('', 1);
  return saida;
}

export async function lerManifesto(pasta: string): Promise<ManifestoDocs | null> {
  const caminho = join(pasta, ARQUIVO_MANIFESTO_DOCS);
  if (await ehLink(caminho)) return null;
  try {
    const lido = ManifestoDocs.safeParse(JSON.parse(await readFile(caminho, 'utf8')));
    return lido.success ? lido.data : null;
  } catch {
    return null;
  }
}

export interface PacoteLido {
  manifesto: ManifestoDocs;
  arquivos: ArquivoItem[];
  /** O `sha256` do manifesto bate com o conteúdo. */
  checksumOk: boolean;
  achados: AchadoInjecao[];
  atualizadoEm: string;
}

/** Lê e confere uma pasta de pacote; `null` se não for um pacote válido. */
export async function lerPacoteDaPasta(pasta: string): Promise<PacoteLido | null> {
  if (await ehLink(pasta)) return null;
  const manifesto = await lerManifesto(pasta);
  if (!manifesto) return null;
  const arquivos = await lerConteudo(pasta);
  if (validarConteudo(arquivos).length > 0) return null;
  return {
    manifesto,
    arquivos,
    checksumOk: manifesto.sha256 === checksumDocs(arquivos),
    achados: verificarInjecao(arquivos),
    atualizadoEm: (await stat(join(pasta, ARQUIVO_MANIFESTO_DOCS))).mtime.toISOString(),
  };
}

/** Pacotes válidos da raiz (`<id>@<versao>/`), em ordem; pastas que não são pacote ficam de fora. */
export async function listarPacotes(raiz: string): Promise<PacoteLido[]> {
  let nomes: string[];
  try {
    nomes = (await readdir(raiz, { withFileTypes: true }))
      .filter((i) => i.isDirectory() && !i.isSymbolicLink() && !i.name.startsWith('.'))
      .map((i) => i.name)
      .sort();
  } catch {
    return [];
  }
  const saida: PacoteLido[] = [];
  for (const nome of nomes) {
    const lido = await lerPacoteDaPasta(join(raiz, nome));
    if (lido && refPacote(lido.manifesto.id, lido.manifesto.versao) === nome) saida.push(lido);
  }
  return saida;
}

const json = (dado: unknown) => `${JSON.stringify(dado, null, 2)}\n`;

async function escreverArquivos(pasta: string, arquivos: ArquivoItem[]): Promise<void> {
  for (const a of arquivos) {
    const valido = ArquivoItem.parse(a);
    const destino = join(pasta, ...valido.caminho.split('/'));
    await mkdir(dirname(destino), { recursive: true });
    await writeFile(destino, valido.conteudo);
  }
}

/**
 * Grava (ou substitui) um pacote inteiro numa pasta: o conteúdo e o manifesto com o checksum calculado.
 * Monta numa pasta temporária e troca de uma vez.
 */
export async function gravarPacote(pasta: string, manifesto: ManifestoDocs, arquivos: ArquivoItem[]): Promise<ManifestoDocs> {
  const erros = validarConteudo(arquivos);
  if (erros.length > 0) throw new Error(erros.join(' '));
  const meta = ManifestoDocs.parse({ ...manifesto, sha256: checksumDocs(arquivos) });
  if (await ehLink(pasta)) throw new Error('A pasta do pacote é um link simbólico.');
  await mkdir(dirname(pasta), { recursive: true });
  const nova = `${pasta}.${process.pid}.${Date.now()}.tmp`;
  await mkdir(nova, { recursive: true });
  try {
    await escreverArquivos(nova, arquivos);
    await writeFile(join(nova, ARQUIVO_MANIFESTO_DOCS), json(meta));
    await rm(pasta, { recursive: true, force: true });
    await rename(nova, pasta);
  } catch (erro) {
    await rm(nova, { recursive: true, force: true });
    throw erro;
  }
  return meta;
}

/** Regrava só o manifesto (verificado, verificação), mantendo o checksum do conteúdo. */
export async function gravarManifesto(pasta: string, manifesto: ManifestoDocs): Promise<void> {
  const meta = ManifestoDocs.parse(manifesto);
  if (await ehLink(pasta)) throw new Error('A pasta do pacote é um link simbólico.');
  const tmp = join(pasta, `${ARQUIVO_MANIFESTO_DOCS}.${process.pid}.tmp`);
  await writeFile(tmp, json(meta));
  await rename(tmp, join(pasta, ARQUIVO_MANIFESTO_DOCS));
}

export async function removerPasta(pasta: string): Promise<void> {
  await rm(pasta, { recursive: true, force: true });
}
