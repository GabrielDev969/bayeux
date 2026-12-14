import type { Encaixe } from '@bayeux/core';
import semver from 'semver';

/** Versão semver concreta a partir de um texto (`17` → `17.0.0`, `^17.2.0` → `17.2.0`); `null` se não der. */
export function versaoConcreta(texto: string | null | undefined): string | null {
  if (!texto) return null;
  const t = texto.trim();
  if (semver.valid(t)) return semver.valid(t);
  try {
    const minima = semver.validRange(t) ? semver.minVersion(t) : null;
    if (minima) return minima.version;
  } catch {
    // faixa estranha: tenta só os números
  }
  return semver.coerce(t)?.version ?? null;
}

/** Faixa padrão de um pacote pela versão dele: `17` → `>=17.0.0 <18.0.0`; `0.4` → `>=0.4.0 <0.5.0`. */
export function faixaPadrao(versao: string): string {
  const v = semver.coerce(versao);
  if (!v) return '*';
  if (v.major > 0) return `>=${v.version} <${v.major + 1}.0.0`;
  return `>=${v.version} <0.${v.minor + 1}.0`;
}

/** Faixa normalizada pelo semver, ou `null` se for inválida. */
export function faixaValida(faixa: string): string | null {
  try {
    return semver.validRange(faixa.trim());
  } catch {
    return null;
  }
}

/** A versão do pacote é um prefixo da versão do projeto (`17` casa com `17.4.0`; `17.2` com `17.2.9`). */
function mesmaVersao(versaoPacote: string, versaoProjeto: string): boolean {
  const a = versaoPacote.split('.');
  const b = versaoProjeto.split('.');
  return a.length <= b.length && a.every((p, i) => p === b[i]);
}

/** Como um pacote casa com a versão do projeto (ordem de busca: exata → compatível → nenhum). */
export function encaixe(pacote: { versao: string; faixa: string }, versaoProjeto: string): Encaixe {
  const v = versaoConcreta(versaoProjeto);
  if (!v) return 'nenhum';
  if (mesmaVersao(pacote.versao, v)) return 'exata';
  const faixa = faixaValida(pacote.faixa);
  return faixa && semver.satisfies(v, faixa, { includePrerelease: true }) ? 'compativel' : 'nenhum';
}

/** A versão do projeto está dentro da faixa do pacote. */
export function dentroDaFaixa(faixa: string, versaoProjeto: string): boolean {
  const v = versaoConcreta(versaoProjeto);
  const f = faixaValida(faixa);
  return !!v && !!f && semver.satisfies(v, f, { includePrerelease: true });
}

export interface Candidato {
  ref: string;
  versao: string;
  faixa: string;
  verificado: boolean;
  /** Registrado no `bayeux.json` do projeto. */
  referenciado: boolean;
}

export interface Escolha {
  candidato: Candidato | null;
  encaixe: Encaixe;
  aviso?: string;
}

/** Mais recente primeiro (pela versão do pacote, comparada como semver). */
function maisNovo(a: Candidato, b: Candidato): number {
  const va = semver.coerce(a.versao);
  const vb = semver.coerce(b.versao);
  if (va && vb && !semver.eq(va, vb)) return semver.rcompare(va, vb);
  return b.versao.localeCompare(a.versao);
}

function melhor(lista: Candidato[]): Candidato {
  return [...lista].sort((a, b) => Number(b.referenciado) - Number(a.referenciado) || Number(b.verificado) - Number(a.verificado) || maisNovo(a, b))[0]!;
}

/**
 * Escolhe o pacote para uma versão (especificação, "Ordem de busca"): versão exata; senão versão
 * compatível (mesma faixa semver), com aviso; senão nenhum. Sem versão conhecida, vale o pacote
 * registrado no projeto ou o mais novo, com aviso.
 */
export function escolherPacote(candidatos: Candidato[], versaoProjeto: string | null): Escolha {
  if (candidatos.length === 0) return { candidato: null, encaixe: 'nenhum' };
  if (!versaoConcreta(versaoProjeto)) {
    const referenciados = candidatos.filter((c) => c.referenciado);
    if (referenciados.length) return { candidato: melhor(referenciados), encaixe: 'exata' };
    const c = melhor(candidatos);
    return { candidato: c, encaixe: 'compativel', aviso: `Versão da biblioteca no projeto desconhecida; usando ${c.ref}. Confira se é a versão certa.` };
  }
  const v = versaoProjeto!;
  const exatas = candidatos.filter((c) => encaixe(c, v) === 'exata');
  if (exatas.length) return { candidato: melhor(exatas), encaixe: 'exata' };
  const compativeis = candidatos.filter((c) => encaixe(c, v) === 'compativel');
  if (compativeis.length) {
    const c = melhor(compativeis);
    return {
      candidato: c,
      encaixe: 'compativel',
      aviso: `O projeto usa ${versaoConcreta(v)}; ${c.ref} é de outra versão da mesma faixa (${c.faixa}). Confira mudancas.md antes de confiar em detalhes.`,
    };
  }
  return {
    candidato: null,
    encaixe: 'nenhum',
    aviso: `Nenhum pacote instalado cobre a versão ${versaoConcreta(v)} (instalados: ${candidatos.map((c) => `${c.ref} ${c.faixa}`).join('; ')}).`,
  };
}
