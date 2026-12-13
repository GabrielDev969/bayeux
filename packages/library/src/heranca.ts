import type { Linguagem, MetadadosItem, MetadadosPerfil, OrigemItem, Stack, TipoItem } from '@bayeux/core';
import type { ItemLido } from './armazenamento.js';

/** Item sem linguagens vale para qualquer projeto; com linguagens, precisa de pelo menos uma em comum. */
export function compativel(item: Pick<MetadadosItem, 'linguagens'>, linguagens: readonly Linguagem[]): boolean {
  return item.linguagens.length === 0 || item.linguagens.some((l) => linguagens.includes(l));
}

/** Frameworks do item que a stack do projeto tem (`next`, `nestjs`... comparados sem maiúsculas). */
export function frameworksEmComum(item: Pick<MetadadosItem, 'frameworks'>, stack: Stack): string[] {
  const chaves = new Set(Object.keys(stack).map((c) => c.toLowerCase()));
  return item.frameworks.filter((f) => chaves.has(f.toLowerCase()));
}

/** Perfil de stack que vale para o projeto: alguma das linguagens dele em comum. */
export function perfilCasa(perfil: Pick<MetadadosPerfil, 'linguagens'>, linguagens: readonly Linguagem[]): boolean {
  return perfil.linguagens.some((l) => linguagens.includes(l));
}

export const chaveItem = (tipo: TipoItem, id: string): string => `${tipo}:${id}`;

export interface ItemResolvido {
  item: ItemLido;
  origem: OrigemItem;
}

/**
 * Herança Global → Perfil de stack → Projeto, nos dois primeiros níveis: para cada `tipo:id`, o item de um
 * perfil que casa com o projeto sobrescreve o global (entre perfis, vale o primeiro em ordem alfabética).
 * Itens incompatíveis com as linguagens ficam de fora. O nível do projeto é aplicado em `sugestoesParaProjeto`.
 */
export function resolverItens(itens: ItemLido[], perfis: Pick<MetadadosPerfil, 'nome' | 'linguagens'>[], linguagens: readonly Linguagem[]): Map<string, ItemResolvido> {
  const casam = new Set(perfis.filter((p) => perfilCasa(p, linguagens)).map((p) => p.nome));
  const resolvidos = new Map<string, ItemResolvido>();
  const ordenados = [...itens].sort((a, b) => (a.perfil ?? '').localeCompare(b.perfil ?? ''));
  for (const item of ordenados) {
    if (!compativel(item.metadados, linguagens)) continue;
    const chave = chaveItem(item.metadados.tipo, item.metadados.id);
    if (item.perfil === null) {
      if (!resolvidos.has(chave)) resolvidos.set(chave, { item, origem: { nivel: 'global' } });
      continue;
    }
    if (!casam.has(item.perfil)) continue;
    const atual = resolvidos.get(chave);
    if (!atual || atual.origem.nivel === 'global') resolvidos.set(chave, { item, origem: { nivel: 'perfil', perfil: item.perfil } });
  }
  return resolvidos;
}

export interface EntradaSugestoes {
  itens: ItemLido[];
  perfis: Pick<MetadadosPerfil, 'nome' | 'linguagens'>[];
  linguagens: readonly Linguagem[];
  stack: Stack;
  /** `tipo:id` já instalados da biblioteca (no `bayeux.json`). */
  instalados: ReadonlySet<string>;
  /** `tipo:id` que o projeto tem por conta própria (em `.bayeux/`, sem vir da biblioteca): o projeto vence. */
  proprios: ReadonlySet<string>;
}

export interface Sugestao extends ItemResolvido {
  frameworksEmComum: string[];
}

/**
 * O que a biblioteca sugere ao projeto: compatível, ainda não instalado e sem um item próprio de mesmo nome.
 * Ordem: mais frameworks em comum, depois tipo e id.
 */
export function sugestoesParaProjeto(entrada: EntradaSugestoes): { sugestoes: Sugestao[]; sobrepostos: ItemResolvido[] } {
  const sugestoes: Sugestao[] = [];
  const sobrepostos: ItemResolvido[] = [];
  for (const [chave, resolvido] of resolverItens(entrada.itens, entrada.perfis, entrada.linguagens)) {
    if (entrada.instalados.has(chave)) continue;
    if (entrada.proprios.has(chave)) {
      sobrepostos.push(resolvido);
      continue;
    }
    sugestoes.push({ ...resolvido, frameworksEmComum: frameworksEmComum(resolvido.item.metadados, entrada.stack) });
  }
  sugestoes.sort(
    (a, b) =>
      b.frameworksEmComum.length - a.frameworksEmComum.length ||
      a.item.metadados.tipo.localeCompare(b.item.metadados.tipo) ||
      a.item.metadados.id.localeCompare(b.item.metadados.id),
  );
  return { sugestoes, sobrepostos };
}
