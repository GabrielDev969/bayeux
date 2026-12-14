import { expect, test } from '@playwright/test';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirApp, simularEscolhaDePasta } from './app';

const EXEMPLO = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos', 'next-loja');

/** Equipe e assistente simulados (sem tokens). */
const AMBIENTE = { BAYEUX_PROVEDOR: 'fake', BAYEUX_FAKE_ROTEIRO: 'equipe', BAYEUX_FAKE_ATRASO_MS: '40' };

/**
 * Ajuste da v0.10 (equipes configuráveis): monto uma equipe pelo chat "Montar com IA", vejo a proposta
 * no editor, aplico, confiro formulário e YAML iguais, e a tarefa roda com a etapa própria de UX.
 */
test.describe('v0.10 — equipes configuráveis', () => {
  let raiz: string;
  let pasta: string;

  test.beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-e2e-equipes-config-'));
    pasta = join(raiz, 'next-loja');
    await cp(EXEMPLO, pasta, { recursive: true });
  });

  test.afterEach(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  test('monta a equipe com IA, aplica, edita no formulário e no YAML, e a tarefa passa pela etapa de UX', async () => {
    const { app, janela } = await abrirApp(join(raiz, 'home'), AMBIENTE);
    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();
    await expect(janela.getByRole('heading', { name: 'next-loja' })).toBeVisible();

    const cartao = janela.getByRole('region', { name: 'Equipe e verificação' });
    // Agentes embutidos à vista.
    await expect(cartao.getByTestId('agente-dev-completo')).toContainText('embutido');

    // Nova equipe a partir do modelo padrão: abre o editor com o chat ao lado.
    await cartao.getByRole('button', { name: 'Nova equipe' }).click();
    await janela.getByRole('textbox', { name: 'Id da equipe' }).fill('com-ux');
    await janela.getByRole('button', { name: 'Criar' }).click();
    const dialogo = janela.getByRole('dialog', { name: 'Equipe com-ux' });
    const editor = dialogo.getByTestId('editor-equipe');
    await expect(editor.getByTestId('etapa-revisao')).toBeVisible();

    // Peço à IA; ela propõe o agente novo e a equipe com a etapa de UX.
    const chat = dialogo.getByTestId('chat-assistente');
    await chat.getByRole('button', { name: /revisão de UX e acessibilidade/ }).click();
    const proposta = chat.getByTestId('proposta-equipe-com-ux');
    await expect(proposta).toBeVisible({ timeout: 15_000 });
    await expect(chat.getByTestId('proposta-agente-revisor-ux')).toBeVisible();
    await expect(proposta.getByLabel('Diferenças da proposta')).toContainText('+       tipo: julgamento');

    // "Ver no editor" leva a proposta ao formulário, sem gravar.
    await proposta.getByRole('button', { name: 'Ver no editor' }).click();
    await expect(editor.getByTestId('etapa-ux')).toContainText('UX e acessibilidade');

    // Aplicar grava a equipe e o agente novo.
    await proposta.getByRole('button', { name: 'Aplicar' }).click();
    await expect(proposta).toContainText('aplicada');
    expect(await readFile(join(pasta, '.bayeux', 'equipes', 'com-ux.yaml'), 'utf8')).toContain('tipo: julgamento');
    expect(await readFile(join(pasta, '.bayeux', 'agentes', 'revisor-ux.md'), 'utf8')).toContain('max_voltas: 10');

    // Formulário e YAML mostram a mesma equipe: renomeio no formulário e vejo no YAML.
    await editor.getByTestId('etapa-ux').getByRole('button', { name: /^3\. UX e acessibilidade/ }).click();
    await editor.getByRole('textbox', { name: 'Nome da etapa' }).fill('UX e a11y');
    await editor.getByRole('radio', { name: 'YAML' }).click();
    await expect(editor.getByRole('textbox', { name: 'YAML da equipe' })).toContainText('nome: UX e a11y');
    await editor.getByRole('radio', { name: 'Formulário' }).click();
    await expect(editor.getByTestId('etapa-ux')).toContainText('UX e a11y');
    await dialogo.getByRole('button', { name: 'Salvar' }).click();
    await expect(dialogo).toHaveCount(0);
    expect(await readFile(join(pasta, '.bayeux', 'equipes', 'com-ux.yaml'), 'utf8')).toContain('nome: UX e a11y');

    // Viro a equipe padrão do projeto; o cartão mostra a etapa nova.
    await cartao.getByRole('combobox', { name: 'Equipe padrão das tarefas' }).selectOption('com-ux');
    await expect(cartao).toContainText('UX e a11y (revisor-ux)');

    // A tarefa roda com a equipe nova e passa pela etapa de UX.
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
    await janela.getByRole('main').getByRole('button', { name: 'Iniciar com agente' }).click();

    const painel = janela.getByRole('complementary', { name: 'Painel do agente' });
    const faixa = painel.getByTestId('faixa-equipe');
    await expect(faixa).toContainText('Equipe com-ux');
    await expect(painel.getByRole('log', { name: 'Conversa com o agente' }).getByRole('region', { name: 'Entrega para revisão' })).toBeVisible({
      timeout: 25_000,
    });
    const rodadas = faixa.getByRole('list', { name: 'Etapas e rodadas da equipe' }).getByRole('button');
    await expect(rodadas.filter({ hasText: 'UX e a11y' }).first()).toBeVisible();
    await expect(rodadas.first()).toHaveText('Estudo');
    await app.close();
  });
});
