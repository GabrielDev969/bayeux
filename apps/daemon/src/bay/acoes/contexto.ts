import { BadRequestException } from '@nestjs/common';
import type { AcaoBay } from '@bayeux/core';
import { eq } from 'drizzle-orm';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import type { Banco } from '../../banco/banco';
import { projetos } from '../../banco/schema';
import type { IssuesService } from '../../git/issues.service';
import type { EventosService } from '../../eventos/eventos.service';
import type { GrafoService } from '../../grafo/grafo.service';
import type { ImportacaoService } from '../../importacao/importacao.service';
import type { InstrucoesService } from '../../instrucoes/instrucoes.service';
import type { ProjetosService } from '../../projetos/projetos.service';
import type { BoardService } from '../../quadros/board.service';
import type { IssuesNovasService } from '../../quadros/issues-novas.service';
import type { QuadrosService } from '../../quadros/quadros.service';
import type { WorkspacesService } from '../../workspaces/workspaces.service';

/**
 * O que as ações do Bay (v0.15, `acoes/<grupo>.ts`) usam: os mesmos services das telas, injetados no
 * `BayService`, e se a última mensagem do usuário veio por voz.
 */
export interface ContextoAcao {
  banco: Banco;
  issues: IssuesService;
  board: BoardService;
  issuesNovas: IssuesNovasService;
  quadros: QuadrosService;
  workspaces: WorkspacesService;
  projetos: ProjetosService;
  eventos: EventosService;
  importacao: ImportacaoService;
  instrucoes: InstrucoesService;
  grafo: GrafoService;
  /** A última mensagem do usuário veio por voz. */
  porVoz: boolean;
}

/** A pergunta do cartão com o que a prévia mostrou: `numero` (ou o trecho `contem`) diz se o texto da IA já a fez. */
export type PerguntaDoCartao = { pergunta: string } & ({ numero: number } | { contem: string });

/** A mensagem de um erro dos services (`{ mensagem }` do Nest) ou a do erro comum. */
export const mensagemDe = (erro: unknown): string => (erro as { response?: { mensagem?: string } }).response?.mensagem ?? (erro as Error).message;

/** Itens que o cartão e o resultado listam por grupo (o resto vira "e mais N"). */
export const MAX_LISTA = 10;

/** "1 issue", "3 issues". */
export const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Até `MAX_LISTA` itens separados por vírgula, com "e mais N" no fim. */
export const lista = (itens: string[]) => [...itens.slice(0, MAX_LISTA), ...(itens.length > MAX_LISTA ? [`e mais ${itens.length - MAX_LISTA}`] : [])].join(', ');

/** Sem acento, sem caixa e sem espaços nas pontas: como "Ready", "ready " e "Ríady" se comparam. */
const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/**
 * Termo de pedido por voz conferido contra o que existe (colunas do quadro, labels...): `null` se existe (sem
 * acento e sem caixa) ou se não há o que conferir; senão a mensagem que volta ao Bay pela correção do motor.
 */
export function termoDesconhecido(termo: string, conhecidos: string[]): string | null {
  if (!conhecidos.length) return null;
  const t = semAcento(termo);
  if (conhecidos.some((c) => semAcento(c) === t)) return null;
  return `'${termo}' não existe; as opções são: ${lista(conhecidos)}`;
}

export type ProjetoDaAcao = typeof projetos.$inferSelect;

export function buscarProjetoDaAcao(ctx: ContextoAcao, id: string): ProjetoDaAcao | undefined {
  return ctx.banco.select().from(projetos).where(eq(projetos.id, id)).get();
}

/**
 * Valida uma ação de projeto: sem o projeto, o cartão nasce com o erro; com ele, `projetoId` fica no cartão e
 * `validar` monta o resto. Toda ação com `projeto` dos grupos passa por aqui.
 */
export async function comProjeto(
  ctx: ContextoAcao,
  a: AcaoBay,
  id: string,
  validar: (projeto: ProjetoDaAcao) => Promise<AcaoBay>,
): Promise<AcaoBay> {
  const projeto = buscarProjetoDaAcao(ctx, id);
  if (!projeto) return { ...a, erros: [`Projeto não encontrado: ${id}. Use o id que está no resumo.`] };
  a.projetoId = projeto.id;
  return validar(projeto);
}

export const CAMINHO_INCOMPLETO = 'Use o caminho completo da pasta (ex.: /Users/…) ou escolha pelo campo.';

/**
 * Caminho como o usuário disse, completo: `~` vira a pasta do usuário; outro caminho relativo é recusado (ele
 * valeria a partir da pasta do daemon, não de onde o usuário imagina).
 */
export function caminhoCompleto(caminho: string): string {
  const c = caminho === '~' ? homedir() : caminho.startsWith('~/') ? join(homedir(), caminho.slice(2)) : caminho;
  if (!isAbsolute(c)) throw new BadRequestException({ mensagem: `${caminho}: ${CAMINHO_INCOMPLETO}` });
  return c;
}
