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
  janelasDoEvento,
  regraCobre,
  regraPara,
  respostaDoBay,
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
      { tipo: 'ferramenta', id: 't1', nome: 'atualizar_status', resumo: '{"status":"estudando"}' },
      { tipo: 'ferramenta', id: 't2', nome: 'Bash', resumo: 'pnpm test' },
    ]);
  });

  it('resultado da ferramenta (fim da saída, sem escapes) e tarefas em segundo plano', () => {
    const e = novo();
    const longa = `${'x'.repeat(5000)}\u001b[32mFIM\u001b[0m`;
    expect(
      converterMensagem(
        msg({
          type: 'user',
          parent_tool_use_id: null,
          message: {
            role: 'user',
            content: [
              { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: longa }] },
              { type: 'tool_result', tool_use_id: 't3', is_error: true, content: 'comando não encontrado' },
            ],
          },
        }),
        e,
      ),
    ).toEqual([
      { tipo: 'ferramenta-fim', id: 't2', erro: false, saida: expect.stringMatching(/^…x+FIM$/) },
      { tipo: 'ferramenta-fim', id: 't3', erro: true, saida: 'comando não encontrado' },
    ]);
    const [fim] = converterMensagem(
      msg({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: longa }] } }),
      e,
    );
    expect(fim?.tipo === 'ferramenta-fim' && fim.saida.length).toBe(4001);
    // Resultados de subagentes ficam de fora.
    expect(
      converterMensagem(msg({ type: 'user', parent_tool_use_id: 'x', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'y', content: 'ok' }] } }), e),
    ).toEqual([]);
    expect(
      converterMensagem(
        msg({
          type: 'system',
          subtype: 'background_tasks_changed',
          tasks: [
            { task_id: 'b1', task_type: 'local_bash', description: 'pnpm dev' },
            { task_id: 'b2', task_type: 'monitor', description: 'observador', ambient: true },
          ],
        }),
        e,
      ),
    ).toEqual([{ tipo: 'fundo', tarefas: [{ id: 'b1', tipo: 'local_bash', descricao: 'pnpm dev' }] }]);
  });

  it('ignora mensagens de subagentes', () => {
    expect(
      converterMensagem(msg({ type: 'assistant', parent_tool_use_id: 'x', message: { content: [{ type: 'text', text: 'oi' }] } }), novo()),
    ).toEqual([]);
  });

  it('resultado: uso e fim com sucesso, erro ou interrupção', () => {
    const resultado = { type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: 0.02, usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 3 } };
    expect(converterMensagem(msg(resultado), novo())).toEqual([
      {
        tipo: 'uso',
        uso: [{ modelo: 'desconhecido', tokensEntrada: 10, tokensSaida: 3, tokensCacheLido: 5, tokensCacheCriado: 0, usd: 0.02, estimado: true }],
        acumulado: { desconhecido: { tokensEntrada: 10, tokensSaida: 3, tokensCacheLido: 5, tokensCacheCriado: 0, usd: 0.02 } },
      },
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

  it('uso acumulado do Agent SDK vira a diferença de cada vez, por modelo', () => {
    const resultado = (sonnet: number, haiku: number) =>
      msg({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'ok',
        total_cost_usd: sonnet + haiku,
        usage: {},
        modelUsage: {
          'claude-sonnet': { inputTokens: sonnet * 1000, outputTokens: 10, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: sonnet },
          ...(haiku ? { 'claude-haiku': { inputTokens: 50, outputTokens: 5, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: haiku, costBasis: 'unknown' } } : {}),
        },
      });
    const usoDe = (eventos: EventoAgente[]) => eventos.find((e) => e.tipo === 'uso')!;

    // Primeira vez: tudo conta.
    const e1 = novo();
    const v1 = usoDe(converterMensagem(resultado(0.1, 0), e1));
    expect(v1).toMatchObject({ uso: [{ modelo: 'claude-sonnet', usd: 0.1, tokensEntrada: 100, estimado: false }] });

    // Sessão retomada: o primeiro result já traz o total das vezes anteriores; só a diferença conta.
    const e2: EstadoConversao = { interrompido: false, usoAnterior: v1.tipo === 'uso' ? v1.acumulado : {} };
    const v2 = usoDe(converterMensagem(resultado(0.25, 0.01), e2));
    expect(v2.tipo === 'uso' && v2.uso).toEqual([
      { modelo: 'claude-sonnet', tokensEntrada: 150, tokensSaida: 0, tokensCacheLido: 0, tokensCacheCriado: 0, usd: expect.closeTo(0.15) as number, estimado: false },
      { modelo: 'claude-haiku', tokensEntrada: 50, tokensSaida: 5, tokensCacheLido: 0, tokensCacheCriado: 0, usd: 0.01, estimado: true },
    ]);

    // Resultado zerado (falha na partida) não apaga o acumulado; total menor (sessão recomeçou) conta inteiro.
    const zerado = usoDe(converterMensagem(msg({ type: 'result', subtype: 'error_during_execution', is_error: true, total_cost_usd: 0, usage: {}, modelUsage: {} }), e2));
    expect(zerado.tipo === 'uso' && zerado.uso).toEqual([]);
    expect(e2.usoAnterior?.['claude-sonnet']?.usd).toBeCloseTo(0.25);
    const recomecou = usoDe(converterMensagem(resultado(0.05, 0), e2));
    expect(recomecou.tipo === 'uso' && recomecou.uso).toMatchObject([{ modelo: 'claude-sonnet', usd: 0.05 }]);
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
    const init = msg({ type: 'system', subtype: 'init', permissionMode: 'default', mcp_servers: [{ name: 'bayeux', status: 'connected' }, { name: 'playwright', status: 'connected' }] });
    expect(converterMensagem(init, { interrompido: false })).toEqual([
      { tipo: 'modo', modo: 'perguntar' },
      { tipo: 'mcps', servidores: ['bayeux', 'playwright'] },
    ]);
  });
});

describe('limites e contexto', () => {
  const novo = (): EstadoConversao => ({ interrompido: false });
  it('rate_limit_event com unifiedWindows (formato verificado em 2026-12-13)', () => {
    const evento = msg({
      type: 'rate_limit_event',
      rate_limit_info: {
        status: 'allowed',
        resetsAt: 1797202800,
        rateLimitType: 'five_hour',
        overageStatus: 'rejected',
        unifiedWindows: {
          five_hour: { utilization: 0.28, resetsAt: 1797202800, status: 'allowed' },
          seven_day: { utilization: 0.07, resetsAt: 1797771600, status: 'allowed' },
          estranha: { status: 'allowed' },
        },
      },
    });
    expect(converterMensagem(evento, { interrompido: false })).toEqual([
      {
        tipo: 'limites',
        janelas: [
          { janela: 'five_hour', utilizacao: 0.28, renovaEm: new Date(1797202800 * 1000).toISOString(), status: 'allowed' },
          { janela: 'seven_day', utilizacao: 0.07, renovaEm: new Date(1797771600 * 1000).toISOString(), status: 'allowed' },
        ],
      },
    ]);
  });

  it('sem unifiedWindows usa a janela principal se tiver a utilização; sem nada, nenhum evento', () => {
    expect(janelasDoEvento({ status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.81, resetsAt: 1797771600 })).toEqual([
      { janela: 'seven_day', utilizacao: 0.81, renovaEm: new Date(1797771600 * 1000).toISOString(), status: 'allowed_warning' },
    ]);
    expect(converterMensagem(msg({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } }), novo())).toEqual([]);
    expect(janelasDoEvento('lixo')).toEqual([]);
  });

  it('cada resposta do laço principal conta uma vez; o resultado traz a janela de contexto', () => {
    const e = novo();
    const resposta = msg({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { id: 'm1', model: 'claude-sonnet', content: [{ type: 'text', text: 'oi' }], usage: { input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 20 } },
    });
    expect(converterMensagem(resposta, e)).toEqual([
      { tipo: 'resposta', peso: 100 + 90 + 100 },
      { tipo: 'contexto', tokens: 1020, janela: 0 },
      { tipo: 'texto', texto: 'oi' },
    ]);
    // A mesma resposta repetida (outro bloco) não conta de novo.
    expect(converterMensagem(resposta, e)).toEqual([{ tipo: 'texto', texto: 'oi' }]);
    const fim = converterMensagem(
      msg({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'ok',
        total_cost_usd: 0.01,
        usage: {},
        modelUsage: { 'claude-sonnet': { inputTokens: 100, outputTokens: 20, cacheReadInputTokens: 900, cacheCreationInputTokens: 0, costUSD: 0.01, contextWindow: 200000 } },
      }),
      e,
    );
    expect(fim).toContainEqual({ tipo: 'contexto', tokens: 1020, janela: 200000 });
  });
});

