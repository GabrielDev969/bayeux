import { expect, test } from '@playwright/test';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boardDoPainel, type GithubFalso, type ProjectFalso } from '../../daemon/test/github-falso';
import { abrirApp, criarRemotos, git, iniciarGithubFalso, simularEscolhaDePasta } from './app';

const EXEMPLO = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos', 'nest-loja');
const REPO = 'org/backend';
const LINK_BOARD = 'https://github.com/orgs/org/projects/1';

/** Uma skill do usuário (a pasta `~/.claude` da máquina fica de fora: `BAYEUX_CLAUDE_HOME`). */
async function skill(claude: string, nome: string, descricao: string): Promise<void> {
  const pasta = join(claude, 'skills', nome);
  await mkdir(pasta, { recursive: true });
  await writeFile(join(pasta, 'SKILL.md'), `---\nname: ${nome}\ndescription: ${descricao}\n---\n\n# ${nome}\n\nSiga o POP do Devlytics.\n`);
}

/** Escritas no GitHub (REST fora do GraphQL) desde o início: PR, comentário, issue, campo. */
const escritas = (github: GithubFalso, desde: number) =>
  github.pedidos.slice(desde).filter((p) => /^(POST|PATCH|PUT|DELETE) /.test(p) && !p.includes('/graphql'));

/**
 * Pronto quando da v0.14 (parte automática, com o GitHub simulado no formato do board do PainelWave): o Bay monta o
 * processo a partir das skills `wave-*` e o usuário aplica; uma tarefa do board segue o processo do começo ao PR,
 * mudando de coluna a cada passo, e nada vai para o GitHub antes da aprovação. A parte com o board e as skills reais
 * fica na validação do usuário.
 */
