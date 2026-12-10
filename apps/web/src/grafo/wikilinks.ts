/** Prefixo dos links internos gerados a partir de `[[id]]`. */
export const PREFIXO_LINK_NO = '#no:';

/**
 * Troca os `[[id]]` e `[[id|texto]]` do Obsidian por links Markdown `[texto](#no:id)`,
 * que a nota renderizada transforma em botões que selecionam o nó.
 * Não mexe em blocos de código.
 */
export function converterWikilinks(markdown: string): string {
  return markdown
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((trecho, i) =>
      i % 2 === 1
        ? trecho
        : trecho.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, id: string, texto?: string) => {
            const alvo = id.trim();
            return `[${(texto ?? alvo).trim()}](${PREFIXO_LINK_NO}${encodeURIComponent(alvo)})`;
          }),
    )
    .join('');
}

/** Id do nó de um link gerado por `converterWikilinks`, ou `null`. */
export function noDoLink(href: string | undefined): string | null {
  return href?.startsWith(PREFIXO_LINK_NO) ? decodeURIComponent(href.slice(PREFIXO_LINK_NO.length)) : null;
}

/** Tira o primeiro título `# ...` do corpo (o painel já mostra o nome do nó). */
export function semTituloPrincipal(markdown: string): string {
  return markdown.replace(/^\s*# [^\n]*\n+/, '');
}

/** Tira as seções `## Título` indicadas (até a próxima seção de mesmo nível). */
export function semSecoes(markdown: string, titulos: readonly string[]): string {
  const remover = new Set(titulos.map((t) => t.toLowerCase()));
  const saida: string[] = [];
  let pulando = false;
  for (const linha of markdown.split('\n')) {
    const secao = /^## (.+?)\s*$/.exec(linha);
    if (secao) pulando = remover.has(secao[1]!.toLowerCase());
    if (!pulando) saida.push(linha);
  }
  return saida.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
