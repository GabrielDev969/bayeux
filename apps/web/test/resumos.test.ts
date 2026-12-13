import { describe, expect, it } from 'vitest';
import { formatarDolar } from '@/grafo/custo';

describe('custo dos resumos', () => {
  it('mostra dólares no formato brasileiro e trata valores pequenos', () => {
    expect(formatarDolar(0)).toBe('US$ 0,00');
    expect(formatarDolar(0.004)).toBe('menos de US$ 0,01');
    expect(formatarDolar(1.5)).toBe('US$ 1,50');
  });
});
