import type { Options, PermissionResult, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// O `query` do Agent SDK é trocado por um falso: nenhum Claude Code roda e nenhum token é gasto.
const chamadas: Options[] = [];
vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({
  ...(await original<typeof import('@anthropic-ai/claude-agent-sdk')>()),
  query: ({ options }: { options: Options }) => {
    chamadas.push(options);
    async function* gerar(): AsyncGenerator<SDKMessage> {
      // nada: a vez termina sem mensagens
    }
    return Object.assign(gerar(), { interrupt: () => Promise.resolve() });
  },
}));

const { ClaudeCodeProvider, FakeProvider, MSG_GITHUB_NEGADO, negarEscritaGithub } = await import('../src/index.js');
type OpcoesSessao = import('../src/index.js').OpcoesSessao;
type EventoAgente = import('../src/index.js').EventoAgente;

const bash = (command: string, comProcesso = false) => negarEscritaGithub('Bash', { command }, { comProcesso });

/**
 * Commit, push e PR são sempre do Bayeux (v0.14, D-026): o agente tem negados, sem pergunta, o push, o `gh` que
 * escreve no GitHub e, em tarefa com processo, commit, worktree e branch nova.
 */
describe('negarEscritaGithub', () => {
  it('nega os 12 comandos da lista com a mensagem que aponta as ferramentas do Bayeux', () => {
    const negados = [
      'git push origin HEAD',
      'gh pr create --fill',
      'gh pr edit 12 --title x',
      'gh pr ready 12',
      'gh pr merge 12 --squash',
      'gh pr close 12',
      'gh pr comment 12 --body ok',
      'gh pr review 12 --approve',
      'gh issue edit 3 --add-label bug',
      'gh issue comment 3 --body oi',
      'gh issue close 3',
      'gh issue create --title x --body y',
    ];
    for (const c of negados) expect(bash(c), c).toBe(MSG_GITHUB_NEGADO);
    expect(MSG_GITHUB_NEGADO).toBe(
      'Push, PR e mudanças no GitHub são do Bayeux, depois da aprovação do usuário: use entregar_para_revisao, mover_coluna ou atualizar_campos_issue.',
    );
  });

  it('nega gh api com método de escrita ou mutation no graphql', () => {
    for (const c of [
      'gh api -X POST repos/x/y/issues/1/comments -f body=oi',
      'gh api --method PATCH repos/x/y/pulls/2 -f draft=false',
      'gh api repos/x/y/pulls/2 --method=PUT',
      'gh api -XDELETE repos/x/y/issues/1/labels/bug',
      "gh api graphql -f query='mutation{markPullRequestReadyForReview(input:{pullRequestId:\"x\"}){clientMutationId}}'",
    ]) {
      expect(bash(c), c).toBe(MSG_GITHUB_NEGADO);
    }
  });

  it('deixa passar leitura: git status, gh pr view, gh api GET e gh issue view', () => {
    for (const c of ['git status', 'git diff HEAD', 'gh pr view 12', 'gh api repos/x/y', 'gh issue view 3', "gh api graphql -f query='query{viewer{login}}'"]) {
      expect(bash(c), c).toBeNull();
    }
  });

  it('olha cada parte do comando (&&, ;, |) e também o prefixo', () => {
    expect(bash('echo ok && git push')).toBe(MSG_GITHUB_NEGADO);
    expect(bash('pnpm test; git push -u origin bayeux/x')).toBe(MSG_GITHUB_NEGADO);
    expect(bash('echo x | gh pr comment 3 -F -')).toBe(MSG_GITHUB_NEGADO);
    expect(bash('GIT_TRACE=1 git -C /tmp/repo push')).toBe(MSG_GITHUB_NEGADO);
    expect(bash('/usr/bin/git push')).toBe(MSG_GITHUB_NEGADO);
    expect(bash("bash -c 'git push origin HEAD'")).toBe(MSG_GITHUB_NEGADO);
    expect(bash('git status && git log -1')).toBeNull();
  });

  it('com processo, nega também commit, worktree add e branch nova; sem processo, deixa', () => {
    for (const c of ['git commit -m x', 'git worktree add ../outro', 'git checkout -b feat/x', 'git switch -c feat/x']) {
      expect(bash(c, true), c).toBe(MSG_GITHUB_NEGADO);
      expect(bash(c, false), c).toBeNull();
    }
    expect(bash('git checkout main', true)).toBeNull();
    expect(bash('git worktree list', true)).toBeNull();
  });

  it('só olha comandos de terminal', () => {
    expect(negarEscritaGithub('Write', { file_path: 'git push' }, { comProcesso: true })).toBeNull();
    expect(negarEscritaGithub('Bash', {}, { comProcesso: true })).toBeNull();
  });
});

