import { ROTULO_STATUS_TAREFA, type Tarefa } from '@bayeux/core';
import type { DestinoAba } from './abas';

/** Título da aba da tarefa: `T-012 · Trabalhando`. */
export function tituloDaTarefa(tarefa: Pick<Tarefa, 'codigo' | 'status'>): string {
  return `${tarefa.codigo} · ${ROTULO_STATUS_TAREFA[tarefa.status]}`;
}

export function destinoDaTarefa(tarefa: Pick<Tarefa, 'projetoId' | 'id'>): DestinoAba {
  return { tipo: 'tarefa', projetoId: tarefa.projetoId, tarefaId: tarefa.id };
}
