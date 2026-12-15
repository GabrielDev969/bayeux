import type {
  CampoBoard,
  CampoLidoDoBoard,
  CamposTarefa,
  Complexidade,
  CorrespondenciaCampos,
  TipoTarefa,
} from '@bayeux/core';
import type { ItemProject } from '../git/github/cliente';

/** O que se precisa de um board para ler um item: pode vir do quadro ligado ou de uma leitura avulsa do Project. */
export interface ContextoBoard {
  project: string;
  /** Id do campo Status; `null` se o Project não tem. */
  statusId: string | null;
  correspondencia: CorrespondenciaCampos;
  campos: CampoBoard[];
}

const DATA = /^\d{4}-\d{2}-\d{2}/;

/**
 * Valores do item em campos da tarefa (pela correspondência) e, em `camposDoBoard`, os campos que o Bayeux não
 * conhece (nome e valor, só leitura). O Status vira coluna e os labels vêm da issue, não do Project.
 */
export function camposDoItem(
  ctx: ContextoBoard,
  item: ItemProject,
  labels: string[],
): { campos: CamposTarefa; camposDoBoard: CampoLidoDoBoard[] } {
  const lido = (id: string | undefined): string | null =>
    id ? (item.valores[id]?.valor ?? null) : null;
  const texto = (id: string | undefined) => lido(id)?.trim() || null;
  const data = (id: string | undefined) => {
    const v = lido(id);
    return v && DATA.test(v) ? v.slice(0, 10) : null;
  };
  const pontosBrutos = lido(ctx.correspondencia.pontos);
  const pontos =
    pontosBrutos !== null &&
    pontosBrutos.trim() !== '' &&
    Number.isFinite(Number(pontosBrutos)) &&
    Number(pontosBrutos) >= 0
      ? Number(pontosBrutos)
      : null;
  const campos: CamposTarefa = {
    labels,
    inicio: data(ctx.correspondencia.inicio),
    entrega: data(ctx.correspondencia.entrega),
    prioridade: texto(ctx.correspondencia.prioridade),
    tamanho: texto(ctx.correspondencia.tamanho),
    pontos,
    tipoNoBoard: texto(ctx.correspondencia.tipoNoBoard),
  };
  const conhecidos = new Set<string>([
    ...Object.values(ctx.correspondencia).filter((x): x is string => !!x),
    ...(ctx.statusId ? [ctx.statusId] : []),
  ]);
  const nomes = new Map(ctx.campos.map((c) => [c.id, c.nome]));
  const camposDoBoard: CampoLidoDoBoard[] = [];
  for (const [id, v] of Object.entries(item.valores)) {
    if (conhecidos.has(id) || v.valor === null || v.valor.trim() === '') continue;
    const nome = nomes.get(id);
    if (nome) camposDoBoard.push({ nome, valor: v.valor });
  }
  return { campos, camposDoBoard };
}

/** Status do item (nome da opção); `null` sem Status. */
export function statusDoItem(
  ctx: Pick<ContextoBoard, 'statusId'>,
  item: ItemProject,
): string | null {
  return ctx.statusId ? (item.valores[ctx.statusId]?.valor ?? null) : null;
}

/** Tipo da tarefa pelo Item Type do board: Bug → bug, Feature → feature, o resto → melhoria; `null` sem valor. */
export function tipoDoBoard(tipoNoBoard: string | null): TipoTarefa | null {
  if (!tipoNoBoard) return null;
  const t = tipoNoBoard.trim().toLowerCase();
  if (t === 'bug') return 'bug';
  if (t === 'feature') return 'feature';
  return 'melhoria';
}

/** Complexidade pelo Size do board: XS/S → simples, M → media, L/XL → complexa; `null` se não reconhece. */
export function complexidadeDoTamanho(tamanho: string | null): Complexidade | null {
  switch (tamanho?.trim().toUpperCase()) {
    case 'XS':
    case 'S':
      return 'simples';
    case 'M':
      return 'media';
    case 'L':
    case 'XL':
      return 'complexa';
    default:
      return null;
  }
}
