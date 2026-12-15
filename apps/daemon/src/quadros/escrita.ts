import type { CampoBoard, Coluna, QuadroBoard } from '@bayeux/core';
import { and, eq } from 'drizzle-orm';
import type { Banco } from '../banco/banco';
import { quadros, tarefasIssues } from '../banco/schema';
import type { ClienteGithub } from '../git/github/cliente';

/** Último valor lido ou escrito de cada campo; `escritoEm` (relógio local) marca o que o Bayeux escreveu. */
export type Valores = Record<
  string,
  { valor: string | null; atualizadoEm: string; escritoEm?: string }
>;

/** Chave de uma linha de `tarefas_issues`. */
export interface ChaveIssue {
  tarefaId: string;
  repo: string;
  numero: number;
}

/** O que se precisa do quadro para escrever no Project: o id do nó e o campo Status guardado. */
export function destinoDaEscrita(
  banco: Banco,
  quadro: QuadroBoard,
): { projectId: string | null; campoStatus: CampoBoard | undefined } {
  const linha = banco
    .select({ p: quadros.projectNodeId, s: quadros.campoStatusId })
    .from(quadros)
    .where(eq(quadros.id, quadro.id))
    .get();
  const campoStatus =
    quadro.campos.find((c) => c.id === linha?.s) ?? quadro.campos.find((c) => c.nome === 'Status');
  return { projectId: linha?.p ?? null, campoStatus };
}

/** Nome da opção do Status para a coluna, pelo id da opção (o nome pode ter mudado no GitHub). */
export function statusDaColuna(
  campoStatus: CampoBoard | undefined,
  coluna: Pick<Coluna, 'opcaoId' | 'nome'>,
): string {
  return campoStatus?.opcoes.find((o) => o.id === coluna.opcaoId)?.nome ?? coluna.nome;
}

/** Coluna do quadro para o nome da opção do Status lido no item: pelo id da opção, depois pelo nome. */
export function colunaDoStatus(
  quadro: QuadroBoard,
  campoStatus: CampoBoard | undefined,
  nome: string | null,
): Coluna | null {
  if (!nome) return null;
  const opcao = campoStatus?.opcoes.find((o) => o.nome === nome);
  return (
    (opcao && quadro.colunas.find((c) => c.opcaoId === opcao.id)) ||
    quadro.colunas.find((c) => c.nome === nome) ||
    null
  );
}

export function lerValores(banco: Banco, chave: ChaveIssue): Valores {
  const linha = banco
    .select({ v: tarefasIssues.valores })
    .from(tarefasIssues)
    .where(daChave(chave))
    .get();
  return linha ? (JSON.parse(linha.v) as Valores) : {};
}

export function gravarValores(banco: Banco, chave: ChaveIssue, valores: Valores): void {
  banco
    .update(tarefasIssues)
    .set({ valores: JSON.stringify(valores), sincronizadaEm: new Date().toISOString() })
    .where(daChave(chave))
    .run();
}

/**
 * Escreve um campo do item no Project e guarda em `valores` o valor escrito, para o polling saber que a
 * mudança foi do Bayeux (sem eco). `null` limpa o campo.
 */
export async function escreverCampoDoItem(p: {
  banco: Banco;
  cliente: ClienteGithub;
  projectId: string;
  itemId: string;
  chave: ChaveIssue;
  campo: CampoBoard;
  valor: string | number | null;
}): Promise<void> {
  await p.cliente.atualizarCampo(p.projectId, p.itemId, p.campo, p.valor);
  const valores = lerValores(p.banco, p.chave);
  const agora = new Date().toISOString();
  valores[p.campo.id] = {
    valor: p.valor === null ? null : String(p.valor),
    atualizadoEm: agora,
    escritoEm: agora,
  };
  gravarValores(p.banco, p.chave, valores);
}

function daChave(c: ChaveIssue) {
  return and(
    eq(tarefasIssues.tarefaId, c.tarefaId),
    eq(tarefasIssues.repo, c.repo),
    eq(tarefasIssues.numero, c.numero),
  );
}
