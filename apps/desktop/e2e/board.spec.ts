import { expect, test, type Page } from '@playwright/test';
import { cp, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boardDoPainel, type GithubFalso, type ProjectFalso } from '../../daemon/test/github-falso';
import { abrirApp, git, iniciarGithubFalso, simularEscolhaDePasta } from './app';

const EXEMPLO = join(
  __dirname,
  '..',
  '..',
  '..',
  'packages',
  'indexer',
  'test',
  'exemplos',
  'nest-loja',
);
const REPO = 'org/backend';
const LINK_VISAO = 'https://github.com/orgs/org/projects/1/views/3';

/** Chama o daemon do app aberto com o token de `<home>/daemon.json`, como a tela faria. */
async function daemon(home: string, metodo: 'GET' | 'POST', rota: string): Promise<unknown> {
  const { porta, token } = JSON.parse(await readFile(join(home, 'daemon.json'), 'utf8')) as {
    porta: number;
    token: string;
  };
  const r = await fetch(`http://127.0.0.1:${porta}${rota}`, {
    method: metodo,
    headers: { authorization: `Bearer ${token}` },
  });
  if (!r.ok) throw new Error(`${metodo} ${rota}: ${r.status}`);
  return r.json();
}

/** Arrasta pela alça (dnd-kit com distância mínima de 4 px) até o meio da coluna. */
async function arrastar(janela: Page, codigo: string, coluna: string): Promise<void> {
  const quadro = janela.getByRole('main');
  const destino = quadro.getByRole('region', { name: coluna, exact: true });
  await destino.scrollIntoViewIfNeeded();
  const de = (await quadro.getByRole('button', { name: `Arrastar ${codigo}` }).boundingBox())!;
  const para = (await destino.boundingBox())!;
  await janela.mouse.move(de.x + de.width / 2, de.y + de.height / 2);
  await janela.mouse.down();
  await janela.mouse.move(de.x + 30, de.y + 10, { steps: 5 });
  await janela.mouse.move(para.x + para.width / 2, para.y + 60, { steps: 15 });
  await janela.mouse.up();
}

/**
 * Pronto quando da v0.13 (parte automática, com o GitHub simulado no formato do board do PainelWave): ligar o board
 * e confirmar a proposta, importar as issues Ready do usuário com os campos, mover nos dois sentidos, enviar uma
 * tarefa nova ao GitHub e importar de novo sem duplicar. A parte com o board real fica na validação do usuário.
 */
