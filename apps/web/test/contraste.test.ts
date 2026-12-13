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
  ...['uso-ok', 'uso-atencao', 'uso-critico'].flatMap((u) => [
    [u, 'fundo'],
    [u, 'superficie'],
    [u, 'superficie-2'],
  ] as Array<[string, string]>),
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

/** Cores de status (iguais nos dois temas): ficam no `:root` sem tema. */
function tokensDeStatus(): Record<string, string> {
  const bloco = css.match(/:root\s*\{([^}]*--status-[^}]*)\}/);
  if (!bloco?.[1]) throw new Error('bloco de status não encontrado');
  const tokens: Record<string, string> = {};
  for (const [, nome, valor] of bloco[1].matchAll(/--status-([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) tokens[nome!] = valor!;
  return tokens;
}

/** Mistura `cor` a `opacidade` sobre `fundo` (etiqueta com fundo a 15%). */
function misturar(cor: string, fundo: string, opacidade: number): string {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [a, b] = [rgb(cor), rgb(fundo)];
  return `#${a.map((v, i) => Math.round(v * opacidade + b[i]! * (1 - opacidade)).toString(16).padStart(2, '0')).join('')}`;
}

const STATUS = ['na-fila', 'estudando', 'trabalhando', 'revisando', 'testando', 'para-revisar', 'pronto', 'aguardando', 'bloqueado', 'falhou'];

describe('cores de status', () => {
  const status = tokensDeStatus();

  it('dez status, cada um com uma cor', () => {
    expect(Object.keys(status).sort()).toEqual([...STATUS].sort());
    expect(new Set(Object.values(status)).size).toBe(STATUS.length);
  });

  it('valores da especificação (Na fila e Bloqueado: decisão da v0.4)', () => {
    expect(status).toMatchObject({ estudando: '#8b5cf6', pronto: '#22c55e', falhou: '#ef4444', 'na-fila': '#94a3b8', bloqueado: '#64748b' });
  });

  for (const tema of ['claro', 'escuro'] as const) {
    const t = tokensDoTema(tema);
    it.each(STATUS.flatMap((s) => [[s, 'superficie'], [s, 'superficie-2']]))(
      `tema ${tema}: texto sobre a etiqueta %s (15%% sobre %s) tem pelo menos 4,5:1`,
      (s, fundo) => {
        expect(razaoContraste(t.texto!, misturar(status[s!]!, t[fundo!]!, 0.15))).toBeGreaterThanOrEqual(MINIMO);
      },
    );
  }

  for (const tema of ['claro', 'escuro'] as const) {
    const t = tokensDoTema(tema);
    it.each(['texto', 'texto-2'])(`tema ${tema}: %s no cartão de pergunta (aguardando a 10%% sobre superficie-2) tem pelo menos 4,5:1`, (cor) => {
      expect(razaoContraste(t[cor]!, misturar(status.aguardando!, t['superficie-2']!, 0.1))).toBeGreaterThanOrEqual(MINIMO);
    });
  }
});
