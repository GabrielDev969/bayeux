import type { AcaoBay } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import { paginaDoDestino } from '../src/bay/destinos';

const acao = (dados: Record<string, unknown>, extra: Partial<AcaoBay> = {}): AcaoBay =>
  ({ n: 0, tipo: 'abrir', dados, titulo: '', detalhes: [], aviso: null, erros: [], estado: 'feita', resultado: null, projetoId: 'p1', tarefaId: null, anterior: null, confirmadaPor: null, ...extra }) as AcaoBay;

describe('Bay: destinos da v0.14', () => {
  it('processo abre a seção Processo do projeto ou do workspace', () => {
    expect(paginaDoDestino(acao({ destino: 'processo' }), false)).toEqual({ tipo: 'projeto', secao: 'processo' });
    expect(paginaDoDestino(acao({ destino: 'processo' }), true)).toEqual({ tipo: 'workspace', secao: 'processo' });
  });
  it('issues_novas abre o quadro de Tarefas, onde fica o aviso', () => {
    expect(paginaDoDestino(acao({ destino: 'issues_novas' }), false)).toEqual({ tipo: 'tarefas' });
  });
  it('tarefa leva a aba do pedido ou do histórico', () => {
    const t = { tarefaId: 't1' };
    expect(paginaDoDestino(acao({ destino: 'tarefa', aba: 'pedido' }, t), false)).toEqual({ tipo: 'tarefa', tarefaId: 't1', aba: 'conversa' });
    expect(paginaDoDestino(acao({ destino: 'tarefa', aba: 'historico' }, t), false)).toEqual({ tipo: 'tarefa', tarefaId: 't1', aba: 'historico' });
    expect(paginaDoDestino(acao({ destino: 'tarefa' }, t), false)).toEqual({ tipo: 'tarefa', tarefaId: 't1' });
  });
  it('os destinos antigos continuam iguais', () => {
    expect(paginaDoDestino(acao({ destino: 'board' }), true)).toEqual({ tipo: 'workspace', secao: 'board' });
    expect(paginaDoDestino(acao({ destino: 'enviar_tarefa' }, { tarefaId: 't1' }), false)).toEqual({ tipo: 'tarefa', tarefaId: 't1', enviar: true });
    expect(paginaDoDestino(acao({ destino: 'limites' }, { projetoId: null }), false)).toEqual({ tipo: 'limites' });
  });
});
