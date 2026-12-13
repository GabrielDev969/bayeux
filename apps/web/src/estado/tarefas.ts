import { ROTULO_STATUS_TAREFA, type Tarefa } from '@bayeux/core';

/** Título da tarefa (e da aba do agente que trabalha nela): `T-012 · Trabalhando`. */
export function tituloDaTarefa(tarefa: Pick<Tarefa, 'codigo' | 'status'>): string {
  return `${tarefa.codigo} · ${ROTULO_STATUS_TAREFA[tarefa.status]}`;
}