describe('FakeProvider: classificação da confirmação do Bay (v0.15)', () => {
  const classificar = async (frase: string) =>
    (await new FakeProvider().resumir({ sistema: 'bayeux:confirmacao\nClassifique.', prompt: `<pergunta>\nPosso criar?\n</pergunta>\n\n<frase>\n${frase}\n</frase>`, modelo: 'haiku', cwd: '/tmp' })).texto;
  it.each([
    ['isso', 'confirma'],
    ['Pode criar.', 'confirma'],
    ['o que é isso', 'pergunta'],
    ['isso mesmo?', 'pergunta'],
    ['não, cancela', 'nega'],
    ['pode, mas muda o título', 'muda'],
    ['amanhã', 'outro'],
  ])('"%s" → %s', async (frase, esperada) => {
    expect(await classificar(frase)).toBe(esperada);
  });
});

describe('FakeProvider: Bay do e2e da v0.15 (campo do link, workspace e "o que é isso?")', () => {
  const ID = '11111111-1111-4111-8111-111111111111';
  const resumo = `<resumo>\n## Projeto backend (projeto: ${ID})\n</resumo>`;
  const responder = (partes: string[]) => respostaDoBay({ sistema: 'bayeux:bay', prompt: [resumo, ...partes].join('\n\n'), modelo: 'haiku', cwd: '/tmp' });
  const historico = (fala: string) => `<historico>\n<usuario>\n${fala}\n</usuario>\n<bay>\nCerto.\n</bay>\n</historico>`;
  const pedido = (texto: string) => `<pedido>\n${texto}\n</pedido>`;

  it('importar: sem board, pede o link no campo; o link colado vira o filtro "project"', () => {
    const erros = '<erros>\nimportar_issues:\n- Para importar, falta o link do board: cole o link do GitHub Project.\n</erros>';
    expect(responder([pedido('importa minhas tarefas em Ready do board'), erros])).toContain('<campo tipo="link" para="importar_issues"');
    const link = 'https://github.com/orgs/org/projects/1/views/3';
    const r = responder([historico('importa minhas tarefas em Ready do board'), pedido('(link colado)'), `<anexo tipo="link">\n${link}\n</anexo>`]);
    expect(r).toContain(`"project":"${link}"`);
    expect(r).toContain('"status":"Ready"');
  });

  it('workspace: sem a pasta, o campo; com a pasta escolhida, o cartão com o nome e os links da fala', () => {
    const fala = 'cria o workspace Demo com https://github.com/demo/api e https://github.com/demo/web';
    expect(responder([pedido(fala)])).toContain('<campo tipo="pasta" para="criar_workspace"');
    const r = responder([historico(fala), pedido('(pasta escolhida)'), '<anexo tipo="pasta">\n/tmp/Demo\n</anexo>']);
    expect(r).toContain(`<acao tipo="criar_workspace">${JSON.stringify({ nome: 'Demo', pasta: '/tmp/Demo', repositorios: ['https://github.com/demo/api', 'https://github.com/demo/web'] })}</acao>`);
    // O anexo do histórico não conta: só o do pedido atual.
    expect(responder([historico(fala).replace('</usuario>', '<anexo tipo="pasta">\n/tmp/Demo\n</anexo>\n</usuario>'), pedido('oi')])).not.toContain('<acao');
  });

  it('"o que é isso?" com um cartão pendente explica, sem ação nem <perguntar>', () => {
    const r = responder(['<acoes_pendentes>\n- #2 criar_workspace: Criar o workspace Demo\n</acoes_pendentes>', pedido('o que é isso?')]);
    expect(r).toBe('É o cartão "Criar o workspace Demo": nada acontece até você confirmar.');
  });
});

