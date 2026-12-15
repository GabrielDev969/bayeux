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

const CHAVES_FILTRO = [
  'project',
  'status',
  'responsavel',
  'label',
  'milestone',
  'prioridade',
  'itemType',
  'tamanho',
  'consulta',
] as const;

/** Chave das últimas escolhas do Importar deste projeto no `localStorage`. */
export const chaveFiltroImportar = (projetoId: string) => `bayeux.importar.${projetoId}`;

/** Escolhas guardadas, só as chaves conhecidas com texto (o que vier quebrado é ignorado). */
export function lerFiltroGuardado(texto: string | null): EscolhasFiltro {
  if (!texto) return {};
  try {
    const dado: unknown = JSON.parse(texto);
    if (!dado || typeof dado !== 'object') return {};
    const saida: EscolhasFiltro = {};
    for (const k of CHAVES_FILTRO) {
      const v = (dado as Record<string, unknown>)[k];
      if (typeof v === 'string' && v.trim() && v.length <= 500) saida[k] = v;
    }
    return saida;
  } catch {
    return {};
  }
}

/** O que guardar: as escolhas sem a visão (ela já virou listas e consulta) e sem vazios. */
export function filtroParaGuardar(escolhas: EscolhasFiltro): string {
  const { visao: _visao, ...resto } = escolhas;
  return JSON.stringify(filtroDasListas(resto));
}

/**
 * Escolhas depois de uma leitura do board. Ao abrir (`automatica`), as escolhas que o usuário já tinha
 * ficam; o link só preenche quando não havia nada. Ao clicar "Ler o board", o link lido vale.
 */
export function escolhasAposLeitura(
  atuais: EscolhasFiltro,
  projeto: string | undefined,
  doLink: FiltroIssues | null,
  automatica: boolean,
): EscolhasFiltro {
  const temEscolha = CHAVES_FILTRO.some((k) => k !== 'project' && atuais[k]);
  if (automatica && temEscolha) return projeto && !atuais.project ? { ...atuais, project: projectDoLink(projeto.trim()) } : atuais;
  return escolhasDoLink(projeto, doLink);
}
