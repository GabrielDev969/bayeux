import { CaminhoRelativo } from '@bayeux/core';
import { BadRequestException } from '@nestjs/common';
import { lstat, mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Acesso seguro a arquivos dentro da pasta do projeto: sem `..`, sem caminho absoluto e sem links simbólicos. */

/**
 * Recusa caminhos que passam por links simbólicos (o arquivo poderia estar fora do projeto).
 * Para no primeiro trecho que não existe.
 */
export async function verificarSemLinks(raiz: string, caminho: string): Promise<void> {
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
