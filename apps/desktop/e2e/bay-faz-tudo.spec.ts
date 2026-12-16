import { expect, test, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boardDoPainel, type GithubFalso, type ProjectFalso } from '../../daemon/test/github-falso';
import { abrirApp, criarRemotos, git, iniciarGithubFalso, simularEscolhaDePasta } from './app';

const EXEMPLOS = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos');
const REPO = 'org/backend';
const LINK_VISAO = 'https://github.com/orgs/org/projects/1/views/3';

/** Chama o daemon do app aberto com o token de `<home>/daemon.json` (preparo do teste, como a tela faria). */
async function daemon(home: string, metodo: 'GET' | 'POST' | 'PUT', rota: string, corpo?: unknown): Promise<unknown> {
  const { porta, token } = JSON.parse(await readFile(join(home, 'daemon.json'), 'utf8')) as { porta: number; token: string };
  const r = await fetch(`http://127.0.0.1:${porta}${rota}`, {
    method: metodo,
    headers: { authorization: `Bearer ${token}`, ...(corpo === undefined ? {} : { 'content-type': 'application/json' }) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  if (!r.ok) throw new Error(`${metodo} ${rota}: ${r.status} ${await r.text()}`);
  return r.json();
}

/** Abre o painel do Bay e devolve o painel e o `dizer` (digita e espera a resposta). */
async function abrirBay(janela: Page) {
  await janela.getByTestId('botao-bay').click();
  const painel = janela.getByRole('region', { name: 'Conversa com o Bay' });
  const caixa = painel.getByRole('textbox', { name: 'Mensagem para o Bay' });
  const dizer = async (texto: string) => {
    // Às vezes o macOS acrescenta uma letra ao texto preenchido no Electron (1 em ~20): preenche de novo até ficar limpo.
    await expect(async () => {
      await caixa.fill(texto);
      await janela.waitForTimeout(120);
      await expect(caixa).toHaveValue(texto, { timeout: 100 });
    }).toPass({ timeout: 10_000 });
    await caixa.press('Enter');
    await expect(painel.locator('[data-papel="usuario"]').last()).toHaveText(texto);
    await expect(painel.getByText('Pensando…')).toHaveCount(0);
  };
  return { painel, dizer };
}

/**
 * Pronto quando da v0.15 (parte automática, com o FakeProvider, o GitHub e o board simulados): pelo painel do
 * Bay, sem abrir outra tela, importar as tarefas em Ready do board pelo campo do link, criar um workspace pelo
 * seletor de pasta e enviar uma tarefa ao GitHub com um "sim" digitado; "o que é isso?" nunca confirma.
 * A voz com o board real do PainelWave e o `gh` do Bayeux numa tarefa de verdade ficam na verificação do usuário.
 */
test.describe('v0.15 — Bay que faz tudo', () => {
  let raiz: string;
  let home: string;
  let github: GithubFalso;
  let board: ProjectFalso;
  /** Os remotos bare do "GitHub" dos repositórios do workspace (`<remotos>/<nome>.git`). */
  let remotos: string;
  let ambiente: Record<string, string>;

  test.beforeEach(async () => {
    raiz = await realpath(await mkdtemp(join(tmpdir(), 'bayeux-e2e-bay-faz-tudo-')));
    home = join(raiz, 'home');
    remotos = join(raiz, 'github');
    github = await iniciarGithubFalso();
    board = boardDoPainel(github);
    board.dono = 'org';
    board.titulo = 'Wave Painel';
    github.labels = new Set(['bug']);
    await mkdir(join(raiz, 'claude'), { recursive: true });
    ambiente = {
      BAYEUX_PROVEDOR: 'fake',
      BAYEUX_FAKE_ATRASO_MS: '20',
      BAYEUX_VOZ: 'fake',
      BAYEUX_GITHUB_API: github.url,
      BAYEUX_GITHUB_WEB: github.url,
      BAYEUX_CI_INTERVALO_MS: '0',
      BAYEUX_BOARD_INTERVALO_MS: '0',
      BAYEUX_COFRE: 'memoria',
      BAYEUX_CLAUDE_HOME: join(raiz, 'claude'),
      // Sem rede: o git do daemon troca https://github.com/demo/<nome> pelo remoto bare local <remotos>/<nome>.git
      // (só o dono "demo": o origin do backend continua no GitHub, porque o `git remote get-url` também troca).
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: `url.${remotos}/.insteadOf`,
      GIT_CONFIG_VALUE_0: 'https://github.com/demo/',
    };
  });

  test.afterEach(async () => {
    await github.parar();
    await rm(raiz, { recursive: true, force: true });
  });

  /** O backend (origin no GitHub) aberto pela tela inicial, e o GitHub conectado com o token do simulado. */
  async function abrirBackend() {
    const pasta = join(raiz, 'backend');
    await cp(join(EXEMPLOS, 'nest-loja'), pasta, { recursive: true });
    git(pasta, 'init', '-q', '-b', 'main');
    git(pasta, 'add', '-A');
    git(pasta, 'commit', '-qm', 'inicial');
    git(pasta, 'remote', 'add', 'origin', `https://github.com/${REPO}.git`);
    const { app, janela } = await abrirApp(home, ambiente);
    await daemon(home, 'POST', '/github/token', { token: github.token });
    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();
    await expect(janela.getByRole('heading', { name: 'backend', level: 1 })).toBeVisible();
    const projetoId = ((await daemon(home, 'GET', '/projetos')) as { id: string; nome: string }[]).find((p) => p.nome === 'backend')!.id;
    return { app, janela, projetoId };
  }

  test('importa pelo campo do link e cria um workspace pelo seletor; "o que é isso?" não confirma', async () => {
    test.setTimeout(120_000);
    // No board (ainda não ligado ao backend): duas issues Ready do usuário e uma de outra pessoa.
    const status = board.campos.find((c) => c.nome === 'Status')!.id;
    for (const [numero, quem] of [
      [1, 'gabriel'],
      [2, 'gabriel'],
      [3, 'maria'],
    ] as const) {
      github.issues.push({ repo: REPO, number: numero, title: `Issue ${numero} do board`, body: 'Corpo da issue.', autor: 'ana', associacao: 'MEMBER', labels: [], responsaveis: [quem] });
      board.itens.push({ itemId: `it-${numero}`, repo: REPO, numero, valores: { [status]: { valor: 'Ready', atualizadoEm: '2026-12-10T10:00:00Z' } }, atualizadoPor: null });
    }
    await criarRemotos(remotos, { api: join(EXEMPLOS, 'nest-loja'), web: join(EXEMPLOS, 'next-loja') });

    const { app, janela, projetoId } = await abrirBackend();
    const { painel, dizer } = await abrirBay(janela);
    const telaAntes = await janela.getByRole('main').getByRole('heading', { level: 1 }).textContent();

    // 1. Importar: sem board ligado, o Bay pede o link num campo; o link colado vira o cartão com a prévia.
    await dizer('importa minhas tarefas em Ready do board');
    const campoLink = painel.getByRole('textbox', { name: 'Link do board' });
    await expect(campoLink).toBeVisible();
    await expect(painel.getByTestId('acao-bay-importar_issues')).toHaveCount(0);
    await campoLink.fill(LINK_VISAO);
    await painel.getByRole('button', { name: 'Enviar', exact: true }).click();
    await expect(painel.locator('[data-papel="usuario"]').last()).toHaveText(LINK_VISAO);
    const importar = painel.getByTestId('acao-bay-importar_issues');
    await expect(importar).toHaveAttribute('data-estado', 'pendente');
    await expect(importar).toContainText('Issue 1 do board');
    await expect(importar).toContainText('Issue 2 do board');
    await expect(importar).not.toContainText('Issue 3 do board');
    await expect(painel.locator('[data-papel="bay"]').last()).toContainText('Importo 2 issues de Ready para o backend?');
    // Nada antes do sim.
    expect((await daemon(home, 'GET', `/projetos/${projetoId}/tarefas`)) as unknown[]).toHaveLength(0);
    await importar.getByRole('button', { name: 'Confirmar' }).click();
    await expect(importar).toHaveAttribute('data-estado', 'feita');
    const tarefas = (await daemon(home, 'GET', `/projetos/${projetoId}/tarefas`)) as { codigo: string; titulo: string }[];
    expect(tarefas.map((t) => t.titulo).sort()).toEqual(['Issue 1 do board', 'Issue 2 do board']);

    // 2. Criar o workspace: o seletor de pasta (simulado) no campo, o cartão com a pasta e os repositórios.
    const pastaDemo = join(raiz, 'Demo');
    await mkdir(pastaDemo);
    await dizer('cria o workspace Demo com https://github.com/demo/api e https://github.com/demo/web');
    await simularEscolhaDePasta(app, pastaDemo);
    await painel.getByRole('button', { name: 'Escolher…' }).click();
    const criar = painel.getByTestId('acao-bay-criar_workspace');
    await expect(criar).toHaveAttribute('data-estado', 'pendente');
    await expect(criar).toContainText(pastaDemo);
    await expect(criar).toContainText('demo/api');
    await expect(criar).toContainText('demo/web');
    await expect(painel.locator('[data-papel="bay"]').last()).toContainText(`Crio o workspace Demo em ${pastaDemo} com 2 repositórios?`);

    // 4. "O que é isso?" logo depois do cartão: o Bay explica e o cartão continua pendente.
    await dizer('o que é isso?');
    await expect(painel.locator('[data-papel="bay"]').last()).toContainText('nada acontece até você confirmar');
    await expect(criar).toHaveAttribute('data-estado', 'pendente');
    expect(await readdir(pastaDemo)).toEqual([]);
    expect(((await daemon(home, 'GET', '/projetos')) as { tipo: string }[]).filter((p) => p.tipo === 'workspace')).toHaveLength(0);

    await criar.getByRole('button', { name: 'Confirmar' }).click();
    await expect(criar).toHaveAttribute('data-estado', 'feita', { timeout: 60_000 });
    await expect(criar).toContainText('Workspace Demo criado com 2 repositórios.');
    const ws = ((await daemon(home, 'GET', '/projetos')) as { id: string; nome: string; tipo: string }[]).find((p) => p.tipo === 'workspace')!;
    expect(ws.nome).toBe('Demo');
    const detalhe = (await daemon(home, 'GET', `/projetos/${ws.id}`)) as { repositorios: { id: string }[] };
    expect(detalhe.repositorios.map((r) => r.id).sort()).toEqual(['api', 'web']);
    for (const r of ['api', 'web']) expect(existsSync(join(pastaDemo, r, '.git'))).toBe(true);
    // O workspace aparece entre os projetos do seletor.
    await janela.getByRole('button', { name: /^Projeto em foco: .*Trocar projeto$/ }).click();
    await expect(janela.getByRole('menuitem', { name: 'Workspace Demo', exact: true })).toBeVisible();
    await janela.keyboard.press('Escape');

    // Tudo pelo painel: a tela principal continua a mesma do início.
    await expect(janela.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(telaAntes!);
    await app.close();
  });

  test('envia a T-001 ao GitHub com um "sim" digitado', async () => {
    test.setTimeout(120_000);
    const { app, janela, projetoId } = await abrirBackend();
    // O board ligado e configurado (a configuração fica na tela: o Bay só liga).
    await daemon(home, 'POST', `/projetos/${projetoId}/board`, { link: LINK_VISAO });
    const { quadros } = (await daemon(home, 'GET', `/projetos/${projetoId}/quadros`)) as { quadros: { id: string; tipo: string }[] };
    const quadroId = quadros.find((q) => q.tipo === 'github')!.id;
    const proposta = await daemon(home, 'GET', `/projetos/${projetoId}/board/${quadroId}/proposta`);
    await daemon(home, 'PUT', `/projetos/${projetoId}/board/${quadroId}/configuracao`, proposta);

    const { painel, dizer } = await abrirBay(janela);
    // A T-001 nasce no Bay, só no Bayeux.
    await dizer('cria uma tarefa para exportar a lista');
    await dizer('sim');
    await expect(painel.getByTestId('acao-bay-criar_tarefa')).toHaveAttribute('data-estado', 'feita');
    expect(github.issues).toHaveLength(0);

    // 3. Enviar: o cartão mostra a issue que vai ao GitHub; com "sim", ela é criada uma vez.
    await dizer('envia a T-001 ao GitHub');
    const enviar = painel.getByTestId('acao-bay-enviar_tarefa_github');
    await expect(enviar).toHaveAttribute('data-estado', 'pendente');
    await expect(enviar).toContainText(`Issue em ${REPO}: Botão de exportar`);
    await expect(enviar).toContainText('Board: Wave Painel');
    expect(github.issues).toHaveLength(0);
    await dizer('sim');
    await expect(enviar).toHaveAttribute('data-estado', 'feita');
    await expect(enviar).toContainText('Confirmada por texto');
    await expect(enviar).toContainText(`${REPO}#1`);
    expect(github.issues.filter((i) => i.repo === REPO)).toEqual([expect.objectContaining({ number: 1, title: 'Botão de exportar' })]);
    expect(board.itens.some((i) => i.repo === REPO && i.numero === 1)).toBe(true);

    await app.close();
  });
});
