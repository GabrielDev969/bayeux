import type { FiltroIssues, PreviaIssue } from '@bayeux/core';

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

/** Issues filhas do mesmo pai em 2+ repositórios: candidatas a virar uma tarefa só. */
export function gruposSugeridos(previa: PreviaIssue[]): PreviaIssue[][] {
  const porPai = new Map<string, PreviaIssue[]>();
  for (const i of previa) {
    if (!i.pai) continue;
    const k = `${i.pai.repo}#${i.pai.numero}`;
    porPai.set(k, [...(porPai.get(k) ?? []), i]);
  }
  return [...porPai.values()].filter((g) => new Set(g.map((i) => i.repo.toLowerCase())).size >= 2);
}

/** Grupos no formato do `juntar` do daemon. */
export function gruposParaEnvio(grupos: PreviaIssue[][]): { repo: string; numero: number }[][] {
  return grupos.map((g) => g.map((i) => ({ repo: i.repo, numero: i.numero })));
}
