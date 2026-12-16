import type { AcaoBay } from '@bayeux/core';
import { eq } from 'drizzle-orm';
import type { Banco } from '../../banco/banco';
import { projetos } from '../../banco/schema';
import type { IssuesService } from '../../git/issues.service';
import type { EventosService } from '../../eventos/eventos.service';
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
  /** A última mensagem do usuário veio por voz. */
  porVoz: boolean;
}

/** A pergunta do cartão com o que a prévia mostrou: `numero` (ou o trecho `contem`) diz se o texto da IA já a fez. */
export type PerguntaDoCartao = { pergunta: string } & ({ numero: number } | { contem: string });

/** A mensagem de um erro dos services (`{ mensagem }` do Nest) ou a do erro comum. */
export const mensagemDe = (erro: unknown): string => (erro as { response?: { mensagem?: string } }).response?.mensagem ?? (erro as Error).message;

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
