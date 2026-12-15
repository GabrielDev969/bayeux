import type { FilhaDaTarefa, RaizDaTarefa } from '@bayeux/core';

/** Linha do cartão da raiz: "3 sub-issues · 1 pronta"; `null` sem filhas. */
export function linhaDasFilhas(filhas: FilhaDaTarefa[]): string | null {
  if (!filhas.length) return null;
  const prontas = filhas.filter((f) => f.status === 'pronto').length;
  return `${filhas.length} ${filhas.length === 1 ? 'sub-issue' : 'sub-issues'} · ${prontas} ${prontas === 1 ? 'pronta' : 'prontas'}`;
}

/** Linha do cartão da filha: "Raiz T-007" (a raiz está no Bayeux) ou "Raiz #80"; `null` sem raiz. */
export function linhaDaRaiz(raiz: RaizDaTarefa | null): string | null {
  if (!raiz) return null;
  return raiz.codigo ? `Raiz ${raiz.codigo}` : `Raiz #${raiz.numero}`;
}
