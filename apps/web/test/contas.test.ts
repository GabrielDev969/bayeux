import { ID_CONTA_PADRAO, type ListaContas } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import { contaDaTarefa, contaDoProjeto, espacoValido, nomeDaConta, noEspaco } from '@/estado/contas';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const conta = (id: string, nome: string) => ({
  id,
  nome,
  tipo: 'claude-assinatura' as const,
  estado: 'conectada' as const,
  email: null,
  plano: null,
  organizacao: null,
  finalChave: null,
  verificadaEm: null,
  criadaEm: '2026-12-13T10:00:00.000Z',
});
const lista: ListaContas = { contas: [conta(ID_CONTA_PADRAO, 'Máquina'), conta(A, 'Trabalho'), conta(B, 'Pessoal')], padrao: A };

describe('contas na tela', () => {
  it('projeto sem conta usa a padrão; conta removida também', () => {
    expect(contaDoProjeto({ contaId: null }, lista)).toBe(A);
    expect(contaDoProjeto({ contaId: B }, lista)).toBe(B);
    expect(contaDoProjeto({ contaId: '33333333-3333-4333-8333-333333333333' }, lista)).toBe(A);
  });

  it('tarefa: a dela, senão a do projeto', () => {
    expect(contaDaTarefa({ contaId: B }, { contaId: null }, lista)).toBe(B);
    expect(contaDaTarefa({ contaId: null }, { contaId: ID_CONTA_PADRAO }, lista)).toBe(ID_CONTA_PADRAO);
  });

  it('espaço filtra; espaço de conta removida volta a todas', () => {
    expect(noEspaco(A, null)).toBe(true);
    expect(noEspaco(A, B)).toBe(false);
    expect(espacoValido(B, lista)).toBe(B);
    expect(espacoValido('33333333-3333-4333-8333-333333333333', lista)).toBeNull();
    expect(nomeDaConta('33333333-3333-4333-8333-333333333333', lista)).toBe('Conta removida');
  });
});
