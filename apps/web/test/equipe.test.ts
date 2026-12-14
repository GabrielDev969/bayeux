import type { ResumoOrquestracao } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import { custoDaEquipe, juntarResumo, linhaDaEquipe, podeContinuar } from '@/tarefas/equipe';

const T = '00000000-0000-4000-8000-000000000002';
const base: ResumoOrquestracao = {
  tarefaId: T,
  estado: 'rodando',
  etapa: 'revisao',
  nomeEtapa: 'Revisão',
  agente: 'revisor',
  rodada: 2,
  retornos: 1,
  bloqueadaPor: null,
  posicaoFila: null,
  retomarEm: null,
  degrau: 0,
};

describe('linha da equipe no cartão', () => {
  it('etapa, agente e rodada', () => {
    expect(linhaDaEquipe(base)).toBe('Revisão · revisor · rodada 2');
    expect(linhaDaEquipe({ ...base, rodada: 1, estado: 'aguardando' })).toBe('Revisão · revisor · esperando você');
  });

  it('fila, bloqueio e conclusão', () => {
    expect(linhaDaEquipe({ ...base, estado: 'fila', posicaoFila: 2 })).toBe('Na fila do orquestrador · posição 2');
    expect(
      linhaDaEquipe({ ...base, estado: 'bloqueada', bloqueadaPor: { tarefaId: T, codigo: 'T-003', area: 'modulo:checkout' } }),
    ).toBe('Bloqueada: T-003 está em checkout');
    expect(linhaDaEquipe({ ...base, estado: 'concluida' })).toBe('Equipe entregou para revisão');
  });

  it('continuar só com a equipe parada; custo com orçamento', () => {
    expect(podeContinuar('rodando')).toBe(false);
    expect(podeContinuar('aguardando')).toBe(true);
    const equipe = { nome: 'padrao', linguagens: [], etapas: [], maxParalelo: 3, orcamentoPorTarefaUsd: 2, maxRetornos: 3 };
    expect(custoDaEquipe({ custoUsd: 0.4, equipe })).toBe('US$ 0,40 de US$ 2,00');
    expect(custoDaEquipe({ custoUsd: 0.4, equipe: { ...equipe, orcamentoPorTarefaUsd: null } })).toBe('US$ 0,40');
  });

  it('junta o resumo novo pelo id da tarefa', () => {
    expect(juntarResumo([base], { ...base, rodada: 3 })).toEqual([{ ...base, rodada: 3 }]);
    expect(juntarResumo([], base)).toEqual([base]);
  });
});
