import type { AcaoBay } from '@bayeux/core';
import { eq } from 'drizzle-orm';
import type { Banco } from '../../banco/banco';
import { projetos } from '../../banco/schema';
import type { IssuesService } from '../../git/issues.service';
import type { BoardService } from '../../quadros/board.service';
import type { IssuesNovasService } from '../../quadros/issues-novas.service';
import type { QuadrosService } from '../../quadros/quadros.service';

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
  /** A última mensagem do usuário veio por voz. */
  porVoz: boolean;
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
