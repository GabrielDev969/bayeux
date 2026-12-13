import { ID_CONTA_PADRAO, type Conta, type ListaContas, type Projeto, type Tarefa } from '@bayeux/core';

/** Chave do "espaço" (filtro por conta) desta janela no `localStorage`. */
export const CHAVE_ESPACO = 'bayeux.espaco';

/** Conta em que um projeto roda: a dele, se ainda existir, senão a padrão geral. */
export function contaDoProjeto(projeto: Pick<Projeto, 'contaId'>, lista: ListaContas | null): string {
  if (!lista) return projeto.contaId ?? ID_CONTA_PADRAO;
  const existe = (id: string | null) => !!id && lista.contas.some((c) => c.id === id);
  return existe(projeto.contaId) ? (projeto.contaId as string) : lista.padrao;
}

/** Conta de uma conversa nova da tarefa: a dela, senão a do projeto (ver `resolverConta`). */
export function contaDaTarefa(tarefa: Pick<Tarefa, 'contaId'>, projeto: Pick<Projeto, 'contaId'>, lista: ListaContas | null): string {
  if (tarefa.contaId && (!lista || lista.contas.some((c) => c.id === tarefa.contaId))) return tarefa.contaId;
  return contaDoProjeto(projeto, lista);
}

export function nomeDaConta(id: string, lista: ListaContas | null): string {
  return lista?.contas.find((c) => c.id === id)?.nome ?? 'Conta removida';
}

/** Com espaço escolhido, só o que roda nessa conta; sem espaço (`null`), tudo. */
export function noEspaco(contaId: string, espaco: string | null): boolean {
  return espaco === null || contaId === espaco;
}

/** Espaço salvo que não existe mais volta a "Todas". */
export function espacoValido(espaco: string | null, lista: ListaContas | null): string | null {
  if (!espaco || !lista) return espaco;
  return lista.contas.some((c) => c.id === espaco) ? espaco : null;
}

/** Texto curto do estado da conta, para a lista e o seletor. */
export function descreverConta(c: Conta): string {
  if (c.estado === 'conectada') return [c.email, c.plano].filter(Boolean).join(' · ') || 'Conectada';
  if (c.estado === 'desconectada') return c.tipo === 'anthropic-api' ? 'Sem chave no cofre' : 'Sem login';
  return 'Não verificada';
}
