import { TIPOS_NO, type TipoNo } from '@bayeux/core';

/**
 * Cor da borda de cada repositório na visão "Todos" do workspace, na ordem dos repositórios (repete depois do último).
 * Fica de fora o cromado (selecionado) e o âmbar de `--status-revisando` (desatualizado).
 */
export const GRUPOS_DE_COR = ['--primaria', '--status-pronto', '--status-estudando', '--status-falhou', '--texto-2'] as const;

export interface CoresGrafo {
  tipos: Record<TipoNo, string>;
  aresta: string;
  texto: string;
  texto2: string;
  fundo: string;
  selecionado: string;
  desatualizado: string;
  /** `GRUPOS_DE_COR` resolvidas. */
  grupos: string[];
}

/** Lê os tokens CSS do tema ativo (o Sigma desenha em WebGL e precisa das cores resolvidas). */
export function lerCores(elemento: Element = document.documentElement): CoresGrafo {
  const estilo = getComputedStyle(elemento);
  const v = (nome: string) => estilo.getPropertyValue(nome).trim();
  return {
    tipos: Object.fromEntries(TIPOS_NO.map((t) => [t, v(`--no-${t}`)])) as Record<TipoNo, string>,
    aresta: v('--aresta'),
    texto: v('--texto'),
    texto2: v('--texto-2'),
    fundo: v('--superficie'),
    selecionado: v('--cromado-2'),
    desatualizado: v('--status-revisando'),
    grupos: GRUPOS_DE_COR.map(v),
  };
}
