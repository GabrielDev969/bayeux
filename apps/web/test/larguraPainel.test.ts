import { describe, expect, it } from 'vitest';
import { LARGURA_MINIMA, limitarLargura, RESERVA_CENTRAL } from '@/layout/larguraPainel';

describe('largura do painel do agente', () => {
  it('fica entre a mínima e o que sobra da janela depois da área central', () => {
    expect(limitarLargura(100, 1440)).toBe(LARGURA_MINIMA);
    expect(limitarLargura(600, 1440)).toBe(600);
    expect(limitarLargura(5000, 1440)).toBe(1440 - RESERVA_CENTRAL);
  });

  it('janela estreita: nunca abaixo da mínima', () => {
    expect(limitarLargura(500, 700)).toBe(LARGURA_MINIMA);
  });
});
