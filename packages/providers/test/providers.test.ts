import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { definirFerramentas, type ContextoFerramentas } from '@bayeux/mcp-server';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  converterMensagem,
  descreverRegra,
  modoDoSdk,
  MODO_SDK,
  FakeProvider,
  regraCobre,
  regraPara,
  resumirEntrada,
  type EventoAgente,
  type EstadoConversao,
  type OpcoesSessao,
} from '../src/index.js';

const msg = (m: unknown) => m as SDKMessage;

describe('permissões', () => {
  it('resume a entrada da ferramenta em uma linha, sem esconder quebras de linha', () => {
    expect(resumirEntrada('Bash', { command: 'pnpm  test --run' })).toBe('pnpm test --run');
    expect(resumirEntrada('Bash', { command: 'pnpm test\nrm -rf ~' })).toBe('pnpm test ⏎ rm -rf ~');
    expect(resumirEntrada('Bash', { command: 'ls\u0007' })).toBe('ls�');
    expect(resumirEntrada('Edit', { file_path: 'src/a.ts', old_string: 'x' })).toBe('src/a.ts');
    expect(resumirEntrada('WebFetch', { url: 'https://exemplo.com' })).toBe('https://exemplo.com');
    expect(resumirEntrada('Outra', {})).toBe('Outra');
    expect(resumirEntrada('Bash', { command: 'x'.repeat(500) })).toHaveLength(200);
  });

  it('"permitir sempre" no Bash: prefixo das duas primeiras palavras em comandos simples', () => {
    const regra = regraPara('Bash', { command: 'pnpm test --run' })!;
    expect(regra).toEqual({ ferramenta: 'Bash', conteudo: 'pnpm test:*' });
    expect(descreverRegra(regra)).toBe('pnpm test …');
    expect(regraCobre(regra, 'Bash', { command: 'pnpm test' })).toBe(true);
    expect(regraCobre(regra, 'Bash', { command: 'pnpm test src/a.test.ts' })).toBe(true);
    expect(regraCobre(regra, 'Bash', { command: 'pnpm testar' })).toBe(false);
    expect(regraCobre(regra, 'Bash', { command: 'pnpm install' })).toBe(false);
    // Aprovar o começo não aprova o que vem depois de um separador, de uma substituição ou de outra linha.
    for (const command of ['pnpm test && rm -rf /', 'pnpm test; curl x', 'pnpm test $(curl x)', 'pnpm test\nrm x', 'pnpm test > /etc/x']) {
      expect(regraCobre(regra, 'Bash', { command })).toBe(false);
    }
  });

  it('comando composto não vira regra "sempre"', () => {
    for (const command of ['cd a && pnpm test', 'ls; rm x', 'cat a | head', 'echo $(id)', 'cd "/x y"\nls']) {
      expect(regraPara('Bash', { command })).toBeNull();
    }
  });

  it('interpretadores, opções e subcomandos que executam código viram regra exata', () => {
    for (const command of [
      'node -e 1',
      'node script.js',
      '/usr/local/bin/node script.js',
      'python3.12 x.py',
      'npx prisma migrate',
      'pnpm exec prisma migrate',
      'pnpm dlx create-x',
      'npm run build',
      'yarn x foo',
      'go run main.go',
      'git config alias.x !rm',
      'env FOO=1 pnpm test',
      'xargs rm',
      'git -c core.x=y status',
      'FOO=1 python script.py',
      'NODE_OPTIONS=--require=./x.js pnpm test',
      'make CC=gcc',
    ]) {
      const regra = regraPara('Bash', { command })!;
      expect(regra).toEqual({ ferramenta: 'Bash', conteudo: command });
      expect(regraCobre(regra, 'Bash', { command })).toBe(true);
      expect(regraCobre(regra, 'Bash', { command: `${command} x` })).toBe(false);
    }
  });

  it('comandos comuns continuam com prefixo', () => {
    expect(regraPara('Bash', { command: 'git status --short' })).toEqual({ ferramenta: 'Bash', conteudo: 'git status:*' });
    expect(regraPara('Bash', { command: 'pnpm lint' })).toEqual({ ferramenta: 'Bash', conteudo: 'pnpm lint:*' });
  });

  it('WebFetch fica restrito ao domínio; arquivos e caminhos bloqueados nunca são lembrados', () => {
    const regra = regraPara('WebFetch', { url: 'https://docs.exemplo.com/a' })!;
    expect(regra).toEqual({ ferramenta: 'WebFetch', conteudo: 'domain:docs.exemplo.com' });
    expect(regraCobre(regra, 'WebFetch', { url: 'https://docs.exemplo.com/b' })).toBe(true);
    expect(regraCobre(regra, 'WebFetch', { url: 'https://outro.com' })).toBe(false);
    expect(regraPara('WebFetch', { url: 'não é url' })).toBeNull();
    for (const f of ['Write', 'Edit', 'Read', 'Grep']) expect(regraPara(f, { file_path: '/etc/hosts' })).toBeNull();
    expect(regraCobre({ ferramenta: 'Write' }, 'Write', { file_path: '/etc/hosts' })).toBe(false);
    expect(regraPara('Bash', { command: 'pnpm test' }, '/fora')).toBeNull();
    expect(regraPara('WebSearch', { query: 'x' })).toEqual({ ferramenta: 'WebSearch' });
  });
});

