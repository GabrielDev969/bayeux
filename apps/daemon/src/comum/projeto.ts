import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Stack, type Projeto } from '@bayeux/core';
import { and, eq } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Banco } from '../banco/banco';
import { projetos } from '../banco/schema';
import { dadosDoProjeto, type DadosDoProjeto, type ProjetoParaDados } from '../projetos/dados';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LinhaProjeto = typeof projetos.$inferSelect;

export function paraProjeto(linha: LinhaProjeto): Projeto {
  const stack = Stack.safeParse(JSON.parse(linha.stack));
  return {
    id: linha.id,
    caminho: linha.caminho,
    nome: linha.nome,
    stack: stack.success ? stack.data : {},
    criadoEm: linha.criadoEm,
    ultimaAbertura: linha.ultimaAbertura,
    contaId: linha.contaId ?? null,
    tipo: linha.tipo ?? 'projeto',
  };
}

/** Linha do projeto ou 404 (id que não é UUID também dá 404). */
export function buscarProjeto(banco: Banco, id: string): LinhaProjeto {
  const linha = UUID.test(id) ? banco.select().from(projetos).where(eq(projetos.id, id)).get() : undefined;
  if (!linha) throw new NotFoundException({ mensagem: 'Projeto não encontrado.' });
  return linha;
}

export const MENSAGEM_REPOSITORIO_DO_WORKSPACE = 'Este repositório faz parte de um workspace: use o workspace.';

/**
 * Linha do projeto para operações que gravam dados do projeto (tarefas, equipes, agentes, instruções, biblioteca,
 * docs, configuração do git). Um repositório de workspace nunca recebe nada (D-022): 400.
 */
export function projetoQueGrava(banco: Banco, id: string): LinhaProjeto {
  const linha = buscarProjeto(banco, id);
  if (linha.tipo === 'repositorio') throw new BadRequestException({ mensagem: MENSAGEM_REPOSITORIO_DO_WORKSPACE });
  return linha;
}

/** O que os serviços passam: a linha do banco, um `Projeto` da API (sem `tipo`) ou só `{ caminho }` de uma pasta nova. */
export type ProjetoDosServicos = ProjetoParaDados & { id?: string; workspaceId?: string | null };

/**
 * Onde ficam os dados do Bayeux do projeto. Único caminho dos serviços até `dadosDoProjeto`: sem `tipo`
 * (um `Projeto` da API), a linha é buscada pelo `id`; num repositório de workspace, busca o workspace dono.
 */
export function dadosDe(banco: Banco, projeto: ProjetoDosServicos): DadosDoProjeto {
  const linha: ProjetoDosServicos =
    projeto.tipo || !projeto.id ? projeto : (banco.select().from(projetos).where(eq(projetos.id, projeto.id)).get() ?? projeto);
  if (linha.tipo !== 'repositorio') return dadosDoProjeto(linha);
  const workspace = linha.workspaceId
    ? banco.select({ caminho: projetos.caminho }).from(projetos).where(eq(projetos.id, linha.workspaceId)).get()
    : undefined;
  if (!workspace) throw new NotFoundException({ mensagem: 'O workspace deste repositório não foi encontrado.' });
  return dadosDoProjeto(linha, workspace);
}

/** Caminho real de uma pasta existente; 404 se não existe, 400 se não é pasta. */
export async function pastaExistente(caminho: string): Promise<string> {
  let real: string;
  try {
    real = await realpath(resolve(caminho));
  } catch (erro) {
    if ((erro as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new NotFoundException({ mensagem: `A pasta ${caminho} não existe.` });
    }
    throw erro;
  }
  if (!(await stat(real)).isDirectory()) {
    throw new BadRequestException({ mensagem: `${caminho} não é uma pasta.` });
  }
  return real;
}

/**
 * Projeto aberto sozinho com os vizinhos só para leitura ligados (v0.12): as pastas dos outros repositórios do
 * workspace de que esta pasta faz parte. Vazio se a opção está desligada ou a pasta não é de um workspace.
 */
export function vizinhosParaLeitura(banco: Banco, linha: LinhaProjeto): string[] {
  if (linha.tipo !== 'projeto' || !linha.vizinhosLeitura) return [];
  const filhos = banco
    .select()
    .from(projetos)
    .where(and(eq(projetos.caminho, linha.caminho), eq(projetos.tipo, 'repositorio')))
    .all();
  const vizinhos = new Set<string>();
  for (const f of filhos) {
    if (!f.workspaceId) continue;
    const irmaos = banco
      .select({ caminho: projetos.caminho })
      .from(projetos)
      .where(and(eq(projetos.workspaceId, f.workspaceId), eq(projetos.tipo, 'repositorio')))
      .all();
    for (const i of irmaos) if (i.caminho !== linha.caminho && existsSync(i.caminho)) vizinhos.add(i.caminho);
  }
  return [...vizinhos];
}
