import { createHash } from 'node:crypto';
import { parse, stringify } from 'yaml';

/** Erro numa fonte editada pelo usuário (YAML inválido, campo desconhecido...). */
export class ErroFonte extends Error {}

export function hashDe(conteudo: string | Buffer): string {
  return createHash('sha256').update(conteudo).digest('hex');
}

export interface ComFrontmatter {
  dados: Record<string, unknown> | null;
  corpo: string;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Separa o frontmatter YAML do corpo. `dados` é `null` sem frontmatter; lança `ErroFonte` se o YAML for inválido. */
export function separarFrontmatter(texto: string): ComFrontmatter {
  const m = FRONTMATTER.exec(texto);
  if (!m) return { dados: null, corpo: texto };
  let lido: unknown;
  try {
    lido = parse(m[1]!);
  } catch (erro) {
    throw new ErroFonte(`O cabeçalho YAML é inválido: ${(erro as Error).message.split('\n')[0]}`);
  }
  if (lido !== null && (typeof lido !== 'object' || Array.isArray(lido))) {
    throw new ErroFonte('O cabeçalho YAML precisa ser um conjunto de campos (chave: valor).');
  }
  return { dados: (lido as Record<string, unknown> | null) ?? {}, corpo: texto.slice(m[0].length) };
}

export function montarFrontmatter(dados: Record<string, unknown>, corpo: string): string {
  return `---\n${stringify(dados, { lineWidth: 0 })}---\n${corpo}`;
}

const inicio = (id: string) => `<!-- bayeux:inicio ${id} -->`;
const fim = (id: string) => `<!-- bayeux:fim ${id} -->`;

/** Trecho mantido pelo Bayeux, entre marcadores, pronto para colar num Markdown. */
export function trecho(id: string, conteudo: string): string {
  return `${inicio(id)}\n${conteudo.trim()}\n${fim(id)}`;
}

/**
 * Troca o conteúdo do trecho `id` (entre os marcadores). Se o trecho não existir,
 * acrescenta `cabecalho` + trecho no fim. O resto do texto fica intacto.
 */
export function atualizarTrecho(texto: string, id: string, conteudo: string, cabecalho?: string): string {
  const a = texto.indexOf(inicio(id));
  const b = a < 0 ? -1 : texto.indexOf(fim(id), a);
  if (a >= 0 && b > a) return texto.slice(0, a) + trecho(id, conteudo) + texto.slice(b + fim(id).length);
  const base = texto.replace(/\s*$/, '');
  const bloco = cabecalho ? `${cabecalho}\n\n${trecho(id, conteudo)}` : trecho(id, conteudo);
  return `${base}${base === '' ? '' : '\n\n'}${bloco}\n`;
}

/** Conteúdo do trecho `id` (entre os marcadores), ou `null` se o texto não o tem. */
export function lerTrecho(texto: string, id: string): string | null {
  const a = texto.indexOf(inicio(id));
  const b = a < 0 ? -1 : texto.indexOf(fim(id), a);
  if (a < 0 || b < 0) return null;
  return texto.slice(a + inicio(id).length, b).trim();
}

/** O texto sem o trecho `id` (marcadores incluídos). */
export function removerTrecho(texto: string, id: string): string {
  const a = texto.indexOf(inicio(id));
  const b = a < 0 ? -1 : texto.indexOf(fim(id), a);
  if (a < 0 || b < 0) return texto;
  return `${texto.slice(0, a)}${texto.slice(b + fim(id).length)}`.replace(/\n{3,}/g, '\n\n');
}

/** Texto em LF, sem espaços no fim e com uma quebra de linha final. */
export function normalizarFim(texto: string): string {
  return `${texto.replace(/\r\n/g, '\n').replace(/\s*$/, '')}\n`;
}

/**
 * Troca a pasta de dados `.bayeux/` do texto pela do projeto. Num workspace, o grafo não fica numa pasta só:
 * cada repositório tem o seu em `<pasta>/repos/<id>/grafo/`, e o texto aponta para todos (`repos/*`).
 */
export function paraPasta(texto: string, pasta: string): string {
  if (pasta === '.bayeux') return texto;
  const grafo = pasta.endsWith('-workspace') ? `${pasta}/repos/*/grafo/` : `${pasta}/grafo/`;
  return texto.replaceAll('.bayeux/grafo/', grafo).replaceAll('.bayeux/', `${pasta}/`);
}
