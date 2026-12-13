import type { IconeApp, Tema } from '@bayeux/core';

export const CHAVE_TEMA = 'bayeux.tema';

/** Resolve `sistema` pela preferência do sistema operacional. */
export function temaEfetivo(tema: Tema, prefereEscuro: boolean): 'claro' | 'escuro' {
  if (tema === 'sistema') return prefereEscuro ? 'escuro' : 'claro';
  return tema;
}

export function aplicarTema(tema: Tema): void {
  const escuro = window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.tema = temaEfetivo(tema, escuro);
  try {
    localStorage.setItem(CHAVE_TEMA, tema);
  } catch {
    // armazenamento indisponível: o tema só não fica em cache
  }
}

/** Versão do ícone do app: a escolhida ou, em "tema", a do tema efetivo. */
export function varianteDoIcone(icone: IconeApp, efetivo: 'claro' | 'escuro'): 'claro' | 'escuro' {
  return icone === 'tema' ? efetivo : icone;
}
