import { NOME_ITEM, PASTA_TIPO_ITEM, type ArquivoItem, type ManifestoBayeux, type TipoItem } from '@bayeux/core';
import { ARQUIVO_PRINCIPAL } from './armazenamento.js';
import { lerReferencia, referencia } from './versao.js';

/**
 * Onde cada tipo de item vive no projeto (a fonte em `pastaDados`, `.bayeux/` num projeto comum; o adaptador do Claude Code é gerado
 * a partir dela): agente → `.bayeux/agentes/<id>.md`, skill → `.bayeux/skills/<id>/`,
 * padrão → `.bayeux/regras/<id>.md`, equipe → `.bayeux/equipes/<id>.yaml`.
 */
export function caminhoNoProjeto(tipo: TipoItem, id: string, caminhoNoItem: string, pastaDados: string): string {
  if (!NOME_ITEM.test(id)) throw new Error(`Id inválido: ${id}`);
  switch (tipo) {
    case 'agente':
      return `${pastaDados}/agentes/${id}.md`;
    case 'padrao':
      return `${pastaDados}/regras/${id}.md`;
    case 'equipe':
      return `${pastaDados}/equipes/${id}.yaml`;
    case 'skill':
      return `${pastaDados}/skills/${id}/${caminhoNoItem}`;
  }
}

/** Caminho do arquivo principal do item no projeto (o que marca que o projeto tem um item com esse nome). */
export const principalNoProjeto = (tipo: TipoItem, id: string, pastaDados: string): string =>
  caminhoNoProjeto(tipo, id, ARQUIVO_PRINCIPAL[tipo], pastaDados);

/** Arquivos do item → arquivos do projeto. Agente, padrão e equipe têm só o arquivo principal. */
export function arquivosNoProjeto(tipo: TipoItem, id: string, arquivos: ArquivoItem[], pastaDados: string): Map<string, string> {
  const saida = new Map<string, string>();
  for (const a of arquivos) {
    if (tipo !== 'skill' && a.caminho !== ARQUIVO_PRINCIPAL[tipo]) continue;
    saida.set(caminhoNoProjeto(tipo, id, a.caminho, pastaDados), a.conteudo);
  }
  return saida;
}

/** Arquivos do projeto → arquivos do item (o inverso de `arquivosNoProjeto`), para comparar com a biblioteca. */
export function arquivosDoProjeto(tipo: TipoItem, id: string, doProjeto: Map<string, string>, pastaDados: string): ArquivoItem[] {
  const prefixo = `${pastaDados}/skills/${id}/`;
  const saida: ArquivoItem[] = [];
  for (const [caminho, conteudo] of doProjeto) {
    if (tipo === 'skill') {
      if (caminho.startsWith(prefixo)) saida.push({ caminho: caminho.slice(prefixo.length), conteudo });
    } else if (caminho === principalNoProjeto(tipo, id, pastaDados)) {
      saida.push({ caminho: ARQUIVO_PRINCIPAL[tipo], conteudo });
    }
  }
  return saida.sort((a, b) => (a.caminho < b.caminho ? -1 : a.caminho > b.caminho ? 1 : 0));
}

/** Itens da biblioteca registrados no `bayeux.json` (`id@versao`), por tipo. Referências inválidas ficam de fora. */
export function instaladosDoManifesto(manifesto: ManifestoBayeux | null): { tipo: TipoItem; id: string; versao: string }[] {
  if (!manifesto) return [];
  const saida: { tipo: TipoItem; id: string; versao: string }[] = [];
  for (const tipo of Object.keys(PASTA_TIPO_ITEM) as TipoItem[]) {
    for (const texto of manifesto.biblioteca[PASTA_TIPO_ITEM[tipo]] ?? []) {
      const ref = lerReferencia(texto);
      if (ref && NOME_ITEM.test(ref.id)) saida.push({ tipo, ...ref });
    }
  }
  return saida;
}

/** Registra (ou troca a versão de) um item no manifesto; `versao` `null` tira o item. Não muda o original. */
export function registrarNoManifesto(manifesto: ManifestoBayeux, tipo: TipoItem, id: string, versao: string | null): ManifestoBayeux {
  const chave = PASTA_TIPO_ITEM[tipo];
  const lista = (manifesto.biblioteca[chave] ?? []).filter((texto) => (lerReferencia(texto)?.id ?? texto) !== id);
  if (versao !== null) lista.push(referencia(id, versao));
  lista.sort();
  return { ...manifesto, biblioteca: { ...manifesto.biblioteca, [chave]: lista } };
}
