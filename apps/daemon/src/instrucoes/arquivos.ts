import { CaminhoRelativo, NOME_ITEM, type GrupoArquivo, type PapelArquivo } from '@bayeux/core';
import { BadRequestException } from '@nestjs/common';
import { lstat, mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Acesso seguro aos arquivos de instruções dentro da pasta do projeto. */

export interface Classificacao {
  papel: PapelArquivo;
  grupo: GrupoArquivo;
}

const NOME = NOME_ITEM.source.slice(1, -1);
const SEGMENTO = '[A-Za-z0-9._-]+';

const FONTES: [RegExp, GrupoArquivo][] = [
  [/^AGENTS\.md$/, 'projeto'],
  [/^\.bayeux\/projeto\.md$/, 'projeto'],
  [new RegExp(`^\\.bayeux/memoria/${NOME}\\.md$`), 'memoria'],
  [new RegExp(`^\\.bayeux/agentes/${NOME}\\.md$`), 'agentes'],
  [new RegExp(`^\\.bayeux/skills/${NOME}/SKILL\\.md$`), 'skills'],
  [/^\.bayeux\/adaptadores\/claude-code\/(CLAUDE\.md|settings\.json|claudeignore)$/, 'extras'],
  [new RegExp(`^\\.bayeux/adaptadores/claude-code/agentes/${NOME}\\.yaml$`), 'extras'],
];

/** Arquivos de uma skill além do SKILL.md (scripts, referências) também são fonte, mas só copiados. */
const ARQUIVO_DE_SKILL_FONTE = new RegExp(`^\\.bayeux/skills/${NOME}(/${SEGMENTO})+$`);

const GERADOS: RegExp[] = [
  /^CLAUDE\.md$/,
  /^\.claudeignore$/,
  /^\.claude\/settings\.json$/,
  /^\.claude\/hooks\/bayeux-arquivo-alterado\.mjs$/,
  new RegExp(`^\\.claude/agents/${SEGMENTO}\\.md$`),
  new RegExp(`^\\.claude/skills/${SEGMENTO}(/${SEGMENTO})+$`),
];

/** Fonte editável pela tela, gerado ou `null` (fora da lista: a API recusa). */
export function classificar(caminho: string): Classificacao | null {
  if (!CaminhoRelativo.safeParse(caminho).success) return null;
  for (const [re, grupo] of FONTES) if (re.test(caminho)) return { papel: 'fonte', grupo };
  if (GERADOS.some((re) => re.test(caminho))) return { papel: 'gerado', grupo: 'gerados' };
  return null;
}

export function ehArquivoDeSkillFonte(caminho: string): boolean {
  return CaminhoRelativo.safeParse(caminho).success && ARQUIVO_DE_SKILL_FONTE.test(caminho);
}

/**
 * Recusa caminhos que passam por links simbólicos (o arquivo poderia estar fora do projeto).
 * Para no primeiro trecho que não existe.
 */
async function verificarSemLinks(raiz: string, caminho: string): Promise<void> {
  // Defesa extra: nada de caminho absoluto, `..` ou `\\`, mesmo vindo de código interno.
  if (!CaminhoRelativo.safeParse(caminho).success) {
    throw new BadRequestException({ mensagem: `Caminho inválido: ${caminho}` });
  }
  let atual = raiz;
  for (const parte of caminho.split('/')) {
    atual = join(atual, parte);
    let info;
    try {
      info = await lstat(atual);
    } catch (erro) {
      if ((erro as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw erro;
    }
    if (info.isSymbolicLink()) {
      throw new BadRequestException({ mensagem: `${caminho} passa por um link simbólico; o Bayeux não lê nem grava por links.` });
    }
  }
}

/** Lê um arquivo do projeto; `null` se não existir. */
export async function ler(raiz: string, caminho: string): Promise<Buffer | null> {
  await verificarSemLinks(raiz, caminho);
  try {
    return await readFile(join(raiz, caminho));
  } catch (erro) {
    const codigo = (erro as NodeJS.ErrnoException).code;
    if (codigo === 'ENOENT' || codigo === 'EISDIR') return null;
    throw erro;
  }
}

export async function lerTexto(raiz: string, caminho: string): Promise<string | null> {
  return (await ler(raiz, caminho))?.toString('utf8') ?? null;
}

/** Grava de forma atômica (arquivo temporário + rename). */
export async function gravar(raiz: string, caminho: string, conteudo: string | Buffer): Promise<void> {
  await verificarSemLinks(raiz, caminho);
  const destino = join(raiz, caminho);
  await mkdir(dirname(destino), { recursive: true });
  await verificarSemLinks(raiz, caminho);
  const temporario = `${destino}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporario, conteudo);
  await rename(temporario, destino);
}

/** Apaga o arquivo e as pastas que ficarem vazias até `parar` (exclusivo). */
export async function apagar(raiz: string, caminho: string, parar: string): Promise<void> {
  await verificarSemLinks(raiz, caminho);
  await rm(join(raiz, caminho), { force: true });
  let pasta = dirname(caminho);
  while (pasta !== '.' && pasta !== parar && pasta.startsWith(`${parar}/`)) {
    try {
      await rmdir(join(raiz, pasta));
    } catch {
      break;
    }
    pasta = dirname(pasta);
  }
}

/** Arquivos (relativos à raiz) dentro de `pasta`, recursivo, ignorando links simbólicos. */
export async function listarArquivos(raiz: string, pasta: string, profundidade = 4): Promise<string[]> {
  await verificarSemLinks(raiz, pasta);
  const saida: string[] = [];
  async function visitar(relativa: string, nivel: number): Promise<void> {
    let itens;
    try {
      itens = await readdir(join(raiz, relativa), { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of itens) {
      const caminho = `${relativa}/${item.name}`;
      if (item.isSymbolicLink() || item.name.endsWith('.tmp')) continue;
      if (item.isDirectory() && nivel < profundidade) await visitar(caminho, nivel + 1);
      else if (item.isFile()) saida.push(caminho);
    }
  }
  await visitar(pasta, 1);
  return saida.sort();
}

/** Subpastas diretas de `pasta` (sem links simbólicos). */
export async function listarPastas(raiz: string, pasta: string): Promise<string[]> {
  await verificarSemLinks(raiz, pasta);
  try {
    return (await readdir(join(raiz, pasta), { withFileTypes: true }))
      .filter((i) => i.isDirectory() && !i.isSymbolicLink())
      .map((i) => i.name)
      .sort();
  } catch {
    return [];
  }
}
