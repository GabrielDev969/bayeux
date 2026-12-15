import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// O `query` do Agent SDK é trocado por um falso: nenhum Claude Code roda e nenhum token é gasto.
const chamadas: Options[] = [];
let respostas: SDKMessage[] = [];
let falha: Error | null = null;
vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({
  ...(await original<typeof import('@anthropic-ai/claude-agent-sdk')>()),
  query: ({ options }: { options: Options }) => {
    chamadas.push(options);
    async function* gerar() {
      if (falha) throw falha;
      for (const m of respostas) yield m;
    }
    return Object.assign(gerar(), { interrupt: () => Promise.resolve() });
  },
}));

const {
  ClaudeCodeProvider,
  MSG_SEM_ISOLAMENTO,
  comandosForaDoIsolamento,
  faltaIsolamento,
  regraLembradaLibera,
  rodaForaDoIsolamento,
} = await import('../src/index.js');
type OpcoesSessao = import('../src/index.js').OpcoesSessao;
type EventoAgente = import('../src/index.js').EventoAgente;

let tmp: string;
let eu: string;
let vizinho: string;
let ligado: string;
/** Pasta do Claude Code dos testes (`CLAUDE_CONFIG_DIR`): nunca o ~/.claude real. */
let pastaClaude: string;
let gerenciado: string;

beforeEach(async () => {
  chamadas.length = 0;
  respostas = [];
  falha = null;
  tmp = await realpath(await mkdtemp(join(tmpdir(), 'bayeux iso ')));
  eu = join(tmp, 'Wave Front');
  vizinho = join(tmp, 'Painel Wave', 'wave-backend-next');
  await mkdir(eu, { recursive: true });
  await mkdir(vizinho, { recursive: true });
  // O vizinho chega por um link: o caminho dado e o real entram na negação de escrita.
  ligado = join(tmp, 'atalho do vizinho');
  await symlink(vizinho, ligado);
  pastaClaude = join(tmp, 'claude home');
  await mkdir(pastaClaude, { recursive: true });
  // Configurações gerenciadas da máquina: nunca as reais.
  gerenciado = join(tmp, 'managed-settings.json');
  process.env.BAYEUX_CLAUDE_GERENCIADO = gerenciado;
});
afterEach(async () => {
  delete process.env.BAYEUX_CLAUDE_GERENCIADO;
  await rm(tmp, { recursive: true, force: true });
});

function opcoes(extra: Partial<OpcoesSessao> = {}): OpcoesSessao {
  return {
    cwd: eu,
    pastaTarefa: '.',
    modo: 'perguntar',
    promptSistema: '',
    ferramentas: [],
    regrasPermissao: [],
    ambiente: { CLAUDE_CONFIG_DIR: pastaClaude },
    ...extra,
  };
}

async function rodar(o: OpcoesSessao): Promise<EventoAgente[]> {
  const p = new ClaudeCodeProvider();
  const { id } = await p.iniciarSessao(o);
  const eventos: EventoAgente[] = [];
  for await (const e of p.enviar(id, 'oi')) eventos.push(e);
  return eventos;
}

