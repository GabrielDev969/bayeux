import type { FilhaDaTarefa, RaizDaTarefa } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import { linhaDaRaiz, linhaDasFilhas } from '@/tarefas/subissues';

const filha = (codigo: string, status: FilhaDaTarefa['status']): FilhaDaTarefa => ({
  tarefaId: codigo,
  codigo,
  titulo: codigo,
  status,
});

describe('sub-issues no cartão', () => {
  it('raiz: quantas sub-issues e quantas prontas', () => {
    expect(linhaDasFilhas([])).toBeNull();
    expect(linhaDasFilhas([filha('T-2', 'pronto'), filha('T-3', 'na-fila'), filha('T-4', 'trabalhando')])).toBe(
      '3 sub-issues · 1 pronta',
    );
    expect(linhaDasFilhas([filha('T-2', 'na-fila')])).toBe('1 sub-issue · 0 prontas');
    expect(linhaDasFilhas([filha('T-2', 'pronto'), filha('T-3', 'pronto')])).toBe('2 sub-issues · 2 prontas');
  });

  it('filha: a raiz pelo código no Bayeux ou pelo número da issue', () => {
    const fora: RaizDaTarefa = { tarefaId: null, codigo: null, repo: 'd/r', numero: 80 };
    expect(linhaDaRaiz(null)).toBeNull();
    expect(linhaDaRaiz(fora)).toBe('Raiz #80');
    expect(linhaDaRaiz({ ...fora, tarefaId: 'x', codigo: 'T-007' })).toBe('Raiz T-007');
  });
});
