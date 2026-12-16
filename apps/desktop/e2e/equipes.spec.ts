import { expect, test } from '@playwright/test';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirApp, simularEscolhaDePasta } from './app';

const EXEMPLO = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos', 'next-loja');

/** Equipe simulada (sem tokens): a revisão reprova na 1ª rodada e aprova na 2ª. */
const AMBIENTE = { BAYEUX_PROVEDOR: 'fake', BAYEUX_FAKE_ROTEIRO: 'equipe', BAYEUX_FAKE_ATRASO_MS: '60' };

/**
 * Pronto quando da v0.10 (parte automática, com o FakeProvider): a tarefa passa sozinha por estudo,
 * execução, revisão e testes, cada etapa um agente; a revisão reprova e a tarefa volta para a execução;
 * a faixa de rodadas abre a conversa de cada agente. O paralelo com travas está no teste do daemon
 * (equipes.test.ts); a parte com o Claude Code real, em docs/roteiros/v0.10.md.
 */
test.describe('v0.10 — equipes de agentes', () => {
  let raiz: string;
  let pasta: string;

  test.beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-e2e-equipes-'));
    pasta = join(raiz, 'next-loja');
    await cp(EXEMPLO, pasta, { recursive: true });
  });

  test.afterEach(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  test('a equipe padrão passa pelas etapas, volta para a execução quando a revisão reprova e entrega', async () => {
    const { app, janela } = await abrirApp(join(raiz, 'home'), AMBIENTE);
    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();
    await expect(janela.getByRole('heading', { name: 'next-loja' })).toBeVisible();

    // O projeto mostra a equipe padrão e a verificação ainda não confirmada.
    const cartao = janela.getByRole('region', { name: 'Equipe e verificação' });
    await expect(cartao.getByRole('combobox', { name: 'Equipe padrão das tarefas' })).toHaveValue('padrao');
    await expect(cartao).toContainText('Estudo (analista) → Execução (dev) → Revisão (revisor) → Testes (testador)');
    await expect(cartao).toContainText('Ainda não confirmada');

    await janela.getByRole('button', { name: 'Nova tarefa em next-loja' }).click();
    await janela.getByRole('radio', { name: 'Bug' }).click();
    await janela.getByLabel('Título').fill('Cupom vencido sem mensagem');
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByLabel(/O que acontece/).fill('Cupom vencido some sem aviso');
    await janela.getByLabel(/Como deveria funcionar/).fill('Mostra uma mensagem de cupom vencido');
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByRole('button', { name: 'Criar tarefa' }).click();

    // Na tela da tarefa, a seção Equipe mostra a do projeto.
    const detalhes = janela.getByRole('complementary', { name: 'Detalhes da tarefa' });
    await expect(detalhes.getByRole('combobox', { name: 'Equipe desta tarefa' })).toHaveValue('');
    await janela.getByRole('main').getByRole('button', { name: 'Iniciar com agente' }).click();

    // A aba acompanha o agente da vez; a faixa mostra as etapas e as rodadas.
    const painel = janela.getByRole('complementary', { name: 'Painel do agente' });
    const faixa = painel.getByTestId('faixa-equipe');
    await expect(faixa).toContainText('Equipe padrao');
    const conversa = painel.getByRole('log', { name: 'Conversa com o agente' });
    const entrega = conversa.getByRole('region', { name: 'Entrega para revisão' });
    await expect(entrega).toContainText('O checkout mostra "Este cupom venceu."', { timeout: 20_000 });
    await expect(painel.getByTestId('agente-da-conversa')).toContainText('testador · Testes');

    const rodadas = faixa.getByRole('list', { name: 'Etapas e rodadas da equipe' }).getByRole('button');
    // A execução continua na mesma conversa (rodada 2); a revisão começa de novo.
    await expect(rodadas).toHaveText(['Estudo', 'Execução2', 'Revisão', 'Revisão2', 'Testes']);
    await expect(rodadas.nth(2)).toHaveAttribute('title', /Reprovou: A mensagem deve ser a frase completa/);
    await expect(faixa).toContainText('Equipe entregou para revisão');
    await expect(detalhes).toContainText('1 de 3');

    // A conversa do revisor da 1ª rodada abre só leitura.
    await rodadas.nth(2).click();
    await expect(painel.getByTestId('agente-da-conversa')).toContainText('revisor · Revisão');
    await expect(painel).toContainText('só leitura');
    await expect(painel.getByRole('textbox', { name: 'Mensagem para o agente' })).toHaveCount(0);
    await painel.getByRole('button', { name: 'Voltar para a da vez' }).click();
    await expect(painel.getByTestId('agente-da-conversa')).toContainText('testador · Testes');

    // Aprovo a entrega: Pronto, como no agente único.
    await entrega.getByRole('button', { name: 'Aprovar' }).click();
    await expect(janela.getByRole('tablist', { name: 'Agentes' }).getByRole('tab', { name: /T-001/ }).getByRole('img', { name: 'Pronto' })).toBeVisible();
    expect(await readFile(join(pasta, 'src', 'cupom-vencido.ts'), 'utf8')).toContain('Este cupom venceu.');

    // O cartão no quadro tem altura padrão: a equipe e o retorno ficam no title (e na tarefa, em SecaoEquipe).
    await janela.getByRole('navigation', { name: 'Projeto next-loja' }).getByRole('button', { name: /Tarefas/ }).click();
    const cartaoTarefa = janela.getByRole('article', { name: /T-001 Cupom vencido/ });
    await expect(cartaoTarefa).toHaveAttribute('title', /Equipe: Equipe entregou para revisão/);
    await expect(cartaoTarefa).toHaveAttribute('title', /1 retorno\(s\) para a execução/);
    // Visível na tarefa (a seção Equipe).
    await cartaoTarefa.getByRole('button', { name: /^T-001 / }).click();
    const secao = janela.getByRole('main');
    await expect(secao.getByText('Retornos', { exact: true }).locator('xpath=following-sibling::dd[1]')).toHaveText(/^1 de /);
    await expect(secao.getByText('Agora', { exact: true }).locator('xpath=following-sibling::dd[1]')).toContainText('Equipe entregou para revisão');
    await app.close();
  });
});
