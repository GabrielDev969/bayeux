import { describe, expect, it } from 'vitest';
import { relacoesDaTarefa } from '../src/tarefas/tarefas.service';

const linha = (tarefaId: string, numeroTarefa: number, repo: string, numero: number, pai: string | null = null) => ({
  tarefaId,
  numeroTarefa,
  titulo: `t${numeroTarefa}`,
  status: 'na-fila',
  repo,
  numero,
  pai,
});

describe('raiz e filhas da tarefa', () => {
  it('raiz pela issue pai, filhas pelas sub-issues, sem diferenciar maiúsculas', () => {
    const rel = [linha('a', 1, 'Dono/R', 10), linha('b', 2, 'dono/r', 11, 'dono/r#10'), linha('c', 3, 'dono/r', 12, 'Dono/R#10')];
    expect(relacoesDaTarefa('b', rel).raiz).toEqual({ tarefaId: 'a', codigo: 'T-001', repo: 'dono/r', numero: 10 });
    expect(relacoesDaTarefa('a', rel).filhas.map((f) => f.codigo)).toEqual(['T-002', 'T-003']);
    expect(relacoesDaTarefa('a', rel).raiz).toBeNull();
  });

  it('pai que é issue da própria tarefa (raiz e filha juntas, de antes) não conta', () => {
    const rel = [linha('a', 1, 'd/r', 10), linha('a', 1, 'd/r', 11, 'd/r#10')];
    expect(relacoesDaTarefa('a', rel)).toEqual({ raiz: null, filhas: [] });
  });
});
