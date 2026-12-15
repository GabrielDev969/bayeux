import type { Aresta, EstadoIndexacao, Grafo, NoResumo } from '@bayeux/core';

/** Escolha do seletor que junta os grafos de todos os repositórios. */
export const TODOS = 'todos';

/** Separador entre o repositório e o id do nó (ids de repositório nunca têm `:`). */
const SEPARADOR = '::';

/** Chave da escolha do seletor do grafo deste workspace no `localStorage`. */
export const chaveEscolhaGrafo = (workspaceId: string) => `bayeux.grafo.${workspaceId}`;

/** Id do nó em "Todos": prefixado com o repositório para não colidir com o mesmo id em outro. */
export const idNoWorkspace = (repoId: string, noId: string) => `${repoId}${SEPARADOR}${noId}`;

/** Repositório e id original de um id de "Todos"; sem prefixo, `repoId` é `null` (projeto comum ou um repositório só). */
export function idOriginal(id: string): { repoId: string | null; noId: string } {
  const i = id.indexOf(SEPARADOR);
  if (i <= 0) return { repoId: null, noId: id };
  return { repoId: id.slice(0, i), noId: id.slice(i + SEPARADOR.length) };
}

export type NoDoWorkspace = NoResumo & { repoId: string };

/**
 * União dos grafos dos repositórios, na ordem dada, com ids prefixados e o repositório de cada nó.
 * Sem arestas entre repositórios (as ligações entre eles chegam na v0.16). Repositório sem grafo é pulado.
 */
export function juntarGrafos(repos: { repoId: string; grafo: Grafo | null }[]): { nos: NoDoWorkspace[]; arestas: Aresta[] } {
  const nos: NoDoWorkspace[] = [];
  const arestas: Aresta[] = [];
  for (const { repoId, grafo } of repos) {
    if (!grafo) continue;
    for (const n of grafo.nos) nos.push({ ...n, id: idNoWorkspace(repoId, n.id), repoId });
    for (const a of grafo.arestas) arestas.push({ ...a, origem: idNoWorkspace(repoId, a.origem), destino: idNoWorkspace(repoId, a.destino) });
  }
  return { nos, arestas };
}

/** Escolha guardada: um repositório que ainda está no workspace, ou "Todos". */
export function lerEscolhaGrafo(texto: string | null, repoIds: string[]): string {
  return texto && repoIds.includes(texto) ? texto : TODOS;
}

interface SituacaoRepo {
  disponivel: boolean;
  /** `null` enquanto o estado não chegou. */
  estado: EstadoIndexacao | null;
}

/** Indicação ao lado do nome do repositório no seletor. */
export function indicacaoDoRepo({ disponivel, estado }: SituacaoRepo): 'sem pasta' | 'nunca indexado' | 'indexando' | null {
  if (!disponivel) return 'sem pasta';
  if (estado?.status === 'nunca') return 'nunca indexado';
  if (estado?.status === 'indexando') return 'indexando';
  return null;
}

/** Estado em "Todos": a soma dos nós e quais repositórios estão indexando, nunca indexados ou sem pasta. */
export function resumoDosRepos(repos: (SituacaoRepo & { repoId: string })[], totalNos: number): string {
  const partes = [`${totalNos} ${totalNos === 1 ? 'nó' : 'nós'}`];
  for (const indicacao of ['indexando', 'nunca indexado', 'sem pasta'] as const) {
    const ids = repos.filter((r) => indicacaoDoRepo(r) === indicacao).map((r) => r.repoId);
    if (ids.length > 0) partes.push(`${indicacao}: ${ids.join(', ')}`);
  }
  return partes.join(' · ');
}
