import type { AnexoBay } from '@bayeux/core';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

/** Resposta ao anexo com cara de chave, token ou senha: o valor nunca é gravado nem repetido. */
export const RECUSA_SEGREDO = 'Isso parece uma chave ou senha: chaves só nas Configurações.';

const SEGREDOS = [
  /(?<![A-Za-z0-9])gh[pous]_[A-Za-z0-9]/,
  /github_pat_/i,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]/,
  /(?<![A-Za-z0-9])xox[abp]-/,
  /-----BEGIN [A-Z ]*PRIVATE KEY/,
  // usuário:senha@ numa URL.
  /[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]*@/i,
  /[?&]token=|access_token=/i,
];

/** O texto parece uma chave, um token ou uma senha (falha fechada: na dúvida, recusa). */
export function pareceSegredo(texto: string): boolean {
  return SEGREDOS.some((r) => r.test(texto));
}

/**
 * Confere o que o usuário preencheu no campo do chat: link só http(s); pasta e arquivo só caminhos que
 * existem e são do tipo pedido; nada com cara de segredo. O valor volta normalizado para entrar no prompt
 * como dado (`<anexo>`).
 */
export async function validarAnexo(a: AnexoBay): Promise<{ ok: true; valor: string } | { ok: false; motivo: string }> {
  const valor = a.valor.trim();
  if (pareceSegredo(valor)) return { ok: false, motivo: RECUSA_SEGREDO };
  // O valor vai entre marcas no prompt: nada que abra ou feche uma marca, nem quebra de linha.
  if (/[<>\r\n]/.test(valor)) return { ok: false, motivo: 'Esse valor tem caracteres que não aceito (< > ou quebra de linha).' };

  if (a.tipo === 'link') {
    let url: URL;
    try {
      url = new URL(valor);
    } catch {
      return { ok: false, motivo: 'Isso não é um link: cole o endereço inteiro, começando com https://.' };
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, motivo: 'O link precisa começar com https:// ou http://.' };
    return { ok: true, valor };
  }

  const expandido = valor === '~' ? homedir() : valor.startsWith('~/') ? join(homedir(), valor.slice(2)) : valor;
  if (!isAbsolute(expandido)) return { ok: false, motivo: a.tipo === 'pasta' ? 'Use o caminho completo da pasta.' : 'Use o caminho completo do arquivo.' };
  const caminho = resolve(expandido);
  const info = await stat(caminho).catch(() => null);
  if (!info) return { ok: false, motivo: a.tipo === 'pasta' ? `A pasta ${caminho} não existe.` : `O arquivo ${caminho} não existe.` };
  if (a.tipo === 'pasta' && !info.isDirectory()) return { ok: false, motivo: `${caminho} não é uma pasta.` };
  if (a.tipo === 'arquivo' && !info.isFile()) return { ok: false, motivo: `${caminho} não é um arquivo.` };
  return { ok: true, valor: caminho };
}
