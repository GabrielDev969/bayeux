import { STATUS_TAREFA, type StatusTarefa, type Tarefa } from '@bayeux/core';

/** Colunas do quadro, cada uma com as tarefas em ordem de número. */
export function agruparPorStatus(tarefas: Tarefa[]): Record<StatusTarefa, Tarefa[]> {
  const grupos = Object.fromEntries(STATUS_TAREFA.map((s) => [s, [] as Tarefa[]])) as Record<StatusTarefa, Tarefa[]>;
  for (const t of [...tarefas].sort((a, b) => a.numero - b.numero)) grupos[t.status].push(t);
  return grupos;
}

/** Atualização otimista; devolve a mesma lista se nada mudou. */
export function moverTarefa(tarefas: Tarefa[], id: string, status: StatusTarefa): Tarefa[] {
  const alvo = tarefas.find((t) => t.id === id);
  if (!alvo || alvo.status === status) return tarefas;
  return tarefas.map((t) => (t.id === id ? { ...t, status } : t));
}

/** Insere ou substitui a tarefa vinda do daemon (eventos ou resposta). */
export function juntarTarefa(tarefas: Tarefa[], tarefa: Tarefa): Tarefa[] {
  return tarefas.some((t) => t.id === tarefa.id) ? tarefas.map((t) => (t.id === tarefa.id ? tarefa : t)) : [...tarefas, tarefa];
}