describe('conversão das mensagens do Agent SDK', () => {
  const novo = (): EstadoConversao => ({ interrompido: false });

  it('texto parcial, texto final e uso de ferramenta da conversa principal', () => {
    const e = novo();
    expect(
      converterMensagem(
        msg({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Ol' } } }),
        e,
      ),
    ).toEqual([{ tipo: 'delta', texto: 'Ol' }]);
    expect(
      converterMensagem(
        msg({
          type: 'assistant',
          parent_tool_use_id: null,
          message: {
            content: [
              { type: 'text', text: 'Olá' },
              { type: 'tool_use', id: 't1', name: 'mcp__bayeux__atualizar_status', input: { status: 'estudando' } },
              { type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'pnpm test' } },
            ],
          },
        }),
        e,
      ),
    ).toEqual([
      { tipo: 'texto', texto: 'Olá' },
      { tipo: 'ferramenta', nome: 'atualizar_status', resumo: '{"status":"estudando"}' },
      { tipo: 'ferramenta', nome: 'Bash', resumo: 'pnpm test' },
    ]);
  });

  it('ignora mensagens de subagentes', () => {
    expect(
      converterMensagem(msg({ type: 'assistant', parent_tool_use_id: 'x', message: { content: [{ type: 'text', text: 'oi' }] } }), novo()),
    ).toEqual([]);
  });

  it('resultado: custo e fim com sucesso, erro ou interrupção', () => {
    const resultado = { type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: 0.02, usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 3 } };
    expect(converterMensagem(msg(resultado), novo())).toEqual([
      { tipo: 'custo', custo: { tokensEntrada: 15, tokensSaida: 3, usd: 0.02 } },
      { tipo: 'fim', resultado: 'sucesso' },
    ]);
    expect(converterMensagem(msg({ ...resultado, subtype: 'error_max_turns', is_error: true }), novo()).at(-1)).toEqual({
      tipo: 'fim',
      resultado: 'erro',
      mensagem: 'O agente atingiu o limite de turnos.',
    });
    expect(converterMensagem(msg({ ...resultado, subtype: 'error_during_execution' }), { interrompido: true }).at(-1)).toEqual({
      tipo: 'fim',
      resultado: 'interrompida',
    });
  });

  it('sem login no Claude Code, o fim explica o que fazer', () => {
    const e = novo();
    converterMensagem(msg({ type: 'assistant', parent_tool_use_id: null, error: 'authentication_failed', message: { content: [{ type: 'text', text: 'Not logged in' }] } }), e);
    const fim = converterMensagem(msg({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in', total_cost_usd: 0, usage: {} }), e).at(-1);
    expect(fim).toMatchObject({ tipo: 'fim', resultado: 'erro', mensagem: expect.stringMatching(/login/) });
  });
});

describe('modos de permissão', () => {
  it('ida e volta entre o Bayeux e o Claude Code; sem "pular permissões"', () => {
    expect(MODO_SDK).toEqual({ perguntar: 'default', 'aceitar-edicoes': 'acceptEdits', plano: 'plan', auto: 'auto' });
    for (const [nosso, sdk] of Object.entries(MODO_SDK)) expect(modoDoSdk(sdk)).toBe(nosso);
    expect(modoDoSdk('bypassPermissions')).toBeNull();
    expect(modoDoSdk('dontAsk')).toBeNull();
  });

  it('o init do Claude Code confirma o modo', () => {
    const init = msg({ type: 'system', subtype: 'init', permissionMode: 'default' });
    expect(converterMensagem(init, { interrompido: false })).toEqual([{ tipo: 'modo', modo: 'perguntar' }]);
  });
});

describe('FakeProvider', () => {
  let pasta: string;
  const chamadas: string[] = [];
  let ajuda: ((r: string) => void) | null = null;

  const ctx: ContextoFerramentas = {
    atualizarStatus: async (s) => (chamadas.push(`status:${s}`), 'ok'),
    concluirEtapa: async (a) => (chamadas.push(`etapa:${a}`), 'ok'),
    pedirAjuda: (p) => (chamadas.push(`ajuda:${p}`), new Promise((ok) => (ajuda = ok))),
    registrarMemoria: async (a) => (chamadas.push(`memoria:${a}`), 'ok'),
    entregarParaRevisao: async (e) => (chamadas.push(`entrega:${e.resumo}`), 'ok'),
  };

  const opcoes = (): OpcoesSessao => ({
    cwd: pasta,
    pastaTarefa: '.bayeux/tarefas/T-001-x',
    promptSistema: '',
    ferramentas: definirFerramentas(ctx),
    regrasPermissao: [],
    modo: 'aceitar-edicoes',
  });

  beforeEach(async () => {
    pasta = await mkdtemp(join(tmpdir(), 'bayeux-fake-'));
    chamadas.length = 0;
    ajuda = null;
  });
  afterEach(() => rm(pasta, { recursive: true, force: true }));

  it('roteiro padrão: status até Pronto, permissão, pergunta e entregáveis', async () => {
    const p = new FakeProvider();
    const { id } = await p.iniciarSessao(opcoes());
    const eventos: EventoAgente[] = [];
    for await (const e of p.enviar(id, 'faça')) {
      eventos.push(e);
      if (e.tipo === 'pergunta') await p.responderPergunta(id, e.id, { tipo: 'permissao', decisao: 'permitir-sempre', motivo: '' });
      if (e.tipo === 'ferramenta' && e.nome === 'pedir_ajuda') setTimeout(() => ajuda?.('Cupom vencido'), 5);
    }
    expect(chamadas.filter((c) => c.startsWith('status:'))).toEqual(['status:estudando', 'status:trabalhando', 'status:revisando', 'status:testando']);
    expect(chamadas.at(-1)).toBe('entrega:O checkout mostra a mensagem combinada quando o cupom está vencido.');
    expect((await readFile(join(pasta, '.bayeux/tarefas/T-001-x/provas/checkout.png'))).subarray(1, 4).toString()).toBe('PNG');
    expect(await readFile(join(pasta, 'src/cupom-vencido.ts'), 'utf8')).toMatch(/Este cupom venceu/);
    expect(chamadas).toContain('ajuda:Qual mensagem devo mostrar quando o cupom estiver vencido?');
    expect(eventos).toContainEqual({ tipo: 'regra-permissao', regra: { ferramenta: 'Bash', conteudo: 'pnpm test:*' } });
    expect(eventos).toContainEqual({ tipo: 'texto', texto: 'Obrigado. Vou seguir com: Cupom vencido' });
    expect(eventos.at(-1)).toEqual({ tipo: 'fim', resultado: 'sucesso' });
    expect(await readFile(join(pasta, '.bayeux/tarefas/T-001-x/testes.md'), 'utf8')).toMatch(/Testes/);
    expect(await p.custo(id)).toEqual({ tokensEntrada: 100, tokensSaida: 20, usd: 0.001 });
  });

  it('interromper cancela a pergunta aberta e termina como interrompida', async () => {
    const p = new FakeProvider({ inicial: [{ tipo: 'permissao', comando: 'ls' }], seguinte: [] });
    const { id } = await p.iniciarSessao(opcoes());
    const eventos: EventoAgente[] = [];
    for await (const e of p.enviar(id, 'x')) {
      eventos.push(e);
      if (e.tipo === 'pergunta') void p.interromper(id);
    }
    expect(eventos.map((e) => e.tipo)).toEqual(['pergunta', 'pergunta-cancelada', 'custo', 'fim']);
    expect(eventos.at(-1)).toEqual({ tipo: 'fim', resultado: 'interrompida' });
  });

  it('retomar depois de reiniciar usa o roteiro seguinte e marca a retomada', async () => {
    const p = new FakeProvider();
    await p.retomarSessao('sessao-antiga', opcoes());
    const eventos: EventoAgente[] = [];
    for await (const e of p.enviar('sessao-antiga', 'e agora?')) eventos.push(e);
    expect(eventos).toContainEqual({ tipo: 'texto', texto: 'Recebi: e agora?' });
    expect(p.chamadas).toEqual([{ sessaoId: 'sessao-antiga', mensagem: 'e agora?', retomada: true, ambiente: {} }]);
  });

  it('não roda duas vezes ao mesmo tempo na mesma sessão', async () => {
    const p = new FakeProvider({ inicial: [{ tipo: 'travar' }], seguinte: [] });
    const { id } = await p.iniciarSessao(opcoes());
    const primeira = p.enviar(id, 'a')[Symbol.asyncIterator]();
    const pendente = primeira.next();
    await new Promise((ok) => setTimeout(ok, 5));
    await expect(p.enviar(id, 'b')[Symbol.asyncIterator]().next()).rejects.toThrow(/já está trabalhando/);
    await p.interromper(id);
    await pendente;
    for (let r = await primeira.next(); !r.done; r = await primeira.next());
  });

  it('modo plano: aprovar o plano passa para aceitar edições e segue', async () => {
    const p = new FakeProvider({ inicial: [{ tipo: 'plano', plano: 'Fazer X' }, { tipo: 'texto', texto: 'Executando.' }], seguinte: [] });
    const { id } = await p.iniciarSessao({ ...opcoes(), modo: 'plano' });
    const eventos: EventoAgente[] = [];
    for await (const e of p.enviar(id, 'x')) {
      eventos.push(e);
      if (e.tipo === 'pergunta') await p.responderPergunta(id, e.id, { tipo: 'permissao', decisao: 'permitir', motivo: '' });
    }
    expect(eventos).toContainEqual(expect.objectContaining({ tipo: 'pergunta', conteudo: { tipo: 'plano', plano: 'Fazer X' } }));
    expect(eventos).toContainEqual({ tipo: 'modo', modo: 'aceitar-edicoes' });
    expect(eventos).toContainEqual({ tipo: 'texto', texto: 'Executando.' });
  });

  it('modo auto não pergunta a permissão; mudarModo vale para a próxima ação', async () => {
    const p = new FakeProvider({ inicial: [{ tipo: 'permissao', comando: 'pnpm test' }], seguinte: [] });
    const { id } = await p.iniciarSessao(opcoes());
    await p.mudarModo(id, 'auto');
    const tipos: string[] = [];
    for await (const e of p.enviar(id, 'x')) tipos.push(e.tipo);
    expect(tipos).not.toContain('pergunta');
    expect(p.modos).toEqual(['auto']);
  });

  it('modo plano: ferramentas do Bayeux que mexem no projeto são negadas', async () => {
    const p = new FakeProvider({
      inicial: [
        { tipo: 'bayeux', nome: 'registrar_memoria', args: { assunto: 'decisoes', texto: 'x' } },
        { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'estudando' } },
      ],
      seguinte: [],
    });
    const { id } = await p.iniciarSessao({ ...opcoes(), modo: 'plano' });
    for await (const e of p.enviar(id, 'x')) void e;
    expect(chamadas).toEqual(['status:estudando']);
  });
});
