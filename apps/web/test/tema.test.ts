import { describe, expect, it } from 'vitest';
import { temaEfetivo, varianteDoIcone } from '@/estado/tema';

describe('tema e ícone do app', () => {
  it('"sistema" segue a preferência do sistema operacional', () => {
    expect(temaEfetivo('sistema', true)).toBe('escuro');
    expect(temaEfetivo('sistema', false)).toBe('claro');
    expect(temaEfetivo('claro', true)).toBe('claro');
  });

  it('ícone fixo ignora o tema; "tema" acompanha o tema efetivo', () => {
    expect(varianteDoIcone('escuro', 'claro')).toBe('escuro');
    expect(varianteDoIcone('claro', 'escuro')).toBe('claro');
    expect(varianteDoIcone('tema', 'claro')).toBe('claro');
    expect(varianteDoIcone('tema', 'escuro')).toBe('escuro');
  });
});
