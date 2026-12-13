import type { RegraPermissao } from './tipos.js';

const LIMITE_RESUMO = 200;

function curto(texto: string): string {
  const uma = texto.replace(/\s+/g, ' ').trim();
  return uma.length > LIMITE_RESUMO ? `${uma.slice(0, LIMITE_RESUMO - 1)}…` : uma;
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

/**
 * Regra a guardar em "permitir sempre". Para o Bash, as duas primeiras palavras do comando
 * (`pnpm test --watch` → `pnpm test:*`), como as regras de prefixo do Claude Code; para as outras, a ferramenta toda.
 */
export function regraPara(ferramenta: string, entrada: Record<string, unknown>): RegraPermissao {
  if (ferramenta === 'Bash') {
    const comando = texto(entrada.command);
    // Comandos compostos (&&, ;, |, $(...)) não viram regra de prefixo: aprovar o começo não aprova o resto.
    if (comando && !/[;&|`$<>\n]/.test(comando)) {
      const palavras = comando.trim().split(/\s+/).slice(0, 2);
      return { ferramenta, conteudo: `${palavras.join(' ')}:*` };
    }
    return { ferramenta, conteudo: comando ?? '' };
  }
  return { ferramenta };
}

/** A regra cobre este uso? Prefixo (`x:*`) ou comando exato para o Bash; a ferramenta inteira para as outras. */
export function regraCobre(regra: RegraPermissao, ferramenta: string, entrada: Record<string, unknown>): boolean {
  if (regra.ferramenta !== ferramenta) return false;
  if (regra.conteudo === undefined) return true;
  if (ferramenta !== 'Bash') return false;
  const comando = texto(entrada.command)?.trim();
  if (!comando) return false;
  if (regra.conteudo.endsWith(':*')) {
    if (/[;&|`$<>\n]/.test(comando)) return false;
    const prefixo = regra.conteudo.slice(0, -2);
    return comando === prefixo || comando.startsWith(`${prefixo} `);
  }
  return comando === regra.conteudo;
}