function resultadoDeErro(extra: Record<string, unknown>): SDKMessage {
  return {
    type: 'result',
    subtype: 'error_during_execution',
    duration_ms: 0,
    duration_api_ms: 0,
    is_error: true,
    num_turns: 0,
    stop_reason: null,
    total_cost_usd: 0,
    usage: {
      input_tokens: 0,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
    modelUsage: {},
    permission_denials: [],
    errors: [],
    uuid: '00000000-0000-0000-0000-000000000000',
    session_id: 's',
    ...extra,
  } as unknown as SDKMessage;
}

describe('isolamento do sistema com vizinhos só para leitura', () => {
  it('liga o sandbox com a escrita negada nos vizinhos (dado e real, com espaço) e sem saída do isolamento', async () => {
    respostas = [resultadoDeErro({ subtype: 'error_max_turns' })];
    await rodar(opcoes({ vizinhosSomenteLeitura: [ligado] }));
    const o = chamadas[0]!;
    expect(o.sandbox).toEqual({
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: false,
      allowUnsandboxedCommands: false,
      allowAppleEvents: false,
      allowNestedUserNamespaces: false,
      enableWeakerNestedSandbox: false,
      filesystem: { denyWrite: [ligado, vizinho] },
    });
    expect(o.env?.CLAUDE_CODE_STARTUP_FAILURE_RESULTS).toBe('1');
    // A camada a mais continua: gancho e regras de leitura/negação.
    expect(o.hooks?.PreToolUse).toHaveLength(1);
    expect(JSON.stringify(o.settings)).toContain(`Edit(/${vizinho}/**)`);
  });

  it('sessão sem vizinhos (um repositório ou workspace) não recebe sandbox nem gancho', async () => {
    respostas = [resultadoDeErro({ subtype: 'error_max_turns' })];
    await rodar(opcoes());
    await rodar(opcoes({ vizinhosSomenteLeitura: [], diretoriosAdicionais: [vizinho] }));
    for (const o of chamadas) {
      expect(o).not.toHaveProperty('sandbox');
      expect(o).not.toHaveProperty('hooks');
      expect(o.env).not.toHaveProperty('CLAUDE_CODE_STARTUP_FAILURE_RESULTS');
    }
  });

  it('sem isolamento disponível, a conversa termina com erro claro (resultado de partida)', async () => {
    respostas = [
      resultadoDeErro({
        startup_failure_reason: 'sandbox_required_unavailable',
        errors: ['Error: sandbox required but unavailable: bubblewrap (bwrap) not installed'],
      }),
    ];
    const eventos = await rodar(opcoes({ vizinhosSomenteLeitura: [vizinho] }));
    expect(eventos.at(-1)).toEqual({
      tipo: 'fim',
      resultado: 'erro',
      mensagem: MSG_SEM_ISOLAMENTO,
    });
    expect(MSG_SEM_ISOLAMENTO).toContain(
      'O modo vizinhos só leitura precisa do isolamento do sistema',
    );
  });

  it('sem isolamento disponível, também quando o processo só sai com o texto da falha', async () => {
    falha = new Error(
      'Claude Code process exited with code 1: Refusing to start without a working sandbox (see sandbox.failIfUnavailable).',
    );
    const eventos = await rodar(opcoes({ vizinhosSomenteLeitura: [vizinho] }));
    expect(eventos.at(-1)).toEqual({
      tipo: 'fim',
      resultado: 'erro',
      mensagem: MSG_SEM_ISOLAMENTO,
    });
  });

  it('comando de sandbox.excludedCommands do usuário (roda fora do isolamento) sempre pergunta', async () => {
    await writeFile(
      join(pastaClaude, 'settings.json'),
      JSON.stringify({ sandbox: { excludedCommands: ['docker:*', 'npm run *'] } }),
    );
    respostas = [resultadoDeErro({ subtype: 'error_max_turns' })];
    await rodar(
      opcoes({
        vizinhosSomenteLeitura: [vizinho],
        regrasPermissao: [{ ferramenta: 'Bash', conteudo: 'docker:*' }],
      }),
    );
    const gancho = chamadas[0]!.hooks!.PreToolUse![0]!.hooks[0]!;
    const decidir = async (command: string) => {
      const r = (await gancho(
        { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } } as never,
        undefined,
        {
          signal: new AbortController().signal,
        },
      )) as { hookSpecificOutput?: { permissionDecision?: string } };
      return r.hookSpecificOutput?.permissionDecision ?? null;
    };
    expect(await decidir('docker compose up')).toBe('ask');
    expect(await decidir('pnpm test && npm run build')).toBe('ask');
    expect(await decidir('npm test')).toBe('ask');
    // Com excludedCommands em alguma camada, todo Bash pergunta (o Claude Code pode casar de outro jeito).
    expect(await decidir('git status')).toBe('ask');
    expect(rodaForaDoIsolamento('docker ps', ['docker'])).toBe(true);
    expect(rodaForaDoIsolamento('ls', ['docker:*'])).toBe(false);
    expect(rodaForaDoIsolamento('ls', ['*'])).toBe(true);
    expect(
      regraLembradaLibera(
        [{ ferramenta: 'Bash', conteudo: 'docker:*' }],
        'Bash',
        { command: 'docker ps' },
        { pastas: [vizinho], cwd: eu, foraDoIsolamento: ['docker'] },
      ),
    ).toBe(false);
  });

  it('sem settings.json do usuário, nenhum comando fica fora do isolamento', () => {
    expect(comandosForaDoIsolamento(pastaClaude)).toEqual([]);
  });

  it('excludedCommands vem de todas as camadas: usuário, gerenciada e do projeto', async () => {
    await writeFile(join(pastaClaude, 'settings.json'), JSON.stringify({ sandbox: { excludedCommands: ['docker'] } }));
    await writeFile(gerenciado, JSON.stringify({ sandbox: { excludedCommands: ['kubectl:*'] } }));
    await mkdir(join(eu, '.claude'), { recursive: true });
    await writeFile(join(eu, '.claude', 'settings.json'), JSON.stringify({ sandbox: { excludedCommands: ['make'] } }));
    await writeFile(join(eu, '.claude', 'settings.local.json'), JSON.stringify({ sandbox: { excludedCommands: ['terraform'] } }));
    expect(comandosForaDoIsolamento(pastaClaude, { cwd: eu }).sort()).toEqual(['docker', 'kubectl:*', 'make', 'terraform']);
    // JSON inválido numa camada não derruba as outras.
    await writeFile(join(eu, '.claude', 'settings.json'), '{ quebrado');
    expect(comandosForaDoIsolamento(pastaClaude, { cwd: eu }).sort()).toEqual(['docker', 'kubectl:*', 'terraform']);
  });

  it('só a camada gerenciada ou a do projeto com excludedCommands: todo Bash da sessão com vizinhos pergunta', async () => {
    for (const camada of ['gerenciada', 'projeto'] as const) {
      chamadas.length = 0;
      await rm(gerenciado, { force: true });
      await rm(join(eu, '.claude'), { recursive: true, force: true });
      if (camada === 'gerenciada') await writeFile(gerenciado, JSON.stringify({ sandbox: { excludedCommands: ['docker'] } }));
      else {
        await mkdir(join(eu, '.claude'), { recursive: true });
        await writeFile(join(eu, '.claude', 'settings.local.json'), JSON.stringify({ sandbox: { excludedCommands: ['docker'] } }));
      }
      respostas = [resultadoDeErro({ subtype: 'error_max_turns' })];
      await rodar(opcoes({ vizinhosSomenteLeitura: [vizinho], regrasPermissao: [{ ferramenta: 'Bash', conteudo: 'git:*' }] }));
      const gancho = chamadas[0]!.hooks!.PreToolUse![0]!.hooks[0]!;
      const r = (await gancho({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git status' } } as never, undefined, {
        signal: new AbortController().signal,
      })) as { hookSpecificOutput?: { permissionDecision?: string } };
      expect(r.hookSpecificOutput?.permissionDecision, camada).toBe('ask');
    }
  });

  it('o casamento de excludedCommands acha o programa com variáveis, agrupamento e caminho', () => {
    const lista = ['docker:*'];
    expect(rodaForaDoIsolamento('FOO=1 docker ps', lista)).toBe(true);
    expect(rodaForaDoIsolamento('FOO="a b" BAR=2 docker ps', lista)).toBe(true);
    expect(rodaForaDoIsolamento('(docker ps)', lista)).toBe(true);
    expect(rodaForaDoIsolamento('{ docker ps; }', lista)).toBe(true);
    expect(rodaForaDoIsolamento('/usr/local/bin/docker ps', lista)).toBe(true);
    expect(rodaForaDoIsolamento('"/opt/my bin/docker" ps', lista)).toBe(true);
    expect(rodaForaDoIsolamento('git status && /usr/bin/docker compose up', lista)).toBe(true);
    expect(rodaForaDoIsolamento('git status', lista)).toBe(false);
    expect(rodaForaDoIsolamento('echo docker', lista)).toBe(false);
    expect(rodaForaDoIsolamento('npm run build', ['npm run *'])).toBe(true);
    expect(rodaForaDoIsolamento('X=1 /usr/bin/npm run build', ['npm run *'])).toBe(true);
    // Trecho que não dá para ler com segurança: pergunta.
    expect(rodaForaDoIsolamento('echo "a; b', lista)).toBe(true);
    expect(rodaForaDoIsolamento('echo $(whoami)', lista)).toBe(true);
  });

  it('reconhece só a falha do isolamento', () => {
    expect(faltaIsolamento({ startup_failure_reason: 'sandbox_required_unavailable' })).toBe(true);
    expect(
      faltaIsolamento({ startup_failure_reason: 'cwd_unavailable', errors: ['pasta sumiu'] }),
    ).toBe(false);
    expect(faltaIsolamento({ errors: ['O agente atingiu o limite de turnos.'] })).toBe(false);
    expect(faltaIsolamento('Error: sandbox required but unavailable: unsupported platform')).toBe(
      true,
    );
  });
});
