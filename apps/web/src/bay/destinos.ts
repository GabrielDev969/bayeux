import type { AcaoBay, DestinoBay } from '@bayeux/core';
import type { Pagina } from '@/estado/navegacao';

/**
 * Página a abrir para a ação `abrir` do Bay, ou `null` quando falta o que a tela pede (projeto ou tarefa).
 * `ehWorkspace`: o projeto da ação é um workspace (as seções de projeto vivem na tela dele).
 */
export function paginaDoDestino(a: AcaoBay, ehWorkspace: boolean): Pagina | null {
  const destino = a.dados['destino'] as DestinoBay | undefined;
  if (!destino) return null;
  if (destino === 'tarefa' && a.projetoId && a.tarefaId) {
    const aba = a.dados['aba'];
    return {
      tipo: 'tarefa',
      tarefaId: a.tarefaId,
      ...(aba === 'pedido' ? { aba: 'conversa' as const } : aba === 'historico' ? { aba: 'historico' as const } : {}),
    };
  }
  if (destino === 'enviar_tarefa' && a.projetoId && a.tarefaId) return { tipo: 'tarefa', tarefaId: a.tarefaId, enviar: true };
  const tela = ehWorkspace ? 'workspace' : 'projeto';
  if (a.projetoId) {
    if (destino === 'projeto' || destino === 'workspace') return { tipo: tela };
    if (destino === 'board') return { tipo: tela, secao: 'board' };
    if (destino === 'processo') return { tipo: tela, secao: 'processo' };
    if (destino === 'importar_issues') return { tipo: 'tarefas', importar: true };
    if (destino === 'issues_novas') return { tipo: 'tarefas' };
    if (destino === 'importar_skills') return { tipo: 'importacao' };
    if (destino === 'tarefas' || destino === 'grafo' || destino === 'instrucoes') return { tipo: destino };
  }
  if (destino === 'projetos' || destino === 'biblioteca' || destino === 'limites' || destino === 'configuracoes') return { tipo: destino };
  return null;
}
