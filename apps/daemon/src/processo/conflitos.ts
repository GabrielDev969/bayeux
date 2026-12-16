import type { MotivoConflito, TrechoConflito } from '@bayeux/core';

/**
 * Trechos de uma skill que fazem o que, num processo de entrega, é do Bayeux: criar worktree ou branch, push, PR
 * e escrita no GitHub (D-023: o Bayeux só marca, nunca reescreve a skill). Procura linha a linha, em texto puro.
 */

const PADROES: { motivo: MotivoConflito; padrao: RegExp }[] = [
  { motivo: 'worktree', padrao: /\bgit\s+worktree\s+add\b/ },
  { motivo: 'branch', padrao: /\bgit\s+(?:checkout\s+-[bB]\b|switch\s+(?:-[cC]\b|--(?:force-)?create\b))/ },
  { motivo: 'push', padrao: /\bgit\s+push\b/ },
  { motivo: 'pr', padrao: /\bgh\s+pr\s+(?:create|ready|merge)\b/ },
];
const GH_API = /\bgh\s+api\b/;
const ESCRITA = /\bmutation\b|(?:-X|--method)[\s=]+['"]?(?:POST|PATCH|PUT|DELETE)\b/i;
const MAX_TRECHO = 200;
/** Linhas seguintes de um `gh api` quebrado com `\` que ainda contam como o mesmo comando. */
const MAX_CONTINUACAO = 8;

export function trechosQueConflitam(texto: string): TrechoConflito[] {
  const linhas = texto.replace(/\r\n/g, '\n').split('\n');
  const saida: TrechoConflito[] = [];
  linhas.forEach((linha, i) => {
    const trecho = linha.trim().slice(0, MAX_TRECHO);
    for (const { motivo, padrao } of PADROES) if (padrao.test(linha)) saida.push({ linha: i + 1, trecho, motivo });
    if (GH_API.test(linha)) {
      let comando = linha;
      for (let j = i; j < linhas.length - 1 && j - i < MAX_CONTINUACAO && linhas[j]!.trimEnd().endsWith('\\'); j++) comando += `\n${linhas[j + 1]}`;
      if (ESCRITA.test(comando)) saida.push({ linha: i + 1, trecho, motivo: 'github' });
    }
  });
  return saida;
}
