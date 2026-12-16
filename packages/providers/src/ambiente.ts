import { delimiter, dirname } from 'node:path';
import { aplicarAmbiente } from './contas.js';
import { barreiraDoPush } from './github-negado.js';
import type { OpcoesSessao } from './tipos.js';

/** Variáveis com credencial do GitHub (ou que mudam para onde o gh aponta) que a sessão do agente nunca herda. */
const DO_GITHUB = /^(GH_.*|GITHUB_TOKEN|GITHUB_ENTERPRISE_TOKEN)$/i;

/**
 * Ambiente do processo do agente: o do daemon com as variáveis da conta, sem nenhuma credencial do GitHub (v0.15:
 * `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN` e todo `GH_*`), com a barreira do push (`negarGithub`) e, com
 * `GH_HOST` inválido e, com `ghLeitura`, o `gh` do Bayeux na frente do PATH, um `GH_CONFIG_DIR` vazio e o endereço e o token da sessão no daemon.
 */
/**
 * Host inválido para o `gh` (v0.15): um gh de verdade que o agente alcance (PATH reordenado pelo shell do usuário) não
 * usa a credencial do github.com do Keychain. O `gh` do Bayeux não repassa o ambiente, então não é afetado.
 */
export const GH_HOST_SEM_CREDENCIAL = 'bayeux-sem-credencial.invalid';

/** O ambiente do daemon com a conta, sem nenhuma variável com credencial do GitHub (chamadas avulsas do Claude Code). */
export function ambienteSemGithub(env: NodeJS.ProcessEnv, conta: OpcoesSessao['ambiente']): Record<string, string> {
  const ambiente = aplicarAmbiente(env, conta);
  for (const nome of Object.keys(ambiente)) if (DO_GITHUB.test(nome)) delete ambiente[nome];
  return ambiente;
}

export function ambienteDaSessao(opts: Pick<OpcoesSessao, 'ambiente' | 'negarGithub' | 'ghLeitura'>, env: NodeJS.ProcessEnv): Record<string, string> {
  const ambiente = ambienteSemGithub(env, opts.ambiente);
  // O push do agente para o GitHub falha mesmo se a leitura do comando deixar passar (o do Bayeux roda no daemon).
  const resultado: Record<string, string> = { ...ambiente, ...(opts.negarGithub ? barreiraDoPush(ambiente) : {}), GH_HOST: GH_HOST_SEM_CREDENCIAL };
  const gh = opts.ghLeitura;
  if (gh) {
    // No Windows a variável chama `Path`: mantém o nome que já existe.
    const nomePath = Object.keys(resultado).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
    const atual = resultado[nomePath];
    resultado[nomePath] = atual ? `${dirname(gh.bin)}${delimiter}${atual}` : dirname(gh.bin);
    resultado.GH_CONFIG_DIR = gh.configVazia;
    resultado.GH_PROMPT_DISABLED = '1';
    resultado.BAYEUX_GH_URL = gh.url;
    resultado.BAYEUX_GH_SESSAO = gh.token;
  }
  return resultado;
}
