import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { TipoConta } from '@bayeux/core';

/**
 * Variáveis de ambiente de uma sessão, por conta (D-010). `undefined` tira a variável do ambiente
 * herdado. O Bayeux nunca lê a credencial: o perfil guarda o login do Claude Code, e a chave de API
 * vem do cofre do sistema só para o processo da sessão daquela conta.
 */
export type AmbienteConta = Record<string, string | undefined>;

/** Variáveis que fariam o Claude Code usar outra credencial no lugar do login do perfil. */
const CREDENCIAIS_HERDADAS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'] as const;

export interface DadosConta {
  tipo: TipoConta;
  /** Pasta do perfil (`CLAUDE_CONFIG_DIR`), absoluta; ausente no login padrão. */
  perfil?: string;
  /** Só na conta de API, lida do cofre na hora. */
  chave?: string;
}

export function ambienteDaConta(conta: DadosConta): AmbienteConta {
  if (conta.tipo === 'claude-padrao') return {};
  if (!conta.perfil) throw new Error('A conta não tem pasta de perfil.');
  const ambiente: AmbienteConta = { CLAUDE_CONFIG_DIR: conta.perfil };
  for (const nome of CREDENCIAIS_HERDADAS) ambiente[nome] = undefined;
  if (conta.tipo === 'anthropic-api') {
    if (!conta.chave) throw new Error('A chave de API não está no cofre do sistema.');
    ambiente.ANTHROPIC_API_KEY = conta.chave;
  }
  return ambiente;
}

/** Ambiente do processo com as variáveis da conta aplicadas (cópia; não muda o `process.env`). */
export function aplicarAmbiente(base: NodeJS.ProcessEnv, ambiente: AmbienteConta | undefined): Record<string, string> {
  const resultado: Record<string, string> = {};
  for (const [nome, valor] of Object.entries(base)) if (valor !== undefined) resultado[nome] = valor;
  for (const [nome, valor] of Object.entries(ambiente ?? {})) {
    if (valor === undefined) delete resultado[nome];
    else resultado[nome] = valor;
  }
  return resultado;
}

/**
 * Binário do Claude Code que vem com o Agent SDK (o mesmo que roda as sessões). `BAYEUX_CLAUDE_BIN`
 * troca por outro executável nos testes, sem conta real.
 */
export function binarioClaudeCode(): string {
  const trocado = process.env.BAYEUX_CLAUDE_BIN?.trim();
  if (trocado) return trocado;
  const doSdk = createRequire(import.meta.resolve('@anthropic-ai/claude-agent-sdk'));
  const pacote = doSdk.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`);
  return join(dirname(pacote), process.platform === 'win32' ? 'claude.exe' : 'claude');
}

export interface StatusLogin {
  logado: boolean;
  email: string | null;
  plano: string | null;
  organizacao: string | null;
}

/** Resposta de `claude auth status --json`; só os campos que o app mostra (nunca token nem chave). */
export function lerStatusLogin(saida: string): StatusLogin {
  const dados = JSON.parse(saida) as Record<string, unknown>;
  const texto = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
  return {
    logado: dados.loggedIn === true,
    email: texto(dados.email),
    plano: texto(dados.subscriptionType) ?? (dados.loggedIn === true ? texto(dados.authMethod) : null),
    organizacao: texto(dados.orgName),
  };
}

function rodar(args: string[], ambiente: AmbienteConta, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      binarioClaudeCode(),
      args,
      { env: aplicarAmbiente(process.env, ambiente), timeout: timeoutMs, maxBuffer: 1024 * 1024, windowsHide: true },
      (erro, stdout) => {
        // `auth status` sai com código 1 quando não há login, mas ainda escreve o JSON.
        if (erro && !stdout) reject(erro);
        else resolve(stdout);
      },
    );
  });
}

/** Confere o login da conta sem chamar o modelo (não gasta tokens). */
export async function verificarLogin(ambiente: AmbienteConta, timeoutMs = 20_000): Promise<StatusLogin> {
  return lerStatusLogin(await rodar(['auth', 'status', '--json'], ambiente, timeoutMs));
}

/** Sai da conta no perfil (apaga só o item dela no Keychain; D-010). */
export async function sairDoLogin(ambiente: AmbienteConta, timeoutMs = 20_000): Promise<void> {
  await rodar(['auth', 'logout'], ambiente, timeoutMs);
}

/** Comando do login oficial, para o terminal do app. */
export function comandoDeLogin(): { comando: string; args: string[] } {
  // Nos testes: um executável que imita o login (sem conta real).
  const trocado = process.env.BAYEUX_COMANDO_LOGIN?.trim();
  if (trocado) return { comando: trocado, args: [] };
  return { comando: binarioClaudeCode(), args: ['auth', 'login'] };
}
