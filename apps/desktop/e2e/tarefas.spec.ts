import { expect, test } from '@playwright/test';
import { access, cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirApp, simularEscolhaDePasta } from './app';

const EXEMPLO = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos', 'next-loja');

/**
 * Pronto quando da v0.4 (parte automática): uma tarefa de bug criada pelo formulário gera a pasta
 * e um prompt que cita notas e arquivos reais do grafo; o status muda à mão no Kanban.
 * A parte manual (colar o prompt no Claude Code do terminal) está em docs/roteiros/v0.4.md.
 */
test.describe('v0.4 — gerador de prompt e tarefas', () => {
  let raiz: string;
  let pasta: string;

  test.beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-e2e-tarefas-'));
    pasta = join(raiz, 'next-loja');
    await cp(EXEMPLO, pasta, { recursive: true });
  });

  test.afterEach(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  test('cria uma tarefa de bug pelo formulário e muda o status no Kanban', async () => {
    const { app, janela } = await abrirApp(join(raiz, 'home'));
    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();
    await expect(janela.getByRole('heading', { name: 'next-loja' })).toBeVisible();

    // O grafo precisa existir para o seletor "Onde".
    await janela.getByRole('button', { name: 'Ver grafo' }).click();
    await expect(janela.getByRole('group', { name: 'Filtrar por tipo' }).getByRole('button', { name: /Tela/ })).toBeVisible();

    // 1. Tipo e título.
    await janela.getByRole('button', { name: 'Nova tarefa em next-loja' }).click();
    await expect(janela.getByRole('heading', { name: 'Nova tarefa · next-loja' })).toBeVisible();
    await janela.getByRole('radio', { name: 'Bug' }).click();
    await janela.getByLabel('Título').fill('Total do carrinho errado com cupom');
    await janela.getByRole('button', { name: 'Continuar' }).click();

    // 2. Onde: a tela do checkout e um componente dela.
    const telas = janela.getByRole('list', { name: 'Telas do projeto' });
    await telas.getByRole('checkbox', { name: '/checkout' }).check();
    await telas.getByRole('button', { name: 'Expandir /checkout' }).click();
    await telas.getByRole('checkbox', { name: /BotaoPagar/ }).check();
    await expect(janela.getByRole('list', { name: 'Lugares escolhidos' }).getByRole('listitem')).toHaveCount(2);
    await janela.getByRole('button', { name: 'Continuar' }).click();

    // 3. Detalhes: sem os obrigatórios não avança.
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await expect(janela.getByRole('alert').filter({ hasText: 'O que acontece' })).toBeVisible();
    await janela.getByLabel(/O que acontece/).fill('O total ignora o cupom');
    await janela.getByLabel(/Como deveria funcionar/).fill('O total aplica o desconto');
    await janela.getByLabel('Passos para reproduzir').fill('1. Adicione um produto\n2. Aplique o cupom DEZ');
    await janela.getByRole('button', { name: 'Continuar' }).click();

    // 4. Complexidade sugerida, com motivos.
    await expect(janela.getByText(/Sugestão do Bayeux:/)).toBeVisible();
    await janela.getByRole('radio', { name: /média/ }).click();
    await janela.getByRole('button', { name: 'Continuar' }).click();

    // 5. Prompt gerado e criar.
    const editor = janela.getByRole('textbox', { name: 'Prompt gerado' });
    await expect(editor).toContainText('# Tarefa T-001 — Bug: Total do carrinho errado com cupom');
    await expect(editor).toContainText('Contexto: leia .bayeux/grafo/telas/tela-checkout.md');
    await expect(editor).toContainText('Complexidade: média');
    await janela.getByRole('button', { name: 'Criar tarefa' }).click();

    // A página da tarefa abre no centro, com o status (a barra de abas dos agentes só aparece com agentes; a da tarefa tem nome próprio).
    await expect(janela.getByRole('heading', { name: 'Total do carrinho errado com cupom' })).toBeVisible();
    await expect(janela.getByRole('button', { name: 'Status: Na fila. Mudar status' })).toBeVisible();
    await expect(janela.getByRole('tablist', { name: 'Agentes' })).toHaveCount(0);

    // Pasta e prompt no disco, citando arquivos que existem.
    const tarefas = await readdir(join(pasta, '.bayeux', 'tarefas'));
    expect(tarefas).toEqual(['T-001-total-do-carrinho-errado-com-cupom']);
    const dir = join(pasta, '.bayeux', 'tarefas', tarefas[0]!);
    expect((await readdir(dir)).sort()).toEqual(['estudo.md', 'execucao.md', 'pedido.md', 'revisao.md', 'testes.md']);
    const pedido = await readFile(join(dir, 'pedido.md'), 'utf8');
    const citados = [
      ...(/^Contexto: leia (.+)$/m.exec(pedido)?.[1]?.split(/, | e /) ?? []),
      ...(/^Arquivos prováveis: (.+)$/m.exec(pedido)?.[1]?.split(', ') ?? []),
    ];
    expect(citados.length).toBeGreaterThanOrEqual(2);
    for (const c of citados) await access(join(pasta, c));
    expect(await readdir(join(pasta, '.bayeux', 'prompts'))).toHaveLength(1);

    // Kanban (colunas do projeto, v0.13): mover pelo menu e arrastando.
    await janela.getByRole('button', { name: 'Voltar para as tarefas' }).click();
    const quadro = janela.getByRole('main');
    const cartao = quadro.getByRole('article', { name: /T-001/ });
    await expect(quadro.getByRole('region', { name: 'Na fila' }).getByRole('article')).toHaveCount(1);
    await cartao.hover();
    await quadro.getByRole('button', { name: 'Mover T-001' }).click();
    await janela.getByRole('menuitem', { name: 'Trabalhando' }).click();
    await expect(quadro.getByRole('region', { name: 'Trabalhando' }).getByRole('article')).toHaveCount(1);
    // A coluna "Trabalhando" não inicia o agente: o estado interno continua na fila e o cartão mostra isso.
    await expect(cartao.getByTestId('selo-estado')).toHaveText('Agente: Na fila');

    const alca = quadro.getByRole('button', { name: 'Arrastar T-001' });
    // Coluna vizinha, visível sem rolar o quadro.
    const destino = quadro.getByRole('region', { name: 'Aguardando você' });
    const de = (await alca.boundingBox())!;
    const para = (await destino.boundingBox())!;
    await janela.mouse.move(de.x + de.width / 2, de.y + de.height / 2);
    await janela.mouse.down();
    await janela.mouse.move(de.x + 30, de.y + 10, { steps: 5 });
    await janela.mouse.move(para.x + para.width / 2, para.y + 60, { steps: 15 });
    await janela.mouse.up();
    await expect(destino.getByRole('article')).toHaveCount(1);

    // O cartão abre a página da tarefa com o status do papel da coluna. Logo depois de soltar, o dnd-kit descarta um clique
    // (para o soltar não virar clique) e libera num setTimeout: com a tela ocupada, o clique imediato do teste
    // pode cair nessa janela. Uma pessoa não clica tão rápido; o teste repete o clique até a tarefa abrir.
    const status = janela.getByRole('button', { name: 'Status: Aguardando você. Mudar status' });
    await expect(async () => {
      if (!(await status.isVisible())) await destino.getByRole('button', { name: /^T-001 Total do carrinho/ }).click({ timeout: 1000 });
      await expect(status).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10_000 });

    // Paleta de comandos.
    await janela.keyboard.press('ControlOrMeta+k');
    const paleta = janela.getByRole('dialog', { name: 'Paleta de comandos' });
    await paleta.getByRole('combobox').fill('checkout');
    await paleta.getByRole('option', { name: /\/checkout/ }).first().click();
    await expect(janela.getByRole('navigation', { name: 'Projeto next-loja' }).getByRole('button', { name: 'Grafo' })).toHaveAttribute('aria-current', 'page');
    await expect(janela.getByRole('complementary', { name: 'Nota do nó' }).getByRole('heading', { name: '/checkout' })).toBeVisible();

    await app.close();
  });

  test('sem projeto em foco, "Nova tarefa" pergunta o projeto; cada janela fica com o seu', async () => {
    const outra = join(raiz, 'outra-loja');
    await cp(EXEMPLO, outra, { recursive: true });
    const { app, janela } = await abrirApp(join(raiz, 'home'));

    // Dois projetos abertos; volta para a lista, sem foco.
    for (const p of [pasta, outra]) {
      await simularEscolhaDePasta(app, p);
      await janela.getByRole('button', { name: 'Abrir pasta' }).first().click();
      await expect(janela.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(p === pasta ? 'next-loja' : 'outra-loja');
      await janela.getByRole('button', { name: 'Todos os projetos' }).click();
    }

    // O projeto em foco continua o último; ao trocar, a página segue no outro projeto.
    await expect(janela.getByRole('button', { name: 'Projeto em foco: outra-loja. Trocar projeto' })).toBeVisible();
    await janela.getByRole('button', { name: 'Projeto em foco: outra-loja. Trocar projeto' }).click();
    await janela.getByRole('menuitem', { name: 'next-loja', exact: true }).click();
    await expect(janela).toHaveTitle('next-loja — Bayeux');

    // Outra janela, já com o outro projeto em foco.
    await janela.getByRole('button', { name: 'Projeto em foco: next-loja. Trocar projeto' }).click();
    const [segunda] = await Promise.all([app.waitForEvent('window'), janela.getByRole('menuitem', { name: 'Abrir outra-loja em nova janela' }).click()]);
    await expect(segunda.getByRole('button', { name: 'Projeto em foco: outra-loja. Trocar projeto' })).toBeVisible();
    await expect(segunda.getByRole('heading', { name: 'outra-loja' })).toBeVisible();
    await expect(segunda).toHaveTitle('outra-loja — Bayeux');
    // A primeira janela não mudou.
    await expect(janela.getByRole('button', { name: 'Projeto em foco: next-loja. Trocar projeto' })).toBeVisible();

    // Janela nova, sem foco: "Nova tarefa" pergunta o projeto antes do formulário.
    const [terceira] = await Promise.all([app.waitForEvent('window'), janela.keyboard.press('ControlOrMeta+Shift+n')]);
    await expect(terceira.getByRole('status').getByText('Daemon conectado')).toBeVisible();
    await expect(terceira.getByRole('button', { name: 'Escolher projeto' })).toBeVisible();
    await terceira.getByRole('button', { name: 'Nova tarefa', exact: true }).click();
    await expect(terceira.getByRole('heading', { name: 'Para qual projeto é a tarefa?' })).toBeVisible();
    await terceira.getByRole('list', { name: 'Escolher projeto' }).getByRole('button', { name: /outra-loja/ }).click();
    await expect(terceira.getByRole('heading', { name: 'Nova tarefa · outra-loja' })).toBeVisible();
    await expect(terceira.getByRole('button', { name: 'Projeto em foco: outra-loja. Trocar projeto' })).toBeVisible();

    await app.close();
  });
});
