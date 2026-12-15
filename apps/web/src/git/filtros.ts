import { projectDoLink, type FiltroIssues, type PreviaIssue } from '@bayeux/core';

/** Escolhas da tela: textos das listas (ou dos campos), vazio é "sem filtro". */
export interface EscolhasFiltro {
  project?: string;
  status?: string;
  responsavel?: string;
  label?: string;
  milestone?: string;
  prioridade?: string;
  itemType?: string;
  tamanho?: string;
  visao?: number;
  consulta?: string;
}

/** Filtro da prévia a partir das escolhas, sem chaves vazias. */
export function filtroDasListas(escolhas: EscolhasFiltro): FiltroIssues {
  const saida: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(escolhas)) {
    if (typeof v === 'number') saida[k] = v;
    else if (typeof v === 'string' && v.trim() !== '') saida[k] = v.trim();
  }
  return saida as FiltroIssues;
}

/**
 * Escolhas depois de ler o board: o Project vai normalizado (`dono/número`, sem `/views/N` nem `filterQuery`,
 * para o daemon não reaplicar a visão por baixo) e o filtro do link preenche as listas; o que não vira lista
 * fica em `consulta`, editável. `status` etc. do usuário não são trocados pelo link a cada leitura: o link vale
 * quando é lido.
 */
export function escolhasDoLink(
  projeto: string | undefined,
  doLink: FiltroIssues | null,
): EscolhasFiltro {
  const base: EscolhasFiltro = doLink ? { ...(doLink as EscolhasFiltro) } : {};
  delete base.visao;
  if (projeto && projeto.trim()) base.project = projectDoLink(projeto.trim());
  return base;
}

/** Uma issue de cada repositório e nenhuma já numa tarefa: o que o daemon aceita em `juntar`. */
export function podeJuntar(issues: PreviaIssue[]): boolean {
  return (
    issues.length >= 2 &&
    issues.every((i) => !i.tarefaLigada) &&
    new Set(issues.map((i) => i.repo.toLowerCase())).size === issues.length
  );
}

/** Issues filhas do mesmo pai, uma por repositório e sem tarefa: candidatas a virar uma tarefa só. */
export function gruposSugeridos(previa: PreviaIssue[]): PreviaIssue[][] {
  const porPai = new Map<string, PreviaIssue[]>();
  for (const i of previa) {
    if (!i.pai || i.tarefaLigada) continue;
    const k = `${i.pai.repo}#${i.pai.numero}`;
    porPai.set(k, [...(porPai.get(k) ?? []), i]);
  }
  return [...porPai.values()].filter(podeJuntar);
}

/** Grupos no formato do `juntar` do daemon. */
export function gruposParaEnvio(grupos: PreviaIssue[][]): { repo: string; numero: number }[][] {
  return grupos.map((g) => g.map((i) => ({ repo: i.repo, numero: i.numero })));
}
