import { execFile } from 'node:child_process';

const MARCA = '__BAYEUX_PATH__';

/**
 * PATH do shell de login do usuário. Aberto pelo Finder, o app recebe um PATH mínimo
 * (/usr/bin:/bin...), e o terminal do agente não acharia `node`, `pnpm` nem `git` instalados pelo usuário.
 * Lê uma vez, com tempo curto; qualquer falha mantém o PATH atual.
 */
export function pathDoShell(timeoutMs = 3000): Promise<string | null> {
  if (process.platform === 'win32') return Promise.resolve(null);
  const shell = process.env.SHELL || '/bin/zsh';
  return new Promise((resolver) => {
    execFile(
      shell,
      ['-ilc', `printf '${MARCA}%s${MARCA}' "$PATH"`],
      { timeout: timeoutMs, env: { ...process.env, TERM: 'dumb' } },
      (erro, saida) => {
        if (erro) return resolver(null);
        const achado = new RegExp(`${MARCA}(.*?)${MARCA}`).exec(String(saida))?.[1];
        resolver(achado && achado.trim() !== '' ? achado : null);
      },
    );
  });
}

/** Junta os dois PATHs sem repetir, o do shell primeiro. */
export function juntarPath(doShell: string | null, atual: string | undefined): string | undefined {
  if (!doShell) return atual;
  const partes = [...doShell.split(':'), ...(atual ?? '').split(':')].filter(Boolean);
  return [...new Set(partes)].join(':');
}