test.describe('v0.14 — processo de entrega', () => {
  let raiz: string;
  let github: GithubFalso;
  let board: ProjectFalso;

  test.beforeEach(async () => {
    raiz = await realpath(await mkdtemp(join(tmpdir(), 'bayeux-e2e-processo-')));
    github = await iniciarGithubFalso();
    board = boardDoPainel(github);
    board.dono = 'org';
    board.titulo = 'Wave Painel';
  });

  test.afterEach(async () => {
    await github.parar();
    await rm(raiz, { recursive: true, force: true });
  });

  test('o Bay monta o processo, a tarefa do board o segue até o PR em rascunho e nada sai antes de aprovar', async () => {
    test.setTimeout(180_000);
    const home = join(raiz, 'home');
    const claude = join(raiz, 'claude');
    const pasta = join(raiz, 'backend');
    await skill(claude, 'wave-pegar-issue', 'Antes de começar uma issue: campos do board, branch e worktree.');
    await skill(claude, 'wave-entregar', 'Antes de abrir o PR: portões, checklist e corpo do PR.');
    await skill(claude, 'wave-revisao-e-merge', 'Quando chegar revisão no PR e depois do merge.');

    const bares = await criarRemotos(join(raiz, 'Remotos GitHub'), { backend: EXEMPLO });
    await cp(EXEMPLO, pasta, { recursive: true });
    git(pasta, 'init', '-q', '-b', 'main');
    git(pasta, 'add', '-A');
    git(pasta, 'commit', '-qm', 'inicial');
    git(pasta, 'remote', 'add', 'origin', bares.backend!);
    git(pasta, 'fetch', '-q', 'origin');
    git(pasta, 'branch', '-q', '--set-upstream-to=origin/main', 'main');
    git(pasta, 'remote', 'set-head', 'origin', 'main');
    git(pasta, 'config', 'bayeux.github', REPO);

    const campo = (nome: string) => board.campos.find((c) => c.nome === nome)!.id;
    const em = '2026-12-10T10:00:00Z';
    github.issues.push({ repo: REPO, number: 1, title: 'Cupom vencido sem mensagem', body: 'Corpo da issue.', autor: 'ana', associacao: 'MEMBER', labels: [], responsaveis: ['gabriel'] });
    board.itens.push({
      itemId: 'it-1',
      repo: REPO,
      numero: 1,
      valores: { [campo('Status')]: { valor: 'Ready', atualizadoEm: em }, [campo('Priority')]: { valor: 'P1', atualizadoEm: em } },
      atualizadoPor: null,
    });
    const statusNoBoard = () => board.itens.find((i) => i.itemId === 'it-1')!.valores[campo('Status')]?.valor;

    const { app, janela } = await abrirApp(home, {
      BAYEUX_PROVEDOR: 'fake',
      BAYEUX_FAKE_ROTEIRO: 'processo',
      BAYEUX_EQUIPE_PADRAO: 'agente-unico',
      BAYEUX_FAKE_ATRASO_MS: '40',
      BAYEUX_CLAUDE_HOME: claude,
      BAYEUX_GITHUB_API: github.url,
      BAYEUX_GITHUB_WEB: github.url,
      BAYEUX_CI_INTERVALO_MS: '0',
      BAYEUX_BOARD_INTERVALO_MS: '0',
      BAYEUX_COFRE: 'memoria',
    });

    await janela.getByRole('button', { name: 'Configurações' }).click();
    await janela.getByRole('button', { name: 'Usar um token' }).click();
    await janela.getByLabel('Token fine-grained').fill(github.token);
    await janela.getByRole('button', { name: 'Conectar', exact: true }).click();
    await expect(janela.getByText(`@${github.login}`)).toBeVisible();

    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('button', { name: 'Abrir pasta' }).first().click();
    await expect(janela.getByRole('heading', { name: 'backend', level: 1 })).toBeVisible();
    const nav = janela.getByRole('navigation', { name: 'Projeto backend' });

    // 1. Liga o board (a coluna "In progress" e "In review" existem no GitHub) e confirma a proposta.
    await nav.getByRole('button', { name: 'Visão geral' }).click();
    const boardSecao = janela.getByRole('region', { name: 'Board' });
    await boardSecao.getByLabel('Link do GitHub Project').fill(LINK_BOARD);
    await boardSecao.getByRole('button', { name: 'Ligar' }).click();
    await boardSecao.getByRole('button', { name: 'Configurar agora' }).click();
    await boardSecao.getByRole('button', { name: 'Salvar configuração' }).click();
    await expect(boardSecao.getByText('Configurado', { exact: true })).toBeVisible();

    // 2. Processo de entrega → "Montar com o Bay" → Aplicar.
    const secao = janela.getByRole('region', { name: 'Processo de entrega' });
    await secao.scrollIntoViewIfNeeded();
    await expect(secao.getByText(/não tem processo\.yaml/)).toBeVisible();
    await secao.getByRole('button', { name: 'Montar com o Bay' }).click();
    await secao.getByRole('button', { name: 'Propor processo' }).click();
    const proposta = secao.getByRole('region', { name: 'Proposta do Bay' });
    await expect(proposta.getByRole('heading', { name: /POP do Devlytics/ })).toBeVisible();
    await proposta.getByRole('button', { name: 'Aplicar' }).click();
    await expect(secao.getByRole('region', { name: 'Proposta do Bay' })).toHaveCount(0);
    const passos = secao.getByRole('list', { name: 'Passos do processo' }).getByRole('listitem');
    await expect(passos).toHaveCount(7);
    expect(await readFile(join(pasta, '.bayeux', 'processo.yaml'), 'utf8')).toContain('skill: wave-entregar');

    // 3. Tarefas → importa a issue Ready do board.
    await nav.getByRole('button', { name: 'Tarefas' }).click();
    const main = janela.getByRole('main');
    await main.getByRole('combobox', { name: 'Quadro' }).selectOption({ label: 'Wave Painel' });
    await main.getByRole('button', { name: 'Importar do GitHub' }).click();
    const importar = janela.getByRole('dialog', { name: 'Importar do GitHub' });
    await expect(importar.getByRole('button', { name: 'Ler o board' })).toBeEnabled();
    await importar.getByLabel('GitHub Project').fill(LINK_BOARD);
    await importar.getByRole('button', { name: 'Ler o board' }).click();
    await importar.getByLabel('Status', { exact: true }).selectOption('Ready');
    await importar.getByRole('button', { name: 'Buscar' }).click();
    await importar.getByRole('checkbox', { name: /^Importar #1 / }).check();
    await importar.getByRole('button', { name: 'Importar', exact: true }).click();
    await expect(importar).toHaveCount(0);
    const ready = main.getByRole('region', { name: 'Ready', exact: true });
    await expect(ready.getByRole('article', { name: /^T-001 / })).toBeVisible();

    // 4. Inicia: o processo roda e o Bayeux põe "In progress" no board ao preparar o git.
    const escritasAntes = github.pedidos.length;
    const mutacoesAntes = github.mutacoes.length;
    await ready.getByRole('article', { name: /^T-001 / }).getByRole('button', { name: /^T-001 / }).click();
    await janela.getByRole('main').getByRole('button', { name: 'Iniciar com agente' }).click();
    const faixa = janela.getByRole('region', { name: 'Andamento do processo' });
    await expect(faixa.getByText('Processo: POP do Devlytics')).toBeVisible();
    const passo = (id: string) => faixa.locator(`[data-passo="${id}"]`);
    // A conferência das ferramentas do passo de portões (a verificação não foi confirmada): segue assim mesmo.
    const forcar = faixa.getByRole('button', { name: 'Começar assim mesmo' });
    await expect(forcar.or(faixa.locator('[data-passo="aprovacao"][data-estado="aguardando-usuario"]'))).toBeVisible({ timeout: 60_000 });
    if (await forcar.isVisible()) await forcar.click();

    await expect(passo('aprovacao')).toHaveAttribute('data-estado', 'aguardando-usuario', { timeout: 60_000 });
    for (const id of ['pegar-issue', 'preparar-git', 'codigo', 'portoes']) await expect(passo(id)).toHaveAttribute('data-estado', 'concluido');
    expect(statusNoBoard()).toBe('In progress');

    // 5. A entrega espera a aprovação: o GitHub não recebeu PR, comentário nem campo além da coluna do passo.
    const entrega = janela.getByRole('region', { name: 'Entrega para revisão' });
    await expect(entrega).toBeVisible();
    expect(github.prs).toHaveLength(0);
    expect(github.comentarios).toHaveLength(0);
    expect(escritas(github, escritasAntes)).toEqual([]);
    const novas = github.mutacoes.slice(mutacoesAntes);
    expect(novas.length).toBeGreaterThan(0);
    for (const m of novas) {
      expect(m.nome).toBe('AtualizarCampo');
      expect((m.variaveis.valor as { singleSelectOptionId?: string }).singleSelectOptionId).toBe('st-in-progress');
    }

    // 6. Aprova: o PR sai em rascunho e a coluna vai para In review.
    await entrega.getByRole('button', { name: /^Aprovar/ }).click();
    await expect.poll(() => github.prs.length).toBe(1);
    expect(github.prs[0]).toMatchObject({ draft: true, state: 'open' });
    await expect.poll(statusNoBoard).toBe('In review');
    await expect(passo('publicar')).toHaveAttribute('data-estado', 'concluido');
    await expect(passo('revisao')).toHaveAttribute('data-estado', 'esperando-gatilho');

    await app.close();
  });
});
