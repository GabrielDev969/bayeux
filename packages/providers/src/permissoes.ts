import type { ModoPermissao, RegraPermissao } from '@bayeux/core';

const LIMITE_RESUMO = 200;

/**
 * Uma linha para a tela. Quebras de linha aparecem como `⏎` e caracteres de controle como `�`,
 * para um segundo comando não se esconder numa linha que o cartão não mostra.
 */
function curto(texto: string): string {
  const visivel = texto
    .replace(/\r?\n/g, ' ⏎ ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '�')
    .replace(/[ \t]+/g, ' ')
    .trim();
  return visivel.length > LIMITE_RESUMO ? `${visivel.slice(0, LIMITE_RESUMO - 1)}…` : visivel;
}

function texto(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

/** Uma linha que diz o que a ferramenta vai fazer: o comando, o arquivo, a URL ou a busca. */
export function resumirEntrada(ferramenta: string, entrada: Record<string, unknown>): string {
  const candidato =
    texto(entrada.command) ??
    texto(entrada.file_path) ??
    texto(entrada.notebook_path) ??
    texto(entrada.url) ??
    texto(entrada.query) ??
    texto(entrada.pattern) ??
    texto(entrada.path) ??
    texto(entrada.description) ??
    texto(entrada.prompt);
  if (candidato) return curto(candidato);
  const json = JSON.stringify(entrada);
  return json === '{}' ? ferramenta : curto(json);
}

/** Nome mostrado no chat: as ferramentas do Bayeux sem o prefixo `mcp__bayeux__`. */
export function nomeVisivel(ferramenta: string): string {
  return ferramenta.replace(/^mcp__bayeux__/, '');
}

/** Separadores e substituições do shell: com eles, aprovar o começo do comando não aprova o resto. */
const COMPOSTO = /[;&|`$<>(){}\n\r\\]/;

/**
 * Comandos que executam código ou outro comando passado como argumento: aprovar `node x.js`
 * não pode aprovar `node -e '...'`, e `npx a` não pode aprovar `npx b`. Para eles, só regra exata.
 */
const EXECUTORES = new Set([
  'sh', 'bash', 'zsh', 'fish', 'dash', 'node', 'deno', 'bun', 'bunx', 'npx', 'pnpx', 'python', 'python3', 'ruby', 'perl', 'php',
  'env', 'xargs', 'find', 'sudo', 'su', 'doas', 'eval', 'exec', 'time', 'nohup', 'watch', 'ssh', 'osascript', 'open', 'awk', 'sed',
]);

/**
 * Subcomandos que executam outro programa ou código arbitrário (`pnpm exec x`, `npm dlx y`, `go run z`,
 * `git config alias...`): aprovar `pnpm exec prisma` não pode aprovar `pnpm exec rm`. Para eles, só regra exata.
 */
const SUBCOMANDOS_EXECUTORES = new Set([
  'exec', 'dlx', 'x', 'run', 'run-script', 'create', 'init', 'config', 'eval', 'sh', 'shell', 'start', 'node', 'tool', 'install-script',
]);

/** `/usr/local/bin/python3.12` → `python`; `node22` → `node`. */
function comandoBase(palavra: string): string {
  return (palavra.split('/').at(-1) ?? palavra).replace(/[\d.]+$/, '').toLowerCase();
}

/** Ferramentas de arquivo só pedem permissão fora da pasta do projeto: essa permissão nunca é lembrada. */
const FERRAMENTAS_DE_ARQUIVO = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Glob', 'Grep', 'LS']);

/**
 * Regra a guardar em "permitir sempre", calculada da entrada original; `null` quando a permissão não deve
 * ser lembrada (caminho bloqueado, ferramenta de arquivo, URL inválida, comando composto).
 * - Bash: comandos simples viram prefixo das duas primeiras palavras (`pnpm test --run` → `pnpm test:*`);
 *   interpretadores (com caminho ou versão), subcomandos que executam código e opções na segunda palavra
 *   viram regra exata; comandos compostos não viram regra.
 * - WebFetch: o domínio (`domain:exemplo.com`).
 * - Outras: a ferramenta toda.
 */
export function regraPara(ferramenta: string, entrada: Record<string, unknown>, caminhoBloqueado?: string): RegraPermissao | null {
  if (caminhoBloqueado || FERRAMENTAS_DE_ARQUIVO.has(ferramenta)) return null;
  if (ferramenta === 'Bash') {
    const comando = texto(entrada.command)?.trim();
    if (!comando) return null;
    // Comando composto (`a && b; c | d`): a regra exata quase nunca se repete e mostraria um texto enorme.
    if (COMPOSTO.test(comando)) return null;
    const palavras = comando.split(/\s+/);
    const prefixoSeguro =
      !COMPOSTO.test(comando) &&
      palavras.length >= 2 &&
      !EXECUTORES.has(comandoBase(palavras[0]!)) &&
      !SUBCOMANDOS_EXECUTORES.has(palavras[1]!.toLowerCase()) &&
      !palavras[1]!.startsWith('-') &&
      // Sem `=`: `FOO=1 python x` esconderia o programa de verdade atrás de uma variável de ambiente.
      /^[\w@./:+-]+$/.test(palavras[0]!) &&
      /^[\w@./:+-]+$/.test(palavras[1]!);
    return { ferramenta, conteudo: prefixoSeguro ? `${palavras[0]} ${palavras[1]}:*` : comando };
  }
  if (ferramenta === 'WebFetch') {
    try {
      return { ferramenta, conteudo: `domain:${new URL(String(entrada.url)).hostname}` };
    } catch {
      return null;
    }
  }
  return { ferramenta };
}

/** A regra cobre este uso? */
export function regraCobre(regra: RegraPermissao, ferramenta: string, entrada: Record<string, unknown>): boolean {
  if (regra.ferramenta !== ferramenta) return false;
  if (regra.conteudo === undefined) return !FERRAMENTAS_DE_ARQUIVO.has(ferramenta);
  if (ferramenta === 'WebFetch' && regra.conteudo.startsWith('domain:')) {
    try {
      return new URL(String(entrada.url)).hostname === regra.conteudo.slice('domain:'.length);
    } catch {
      return false;
    }
  }
  if (ferramenta !== 'Bash') return false;
  const comando = texto(entrada.command)?.trim();
  if (!comando) return false;
  if (regra.conteudo.endsWith(':*')) {
    if (COMPOSTO.test(comando)) return false;
    const prefixo = regra.conteudo.slice(0, -2);
    return comando === prefixo || comando.startsWith(`${prefixo} `);
  }
  return comando === regra.conteudo;
}

/** Modo do Bayeux → modo do Claude Code. */
export const MODO_SDK = {
  perguntar: 'default',
  'aceitar-edicoes': 'acceptEdits',
  plano: 'plan',
  auto: 'auto',
} as const satisfies Record<ModoPermissao, string>;

/** Modo do Claude Code → modo do Bayeux (`null` para modos que o app não oferece). */
export function modoDoSdk(modo: string | undefined): ModoPermissao | null {
  const par = Object.entries(MODO_SDK).find(([, sdk]) => sdk === modo);
  return par ? (par[0] as ModoPermissao) : null;
}
