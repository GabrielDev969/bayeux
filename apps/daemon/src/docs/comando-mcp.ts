import type { ComandoMcpDocs } from '@bayeux/core';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** Nome do servidor no cliente MCP (o mesmo de `NOME_SERVIDOR_DOCS` em `@bayeux/mcp-server/bayeux-docs`). */
const NOME_SERVIDOR_DOCS = 'bayeux-docs';

/** Aspas simples para o shell (caminhos com espaço, como "Volume 1TB"). */
const aspas = (t: string) => (/^[\w@%+=:,./-]+$/.test(t) ? t : `'${t.replace(/'/g, `'\\''`)}'`);

/**
 * Como rodar o servidor `bayeux-docs` (D-013): o script que vem com o app, executado pelo mesmo
 * binário do daemon. No app, o daemon roda no Electron, que vira Node com `ELECTRON_RUN_AS_NODE=1`.
 * O comando liga o servidor para o usuário (todas as pastas) no Claude Code; nada é escrito pelo Bayeux.
 */
export function comandoMcpDocs(dirBase: string, processo: Pick<NodeJS.Process, 'execPath' | 'versions'> = process): ComandoMcpDocs {
  const script = require.resolve('@bayeux/mcp-server/bayeux-docs');
  const ambiente: Record<string, string> = {};
  if (processo.versions.electron) ambiente.ELECTRON_RUN_AS_NODE = '1';
  if (resolve(dirBase) !== resolve(join(homedir(), '.bayeux'))) ambiente.BAYEUX_HOME = dirBase;
  const variaveis = Object.entries(ambiente).flatMap(([k, v]) => ['-e', aspas(`${k}=${v}`)]);
  const comando = ['claude', 'mcp', 'add', NOME_SERVIDOR_DOCS, '--scope', 'user', ...variaveis, '--', aspas(processo.execPath), aspas(script)].join(' ');
  return { comando, executavel: processo.execPath, argumentos: [script], ambiente };
}
