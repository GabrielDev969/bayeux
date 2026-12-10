import { razaoContraste } from '@bayeux/core';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../src/estilos/tokens.css', import.meta.url), 'utf8');

/** Lê as variáveis hexadecimais do bloco do tema (`claro` inclui `:root`). */
function tokensDoTema(tema: 'claro' | 'escuro'): Record<string, string> {
  const bloco = css.match(new RegExp(`:root\\[data-tema='${tema}'\\]\\s*\\{([^}]*)\\}`));
  if (!bloco?.[1]) throw new Error(`bloco do tema ${tema} não encontrado`);
  const tokens: Record<string, string> = {};
  for (const [, nome, valor] of bloco[1].matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    tokens[nome!] = valor!;
  }
  return tokens;
}

const MINIMO = 4.5;

const paresComuns: Array<[string, string]> = [
  ['texto', 'fundo'],
  ['texto', 'superficie'],
  ['texto', 'superficie-2'],
  ['texto-2', 'fundo'],
  ['texto-2', 'superficie'],
  ['texto-2', 'superficie-2'],
  ['texto', 'azul-claro'],
  ['texto-2', 'azul-claro'],
  ['primaria', 'fundo'],
  ['primaria', 'superficie'],
  ['texto-primaria', 'primaria'],
];

const paresPorTema: Record<'claro' | 'escuro', Array<[string, string]>> = {
  claro: [...paresComuns, ['marinho', 'azul-claro']],
  escuro: [...paresComuns, ['primaria', 'azul-claro']],
};

for (const tema of ['claro', 'escuro'] as const) {
  describe(`contraste do tema ${tema}`, () => {
    const tokens = tokensDoTema(tema);
    it.each(paresPorTema[tema])('%s sobre %s tem pelo menos 4,5:1', (frente, fundo) => {
      expect(tokens[frente], `--${frente}`).toBeDefined();
      expect(tokens[fundo], `--${fundo}`).toBeDefined();
      expect(razaoContraste(tokens[frente]!, tokens[fundo]!)).toBeGreaterThanOrEqual(MINIMO);
    });
  });
}

/** Cores dos tipos de nó: elementos gráficos, mínimo de 3:1 (WCAG 1.4.11) sobre os fundos do grafo. */
const TIPOS_DE_NO = ['tela', 'feature', 'modulo', 'entidade', 'rota-api', 'servico-externo', 'job', 'configuracao'];

for (const tema of ['claro', 'escuro'] as const) {
  describe(`cores dos nós no tema ${tema}`, () => {
    const tokens = tokensDoTema(tema);
    it.each(TIPOS_DE_NO.flatMap((t) => [[t, 'superficie'], [t, 'fundo']]))('--no-%s sobre %s tem pelo menos 3:1', (tipo, fundo) => {
      const cor = tokens[`no-${tipo}`];
      expect(cor, `--no-${tipo}`).toBeDefined();
      expect(razaoContraste(cor!, tokens[fundo!]!)).toBeGreaterThanOrEqual(3);
    });

    it('cada tipo tem uma cor diferente', () => {
      expect(new Set(TIPOS_DE_NO.map((t) => tokens[`no-${t}`])).size).toBe(TIPOS_DE_NO.length);
    });
  });
}

describe('tokens da especificação', () => {
  it('usa os valores da paleta', () => {
    expect(tokensDoTema('claro')).toMatchObject({ fundo: '#f7f9fc', texto: '#0b1b33', primaria: '#1d5fd9' });
    expect(tokensDoTema('escuro')).toMatchObject({ fundo: '#0a0e14', texto: '#e6edf7', primaria: '#4c8dff', 'texto-primaria': '#0a0e14' });
  });
});
