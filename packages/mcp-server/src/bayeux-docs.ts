import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { ResolucaoLib, ResultadoBuscaDocs, ResumoDocs } from '@bayeux/core';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { definirFerramentasDocs, type ContextoDocs } from './docs.js';
import { ErroFerramenta, executarFerramenta } from './index.js';

/**
 * Servidor MCP `bayeux-docs` (stdio), para o Claude Code no terminal e outros clientes MCP
 * (v0.8; D-013). Não lê a biblioteca: só repassa as consultas para a API do daemon do Bayeux, com o
 * token de `<BAYEUX_HOME>/daemon.json`, e manda a pasta onde o cliente roda para o daemon achar o
 * projeto e a versão das dependências. Com o app fechado, as ferramentas pedem para abri-lo.
 */

export const NOME_SERVIDOR_DOCS = 'bayeux-docs';

interface Conexao {
  porta: number;
  token: string;
}

function dirBase(env: NodeJS.ProcessEnv): string {
  return env.BAYEUX_HOME && env.BAYEUX_HOME.trim() !== '' ? env.BAYEUX_HOME : join(homedir(), '.bayeux');
}

const FECHADO = 'O Bayeux não está aberto (o daemon não respondeu). Abra o app e tente de novo.';

async function lerConexao(env: NodeJS.ProcessEnv): Promise<Conexao> {
  try {
    const c = JSON.parse(await readFile(join(dirBase(env), 'daemon.json'), 'utf8')) as Partial<Conexao>;
    if (typeof c.porta === 'number' && typeof c.token === 'string') return { porta: c.porta, token: c.token };
  } catch {
    // sem arquivo: o app nunca abriu ou foi fechado
  }
  throw new ErroFerramenta(FECHADO);
}

/** Consultas de docs pela API REST do daemon. A conexão é lida a cada chamada (a porta muda quando o app reinicia). */
export function contextoPelaApi(opcoes: { pasta: string; env?: NodeJS.ProcessEnv }): ContextoDocs {
  const env = opcoes.env ?? process.env;
  const chamar = async <T>(rota: string, parametros: Record<string, string | number | undefined>): Promise<T> => {
    const { porta, token } = await lerConexao(env);
    const busca = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...parametros, pasta: opcoes.pasta })) if (v !== undefined) busca.set(k, String(v));
    let r: Response;
    try {
      r = await fetch(`http://127.0.0.1:${porta}${rota}?${busca}`, { headers: { Authorization: `Bearer ${token}` } });
    } catch {
      throw new ErroFerramenta(FECHADO);
    }
    const corpo = (await r.json().catch(() => null)) as { mensagem?: string } | null;
    if (!r.ok) throw new ErroFerramenta(corpo?.mensagem ?? `O Bayeux respondeu ${r.status}.`);
    return corpo as T;
  };
  return {
    resolverLib: (nome, versao) => chamar<ResolucaoLib>('/biblioteca/docs/resolver', { nome, versao }),
    buscarDocs: (lib, tema, limite, versao) => chamar<ResultadoBuscaDocs>('/biblioteca/docs/buscar', { nome: lib, tema, limite, versao }),
    lerResumo: (lib, versao) => chamar<ResumoDocs>('/biblioteca/docs/resumo', { nome: lib, versao }),
  };
}

export function criarServidorDocs(ctx: ContextoDocs, versao = '0.8.0'): McpServer {
  const servidor = new McpServer({ name: NOME_SERVIDOR_DOCS, version: versao });
  for (const f of definirFerramentasDocs(ctx)) {
    servidor.registerTool(f.nome, { description: f.descricao, inputSchema: f.entrada }, async (args: Record<string, unknown>) => {
      const r = await executarFerramenta(f, args);
      return { content: [{ type: 'text' as const, text: r.texto }], ...(r.erro ? { isError: true } : {}) };
    });
  }
  return servidor;
}

/** Roda pelo stdio, com a pasta atual como a do projeto. */
export async function rodarStdio(): Promise<void> {
  const servidor = criarServidorDocs(contextoPelaApi({ pasta: process.cwd() }));
  await servidor.connect(new StdioServerTransport());
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  rodarStdio().catch((erro: unknown) => {
    process.stderr.write(`[bayeux-docs] ${(erro as Error).message}\n`);
    process.exit(1);
  });
}
