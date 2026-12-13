import { describe, expect, it } from 'vitest';
import { CriarConta, ID_CONTA_PADRAO, resolverConta } from '../src/schemas/contas.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

describe('resolverConta', () => {
  const todas = (id: string) => [A, B, C, ID_CONTA_PADRAO].includes(id);

  it('tarefa, depois projeto, depois a padrão geral', () => {
    expect(resolverConta(A, B, C, todas)).toBe(A);
    expect(resolverConta(null, B, C, todas)).toBe(B);
    expect(resolverConta(undefined, null, C, todas)).toBe(C);
  });

  it('conta que saiu passa para o nível de cima', () => {
    const semA = (id: string) => id !== A;
    expect(resolverConta(A, B, C, semA)).toBe(B);
    expect(resolverConta(A, A, A, semA)).toBe(ID_CONTA_PADRAO);
  });
});

describe('CriarConta', () => {
  it('conta de API exige a chave; assinatura não leva chave', () => {
    expect(CriarConta.safeParse({ tipo: 'anthropic-api', nome: 'API' }).success).toBe(false);
    expect(CriarConta.parse({ tipo: 'claude-assinatura', nome: ' Pessoal ' })).toEqual({ tipo: 'claude-assinatura', nome: 'Pessoal' });
    expect(CriarConta.safeParse({ tipo: 'claude-padrao', nome: 'x' }).success).toBe(false);
  });
});