describe('FakeProvider', () => {
  let pasta: string;
  const chamadas: string[] = [];
  let ajuda: ((r: string) => void) | null = null;

  const ctx: ContextoFerramentas = {
    atualizarStatus: async (s) => (chamadas.push(`status:${s}`), 'ok'),
    moverColuna: async (c) => (chamadas.push(`coluna:${c}`), 'ok'),
    concluirEtapa: async (a) => (chamadas.push(`etapa:${a}`), 'ok'),
    verQuadro: async () => 'quadro',
    enviarMensagem: async (a) => (chamadas.push(`mensagem:${a}`), 'ok'),
    pedirAjuda: (p) => (chamadas.push(`ajuda:${p}`), new Promise((ok) => (ajuda = ok))),
    registrarMemoria: async (a) => (chamadas.push(`memoria:${a}`), 'ok'),
    entregarParaRevisao: async (e) => (chamadas.push(`entrega:${e.resumo}`), 'ok'),
    exemploTestado: async (e) => (chamadas.push(`exemplo:${e.exemplo}`), 'ok'),
    resolverLib: async () => ({ encaixe: 'nenhum', versao: null, outros: [] }),
    buscarDocs: async (lib) => (chamadas.push(`docs:${lib}`), { resolucao: { encaixe: 'nenhum', versao: null, outros: [] }, trechos: [] }),
    lerResumo: async () => ({ resolucao: { encaixe: 'nenhum', versao: null, outros: [] }, resumo: '', mudancas: '' }),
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
    expect(eventos.map((e) => e.tipo)).toEqual(['mcps', 'pergunta', 'pergunta-cancelada', 'resposta', 'uso', 'contexto', 'fim']);
    expect(eventos.at(-1)).toEqual({ tipo: 'fim', resultado: 'interrompida' });
  });

  it('uso acumulado continua do total salvo ao retomar; limites, MCPs e compactação simulados', async () => {
    const p = new FakeProvider();
    p.limites = [{ janela: 'five_hour', utilizacao: 0.42, renovaEm: null, status: 'allowed' }];
    p.mcps = ['playwright', 'github'];
    const acumulado = { 'modelo-fake': { tokensEntrada: 100, tokensSaida: 20, tokensCacheLido: 0, tokensCacheCriado: 0, usd: 0.001 } };
    await p.retomarSessao('s1', { ...opcoes(), usoAcumulado: acumulado, mcpsDesligados: ['github'] });
    const eventos: EventoAgente[] = [];
    for await (const e of p.enviar('s1', 'oi')) eventos.push(e);
    expect(eventos).toContainEqual({ tipo: 'mcps', servidores: ['bayeux', 'playwright'] });
    expect(eventos).toContainEqual({ tipo: 'limites', janelas: p.limites });
    const uso = eventos.find((e) => e.tipo === 'uso');
    expect(uso).toMatchObject({ uso: [{ modelo: 'modelo-fake', usd: 0.001 }], acumulado: { 'modelo-fake': { tokensEntrada: 200, usd: 0.002 } } });
    const c = await p.compactar('s1');
    expect(c.resumo).toMatch(/Resumo simulado/);
    expect(p.compactacoes).toEqual(['s1']);
    expect((await p.verificarLimites({ cwd: pasta })).janelas).toEqual(p.limites);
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

describe('roteiro antigo numa equipe', () => {
  it('corta nos concluir_etapa, aprova nas etapas que julgam e deixa a entrega para a última', async () => {
    const { roteiroDaEtapa, ROTEIRO_PADRAO } = await import('../src/index.js');
    const nomes = (passos: { tipo: string; nome?: string; args?: Record<string, unknown> }[]) =>
      passos.filter((p) => p.tipo === 'bayeux').map((p) => `${p.nome}${p.args?.resultado ? `:${String(p.args.resultado)}` : ''}`);
    expect(nomes(roteiroDaEtapa(ROTEIRO_PADRAO.inicial, 'estudo', false))).toEqual(['atualizar_status', 'concluir_etapa']);
    expect(roteiroDaEtapa(ROTEIRO_PADRAO.inicial, 'execucao', false).some((p) => p.tipo === 'permissao')).toBe(true);
    expect(nomes(roteiroDaEtapa(ROTEIRO_PADRAO.inicial, 'revisao', false))).toEqual(['atualizar_status', 'concluir_etapa:aprovado']);
    expect(nomes(roteiroDaEtapa(ROTEIRO_PADRAO.inicial, 'testes', true))).toEqual([
      'atualizar_status',
      'concluir_etapa:aprovado',
      'registrar_memoria',
      'entregar_para_revisao',
    ]);
  });
});