test.describe('v0.13 — tarefas e board', () => {
  let raiz: string;
  let github: GithubFalso;
  let board: ProjectFalso;

  test.beforeEach(async () => {
    raiz = await realpath(await mkdtemp(join(tmpdir(), 'bayeux-e2e-board-')));
    github = await iniciarGithubFalso();
    board = boardDoPainel(github);
    board.dono = 'org';
    board.titulo = 'Wave Painel';
    github.labels = new Set(['bug', 'api']);
  });

  test.afterEach(async () => {
    await github.parar();
    await rm(raiz, { recursive: true, force: true });
  });

  test('liga o board, importa Ready, move nos dois sentidos, envia uma tarefa e reimporta sem duplicar', async () => {
    test.setTimeout(120_000);
    const home = join(raiz, 'home');
    const pasta = join(raiz, 'backend');
    await cp(EXEMPLO, pasta, { recursive: true });
    git(pasta, 'init', '-q', '-b', 'main');
    git(pasta, 'add', '-A');
    git(pasta, 'commit', '-qm', 'inicial');
    git(pasta, 'remote', 'add', 'origin', `https://github.com/${REPO}.git`);

    // No board: duas issues Ready do usuário com Priority, Size, Story points e Target date, e uma de outra pessoa.
    const campo = (nome: string) => board.campos.find((c) => c.nome === nome)!.id;
    const em = '2026-12-10T10:00:00Z';
    for (const [numero, quem] of [
      [1, 'gabriel'],
      [2, 'gabriel'],
      [3, 'maria'],
    ] as const) {
      github.issues.push({
        repo: REPO,
        number: numero,
        title: `Issue ${numero} do board`,
        body: 'Corpo da issue.',
        autor: 'ana',
        associacao: 'MEMBER',
        labels: [],
        responsaveis: [quem],
      });
      board.itens.push({
        itemId: `it-${numero}`,
        repo: REPO,
        numero,
        valores: {
          [campo('Status')]: { valor: 'Ready', atualizadoEm: em },
          [campo('Priority')]: { valor: 'P1', atualizadoEm: em },
          [campo('Size')]: { valor: 'M', atualizadoEm: em },
          [campo('Story points')]: { valor: '3', atualizadoEm: em },
          [campo('Target date')]: { valor: '2026-12-20', atualizadoEm: em },
        },
        atualizadoPor: null,
      });
    }

    const { app, janela } = await abrirApp(home, {
      BAYEUX_PROVEDOR: 'fake',
      BAYEUX_GITHUB_API: github.url,
      BAYEUX_GITHUB_WEB: github.url,
      BAYEUX_CI_INTERVALO_MS: '0',
      BAYEUX_BOARD_INTERVALO_MS: '0',
      BAYEUX_COFRE: 'memoria',
    });

    // GitHub conectado por token (Configurações).
    await janela.getByRole('button', { name: 'Configurações' }).click();
    await janela.getByRole('button', { name: 'Usar um token' }).click();
    await janela.getByLabel('Token fine-grained').fill(github.token);
    await janela.getByRole('button', { name: 'Conectar', exact: true }).click();
    await expect(janela.getByText(`@${github.login}`)).toBeVisible();

    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('button', { name: 'Abrir pasta' }).first().click();
    await expect(janela.getByRole('heading', { name: 'backend', level: 1 })).toBeVisible();
    const nav = janela.getByRole('navigation', { name: 'Projeto backend' });
    const projetoId = (
      (await daemon(home, 'GET', '/projetos')) as { id: string; nome: string }[]
    ).find((p) => p.nome === 'backend')!.id;

    // 1. Visão geral → Board: liga pelo link da visão e confirma a proposta.
    await nav.getByRole('button', { name: 'Visão geral' }).click();
    const secao = janela.getByRole('region', { name: 'Board' });
    await secao.getByLabel('Link do GitHub Project').fill(LINK_VISAO);
    await secao.getByRole('button', { name: 'Ligar' }).click();
    await expect(secao.getByText('O Bayeux leu o board e propõe isto:')).toBeVisible();
    const proposta = secao.getByRole('listitem', { name: 'Wave Painel' }).getByRole('list');
    await expect(proposta.getByRole('listitem')).toHaveText([
      'Triage: Esperando começar',
      'Backlog: Esperando começar',
      'Refinement: Esperando começar',
      'Ready: Esperando começar',
      'In progress: Agente trabalhando',
      'In review: Em revisão',
      'Done: Pronto',
      'Blocked: Bloqueado',
    ]);
    await secao.getByRole('button', { name: 'Configurar agora' }).click();
    await secao.getByRole('button', { name: 'Salvar configuração' }).click();
    await expect(secao.getByText('Configurado', { exact: true })).toBeVisible();

    // 2. Tarefas → quadro Wave Painel → Importar do GitHub: a visão preenche as listas (Ready e o usuário).
    await nav.getByRole('button', { name: 'Tarefas' }).click();
    const main = janela.getByRole('main');
    await main.getByRole('combobox', { name: 'Quadro' }).selectOption({ label: 'Wave Painel' });
    await main.getByRole('button', { name: 'Importar do GitHub' }).click();
    const importar = janela.getByRole('dialog', { name: 'Importar do GitHub' });
    // O board ligado já é lido ao abrir; a visão colada preenche as listas.
    await expect(importar.getByLabel('Status', { exact: true })).toBeVisible();
    await expect(importar.getByRole('button', { name: 'Ler o board' })).toBeEnabled();
    await importar.getByLabel('GitHub Project').fill(LINK_VISAO);
    await importar.getByRole('button', { name: 'Ler o board' }).click();
    await expect(importar.getByLabel('Status', { exact: true })).toHaveValue('Ready');
    await expect(importar.getByLabel('Responsável')).toHaveValue('@me');
    // A lista de responsáveis tem o login conectado (do board) e o @me da visão.
    const responsaveis = importar.getByLabel('Responsável').locator('option');
    await expect(responsaveis.filter({ hasText: /^gabriel$/ })).toHaveCount(1);
    await expect(responsaveis.filter({ hasText: /^@me$/ })).toHaveCount(1);
    await expect(importar.getByLabel('GitHub Project')).toHaveValue('org/1');
    await importar.getByRole('button', { name: 'Buscar' }).click();
    const encontradas = importar.getByRole('list', { name: 'Issues encontradas' });
    await expect(encontradas.getByRole('listitem')).toHaveCount(2);
    await importar.getByRole('checkbox', { name: /^Importar #1 / }).check();
    await importar.getByRole('checkbox', { name: /^Importar #2 / }).check();
    await importar.getByRole('button', { name: 'Importar 2 issues' }).click();
    await expect(importar).toHaveCount(0);

    const ready = main.getByRole('region', { name: 'Ready', exact: true });
    await expect(ready.getByRole('article')).toHaveCount(2);
    for (const codigo of ['T-001', 'T-002']) {
      const campos = ready
        .getByRole('article', { name: new RegExp(`^${codigo} `) })
        .getByTestId('campos-do-cartao');
      await expect(campos).toContainText('P1');
      await expect(campos.getByTitle('Tamanho')).toHaveText('M');
      await expect(campos).toContainText('3 pts');
      await expect(campos).toContainText('20/12');
    }

    // 3. Arrastar T-001 para In progress muda o Status no GitHub.
    const mutacoesAntes = github.mutacoes.length;
    await arrastar(janela, 'T-001', 'In progress');
    const emAndamento = main.getByRole('region', { name: 'In progress', exact: true });
    await expect(emAndamento.getByRole('article', { name: /^T-001 / })).toBeVisible();
    await expect
      .poll(() =>
        github.mutacoes
          .slice(mutacoesAntes)
          .some(
            (m) =>
              m.nome === 'AtualizarCampo' &&
              m.variaveis.itemId === 'it-1' &&
              (m.variaveis.valor as { singleSelectOptionId?: string }).singleSelectOptionId ===
                'st-in-progress',
          ),
      )
      .toBe(true);
    expect(board.itens.find((i) => i.itemId === 'it-1')!.valores[campo('Status')]!.valor).toBe(
      'In progress',
    );

    // 4. No GitHub, outra pessoa move a issue 2 para In review; a leitura do board (a mesma da tela ao focar) traz.
    const item2 = board.itens.find((i) => i.itemId === 'it-2')!;
    item2.valores[campo('Status')] = { valor: 'In review', atualizadoEm: new Date().toISOString() };
    item2.atualizadoPor = 'maria';
    await daemon(home, 'POST', `/projetos/${projetoId}/board/sincronizar`);
    const revisao = main.getByRole('region', { name: 'In review', exact: true });
    await revisao.scrollIntoViewIfNeeded();
    const cartao2 = revisao.getByRole('article', { name: /^T-002 / });
    await expect(cartao2).toBeVisible();
    // O papel da coluna (revisao) não muda o estado interno: o cartão mostra que o agente continua na fila.
    await expect(cartao2.getByTestId('selo-estado')).toHaveText('Agente: Na fila');
    const tarefas = (await daemon(home, 'GET', `/projetos/${projetoId}/tarefas`)) as {
      codigo: string;
      status: string;
    }[];
    expect(tarefas.find((t) => t.codigo === 'T-002')!.status).toBe('na-fila');

    // 5. Nova tarefa com a label bug e a entrega, que fica só no Bayeux até ser enviada.
    await main.getByRole('button', { name: 'Nova tarefa', exact: true }).click();
    await janela.getByRole('radio', { name: 'Bug' }).click();
    await janela.getByLabel('Título').fill('Cupom some ao recarregar');
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela
      .getByLabel(/O que acontece/)
      .fill('O cupom some do carrinho ao recarregar a página');
    await janela.getByLabel(/Como deveria funcionar/).fill('O cupom continua aplicado');
    await janela.getByRole('button', { name: 'Continuar' }).click();
    const blocoCampos = janela.getByRole('region', { name: 'Campos' });
    await blocoCampos
      .getByRole('group', { name: 'Labels' })
      .getByText('bug', { exact: true })
      .click();
    await expect(blocoCampos.getByRole('checkbox', { name: 'bug' })).toBeChecked();
    await blocoCampos.getByLabel('Entrega').fill('2026-12-30');
    await blocoCampos.getByLabel('Entrega').blur();
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByRole('button', { name: 'Criar tarefa' }).click();
    await expect(janela.getByRole('heading', { name: 'Cupom some ao recarregar' })).toBeVisible();

    await janela.getByRole('button', { name: 'Voltar para as tarefas' }).click();
    await main.getByRole('combobox', { name: 'Quadro' }).selectOption({ label: 'Só no Bayeux' });
    const nova = main.getByRole('article', { name: /^T-003 / });
    await expect(nova).toBeVisible();
    await expect(nova.getByTestId('campos-do-cartao')).toContainText('30/12');
    await nova.hover();
    await main.getByRole('button', { name: 'Mover T-003' }).click();
    await janela.getByRole('menuitem', { name: 'Enviar ao GitHub' }).click();
    const envio = janela.getByRole('dialog', { name: 'Enviar ao GitHub' });
    await expect(
      envio
        .getByRole('group', { name: `Labels de ${REPO}` })
        .getByRole('checkbox', { name: 'bug' }),
    ).toBeChecked();
    await envio.getByLabel('Coluna inicial').selectOption({ label: 'Ready' });
    await envio.getByRole('button', { name: 'Enviar', exact: true }).click();
    await expect(envio.getByText(/^Tudo enviado\./)).toBeVisible();
    await expect(envio.getByRole('link', { name: `${REPO}#4` })).toBeVisible();
    await envio.getByText('Fechar', { exact: true }).click();
    await expect(envio).toHaveCount(0);

    const criada = github.issues.find((i) => i.repo === REPO && i.number === 4)!;
    expect(criada).toMatchObject({ title: 'Cupom some ao recarregar', labels: ['bug'] });
    const item4 = board.itens.find((i) => i.repo === REPO && i.numero === 4)!;
    expect(item4.valores[campo('Status')]?.valor).toBe('Ready');
    expect(item4.valores[campo('Target date')]?.valor).toBe('2026-12-30');
    await main.getByRole('combobox', { name: 'Quadro' }).selectOption({ label: 'Wave Painel' });
    await ready.scrollIntoViewIfNeeded();
    await expect(ready.getByRole('article', { name: /^T-003 / })).toBeVisible();

    // 6. Importar de novo com as mesmas escolhas: tudo já está no Bayeux e nada se duplica.
    await main.getByRole('button', { name: 'Importar do GitHub' }).click();
    await expect(importar.getByRole('button', { name: 'Ler o board' })).toBeEnabled();
    await importar.getByLabel('GitHub Project').fill(LINK_VISAO);
    await importar.getByRole('button', { name: 'Ler o board' }).click();
    await expect(importar.getByLabel('Status', { exact: true })).toHaveValue('Ready');
    await importar.getByRole('button', { name: 'Buscar' }).click();
    await expect(encontradas.getByRole('listitem')).toHaveCount(1);
    await expect(encontradas.getByRole('listitem')).toContainText('já no Bayeux (T-003)');
    // Sem o Status: as três do usuário, todas já ligadas.
    await importar.getByLabel('Status', { exact: true }).selectOption('');
    await importar.getByRole('button', { name: 'Buscar' }).click();
    await expect(encontradas.getByRole('listitem')).toHaveCount(3);
    for (const [numero, codigo] of [
      [1, 'T-001'],
      [2, 'T-002'],
      [4, 'T-003'],
    ] as const) {
      const linha = encontradas.getByRole('listitem').filter({ hasText: `#${numero}` });
      await expect(linha).toContainText(`já no Bayeux (${codigo})`);
      await linha.getByRole('checkbox').check();
    }
    await importar.getByRole('button', { name: 'Importar 3 issues' }).click();
    await expect(importar).toHaveCount(0);
    expect(
      ((await daemon(home, 'GET', `/projetos/${projetoId}/tarefas`)) as unknown[]).length,
    ).toBe(3);
    expect(github.issues.filter((i) => i.repo === REPO)).toHaveLength(4);
    await expect(main.getByRole('article')).toHaveCount(3);

    await app.close();
  });
});
