import type { Banco } from '../../banco/banco';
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
