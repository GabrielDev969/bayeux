import { describe, expect, it } from 'vitest';
import { textoDaProva } from '../src/chat/provas';

describe('provas do cartão de entrega', () => {
  it('decodifica a saída de testes em UTF-8', () => {
    const base64 = Buffer.from('✓ 12 testes passaram\n', 'utf8').toString('base64');
    expect(textoDaProva(base64)).toBe('✓ 12 testes passaram\n');
  });
});
