import { describe, expect, it } from 'vitest';
import {
  COLUNAS_PADRAO,
  COR_DO_PAPEL,
  EditarCamposTarefa,
  PAPEIS_COLUNA,
  PAPEL_DO_STATUS,
  STATUS_DO_PAPEL,
  STATUS_TAREFA,
  Tarefa,
} from '../src/index.js';

const tarefaDaV012 = {
  id: '11111111-1111-4111-8111-111111111111',
  projetoId: '22222222-2222-4222-8222-222222222222',
  numero: 1,
  codigo: 'T-001',
  titulo: 'x',
  tipo: 'bug',
  status: 'na-fila',
  complexidade: 'simples',
  complexidadeSugerida: 'simples',
  locais: [],
  detalhes: { tipo: 'outro', objetivo: 'y' },
  prompt: 'p',
  pasta: '.bayeux/tarefas/T-001-x',
  criadaEm: '2026-01-01T00:00:00.000Z',
  atualizadaEm: '2026-01-01T00:00:00.000Z',
};

describe('papéis de coluna', () => {
  it('todo status tem papel e todo papel tem cor', () => {
    for (const s of STATUS_TAREFA) expect(PAPEIS_COLUNA).toContain(PAPEL_DO_STATUS[s]);
    expect(PAPEL_DO_STATUS.revisando).toBe('trabalhando');
    expect(PAPEL_DO_STATUS['para-revisar']).toBe('revisao');
    expect(STATUS_DO_PAPEL.trabalhando).toBeNull();
    expect(STATUS_DO_PAPEL.esperando).toBe('na-fila');
    for (const p of PAPEIS_COLUNA) expect(STATUS_TAREFA).toContain(COR_DO_PAPEL[p]);
  });
  it('colunas padrão cobrem os sete papéis, na ordem', () => {
    expect(COLUNAS_PADRAO.map((c) => c.papel)).toEqual([
      'esperando',
      'trabalhando',
      'aguardando',
      'revisao',
      'pronto',
      'bloqueado',
      'falhou',
    ]);
  });
  it('Tarefa antiga (sem campos) ainda valida', () => {
    const t = Tarefa.parse(tarefaDaV012);
    expect(t.campos).toEqual({
      labels: [],
      inicio: null,
      entrega: null,
      prioridade: null,
      tamanho: null,
      pontos: null,
      tipoNoBoard: null,
    });
    expect(t.colunas).toEqual([]);
    expect(t.avisoBoard).toBeNull();
  });
  it('EditarCamposTarefa não aplica padrões', () => {
    expect(EditarCamposTarefa.parse({ pontos: 3 })).toEqual({ pontos: 3 });
  });
  it('EditarCamposTarefa recusa campo desconhecido', () => {
    expect(() => EditarCamposTarefa.parse({ cor: 'x' })).toThrow();
  });
});