describe('a negação no provedor', () => {
  let pasta: string;
  beforeEach(async () => {
    chamadas.length = 0;
    pasta = await mkdtemp(join(tmpdir(), 'bayeux-negado-'));
  });
  afterEach(() => rm(pasta, { recursive: true, force: true }));

  const opcoes = (extra: Partial<OpcoesSessao> = {}): OpcoesSessao => ({
    cwd: pasta,
    pastaTarefa: '.',
    modo: 'perguntar',
    promptSistema: '',
    ferramentas: [],
    regrasPermissao: [],
    ...extra,
  });

  it('Claude Code: canUseTool nega sem perguntar e o gancho PreToolUse nega em todo modo', async () => {
    const p = new ClaudeCodeProvider();
    const { id } = await p.iniciarSessao(opcoes({ negarGithub: { comProcesso: false }, regrasPermissao: [{ ferramenta: 'Bash', conteudo: 'git:*' }] }));
    const eventos: EventoAgente[] = [];
    for await (const e of p.enviar(id, 'oi')) eventos.push(e);
    const o = chamadas[0]!;
    const sinal = new AbortController().signal;
    const r = (await o.canUseTool!('Bash', { command: 'git push origin HEAD' }, { signal: sinal, toolUseID: 't1' } as never)) as PermissionResult;
    expect(r).toEqual({ behavior: 'deny', message: MSG_GITHUB_NEGADO });
    // Nenhuma pergunta de permissão saiu.
    expect(eventos.some((e) => e.tipo === 'pergunta')).toBe(false);
    const gancho = o.hooks!.PreToolUse![0]!.hooks[0]!;
    const d = (await gancho({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'gh pr create --fill' } } as never, undefined, { signal: sinal })) as {
      hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string };
    };
    expect(d.hookSpecificOutput).toMatchObject({ permissionDecision: 'deny', permissionDecisionReason: MSG_GITHUB_NEGADO });
    const livre = (await gancho({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git status' } } as never, undefined, { signal: sinal })) as Record<string, unknown>;
    expect(livre).toEqual({});
  });

  it('FakeProvider: o passo de permissão com git push vira aviso de negado, sem pergunta', async () => {
    const p = new FakeProvider({
      inicial: [
        { tipo: 'permissao', comando: 'git push origin HEAD' },
        { tipo: 'permissao', comando: "gh api graphql -f query='mutation{x}'" },
      ],
      seguinte: [],
    });
    // Mesmo no modo "auto" (que aprovaria sozinho) e com regra lembrada.
    const { id } = await p.iniciarSessao(opcoes({ modo: 'auto', negarGithub: { comProcesso: false } }));
    const eventos: EventoAgente[] = [];
    for await (const e of p.enviar(id, 'x')) eventos.push(e);
    expect(eventos.some((e) => e.tipo === 'pergunta')).toBe(false);
    const fins = eventos.filter((e): e is Extract<EventoAgente, { tipo: 'ferramenta-fim' }> => e.tipo === 'ferramenta-fim');
    expect(fins).toHaveLength(2);
    for (const f of fins) expect(f).toMatchObject({ erro: true, saida: MSG_GITHUB_NEGADO });
  });
});
