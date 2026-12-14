import type { ArquivoItem } from '@bayeux/core';

/** Um trecho indexado: o pedaço de um arquivo do pacote sob um título. */
export interface Trecho {
  arquivo: string;
  titulo: string;
  texto: string;
}

/** Tamanho máximo de um trecho: a busca devolve pedaços, não arquivos inteiros. */
export const LIMITE_TRECHO = 2400;

const TITULO = /^(#{1,4})\s+(.+?)\s*#*\s*$/;

function tituloDoArquivo(caminho: string): string {
  const nome = caminho.split('/').pop()!.replace(/\.[^.]+$/, '');
  return nome.replace(/[-_]+/g, ' ');
}

/** Divide um texto longo em pedaços pelos parágrafos (e pelas linhas, se um parágrafo passar do limite). */
function dividir(texto: string): string[] {
  if (texto.length <= LIMITE_TRECHO) return [texto];
  const pedacos: string[] = [];
  let atual = '';
  const blocos = texto.split(/\n{2,}/);
  for (const bloco of blocos) {
    const partes = bloco.length > LIMITE_TRECHO ? bloco.match(new RegExp(`[\\s\\S]{1,${LIMITE_TRECHO}}`, 'g'))! : [bloco];
    for (const p of partes) {
      if (atual && atual.length + p.length + 2 > LIMITE_TRECHO) {
        pedacos.push(atual);
        atual = '';
      }
      atual = atual ? `${atual}\n\n${p}` : p;
    }
  }
  if (atual) pedacos.push(atual);
  return pedacos;
}

/**
 * Corta um arquivo do pacote em trechos pelos títulos (`#` a `####`). O título de cada trecho
 * leva o caminho dos títulos acima ("Webhooks › Verificar assinatura"). Exemplos viram um trecho só,
 * com o código num bloco.
 */
export function cortarEmTrechos(arquivo: ArquivoItem): Trecho[] {
  const base = tituloDoArquivo(arquivo.caminho);
  if (arquivo.caminho.startsWith('exemplos/') && !arquivo.caminho.endsWith('.md')) {
    const ext = arquivo.caminho.split('.').pop() ?? '';
    return dividir(`\`\`\`${ext}\n${arquivo.conteudo.trim()}\n\`\`\``).map((texto) => ({ arquivo: arquivo.caminho, titulo: `Exemplo: ${base}`, texto }));
  }

  const saida: Trecho[] = [];
  const pilha: { nivel: number; texto: string }[] = [];
  let linhas: string[] = [];
  let emCodigo = false;
  const fechar = () => {
    const texto = linhas.join('\n').trim();
    linhas = [];
    if (!texto) return;
    const titulo = pilha.length ? pilha.map((t) => t.texto).join(' › ') : base;
    for (const pedaco of dividir(texto)) saida.push({ arquivo: arquivo.caminho, titulo, texto: pedaco });
  };
  for (const linha of arquivo.conteudo.split('\n')) {
    if (/^\s*(```|~~~)/.test(linha)) emCodigo = !emCodigo;
    const m = emCodigo ? null : TITULO.exec(linha);
    if (m) {
      fechar();
      const nivel = m[1]!.length;
      while (pilha.length && pilha[pilha.length - 1]!.nivel >= nivel) pilha.pop();
      pilha.push({ nivel, texto: m[2]! });
      continue;
    }
    linhas.push(linha);
  }
  fechar();
  return saida;
}

export function trechosDoPacote(arquivos: ArquivoItem[]): Trecho[] {
  return arquivos.flatMap(cortarEmTrechos);
}

/**
 * Consulta FTS5 a partir de um tema em texto livre: cada palavra vira um termo entre aspas com
 * prefixo (`"webhook"*`), unidos por OR (o BM25 põe na frente os trechos com mais termos).
 * `null` se não sobrar nenhuma palavra.
 */
export function consultaFts(tema: string): string | null {
  const palavras = [...new Set((tema.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((p) => p.length > 1 || /\d/.test(p)))].slice(0, 16);
  if (palavras.length === 0) return null;
  return palavras.map((p) => `"${p}"*`).join(' OR ');
}
