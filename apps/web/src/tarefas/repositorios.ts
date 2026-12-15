import type { ArvoreLocal, ArvoreLocalWorkspace, LocalTarefa, PapelRepositorio } from '@bayeux/core';

/** Repositório do workspace como o "Onde" o conhece (a árvore já vem na ordem por papel). */
export interface RepositorioDoOnde {
  repoId: string;
  projetoId: string;
  papel: PapelRepositorio;
}

export interface GrupoDeLocais extends RepositorioDoOnde {
  locais: LocalTarefa[];
}

/** `true` quando a árvore é a de um workspace (uma por repositório). */
export function ehArvoreDeWorkspace(arvore: ArvoreLocal | ArvoreLocalWorkspace): arvore is ArvoreLocalWorkspace {
  return !Array.isArray(arvore);
}

/**
 * Lugares escolhidos agrupados pelo repositório de cada um, na ordem dos repositórios (infra → backend →
 * frontend → outro). Repositórios sem lugar escolhido ficam de fora; lugar sem `projetoId` conhecido também.
 */
export function agruparLocaisPorRepositorio(locais: LocalTarefa[], repositorios: RepositorioDoOnde[]): GrupoDeLocais[] {
  return repositorios.flatMap((r) => {
    const deste = locais.filter((l) => l.projetoId === r.projetoId);
    return deste.length ? [{ ...r, locais: deste }] : [];
  });
}

/**
 * Repositórios sugeridos para a tarefa, como o daemon faz sem escolha: os dos lugares, na ordem por papel; sem
 * lugares em nenhum repositório, todos.
 */
export function repositoriosSugeridos(locais: LocalTarefa[], repositorios: RepositorioDoOnde[]): string[] {
  const grupos = agruparLocaisPorRepositorio(locais, repositorios);
  return (grupos.length ? grupos : repositorios).map((r) => r.repoId);
}

/** Sobe (`-1`) ou desce (`1`) um item da lista; nas pontas, a lista fica igual. */
export function moverNaLista(lista: string[], id: string, delta: -1 | 1): string[] {
  const de = lista.indexOf(id);
  const para = de + delta;
  if (de < 0 || para < 0 || para >= lista.length) return lista;
  const nova = [...lista];
  nova.splice(de, 1);
  nova.splice(para, 0, id);
  return nova;
}
