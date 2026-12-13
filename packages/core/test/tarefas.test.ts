import { describe, expect, it } from 'vitest';
import { CriarTarefa, Evento, FormularioTarefa, STATUS_TAREFA, codigoDaTarefa } from '../src/index.js';

describe('formulário de tarefa', () => {
  it('aceita um bug com os campos obrigatórios e preenche os opcionais', () => {
    const f = FormularioTarefa.parse({
      titulo: ' Total do carrinho errado ',
      detalhes: { tipo: 'bug', atual: 'Soma errada', esperado: 'Soma certa' },
    });
    expect(f.titulo).toBe('Total do carrinho errado');
    expect(f.locais).toEqual([]);
    expect(f.detalhes).toEqual({ tipo: 'bug', atual: 'Soma errada', esperado: 'Soma certa', passos: '', logs: '', criterios: [] });
  });

  it('exige o campo principal de cada tipo', () => {
    expect(FormularioTarefa.safeParse({ titulo: 'x', detalhes: { tipo: 'bug', atual: 'a' } }).success).toBe(false);
    expect(FormularioTarefa.safeParse({ titulo: 'x', detalhes: { tipo: 'feature' } }).success).toBe(false);
    expect(FormularioTarefa.safeParse({ titulo: 'x', detalhes: { tipo: 'refatoracao', desejado: 'y' } }).success).toBe(true);
    expect(FormularioTarefa.safeParse({ titulo: 'x', detalhes: { tipo: 'outro', objetivo: 'y' } }).success).toBe(true);
    expect(FormularioTarefa.safeParse({ titulo: '  ', detalhes: { tipo: 'outro', objetivo: 'y' } }).success).toBe(false);
  });

  it('criar exige prompt', () => {
    const base = { titulo: 'x', detalhes: { tipo: 'outro', objetivo: 'y' } };
    expect(CriarTarefa.safeParse(base).success).toBe(false);
    expect(CriarTarefa.safeParse({ ...base, prompt: '# Tarefa' }).success).toBe(true);
  });
});

describe('tarefa', () => {
  it('código com três dígitos no mínimo', () => {
    expect(codigoDaTarefa(1)).toBe('T-001');
    expect(codigoDaTarefa(12)).toBe('T-012');
    expect(codigoDaTarefa(1000)).toBe('T-1000');
  });

  it('tem os dez status da especificação', () => {
    expect(STATUS_TAREFA).toHaveLength(10);
  });

  it('evento de status', () => {
    const id = '7f0c1a8e-4a51-4b7b-9f63-0a1c2d3e4f50';
    expect(
      Evento.safeParse({ tipo: 'tarefa.status', projetoId: id, tarefaId: id, de: 'na-fila', para: 'pronto' }).success,
    ).toBe(true);
    expect(Evento.safeParse({ tipo: 'tarefa.status', projetoId: id, tarefaId: id, de: 'x', para: 'pronto' }).success).toBe(
      false,
    );
  });
});
