import { expect, test, type Page } from '@playwright/test';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirApp, simularEscolhaDePasta } from './app';

const EXEMPLO = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos', 'next-loja');

/** Claude Code falso: `auth status --json` lê a marca de login do perfil; `auth logout` a apaga. */
const CLAUDE_FALSO = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.CLAUDE_CONFIG_DIR;
const args = process.argv.slice(2).join(' ');
const marca = dir ? path.join(dir, 'logado.json') : null;
if (args === 'auth status --json') {
  if (marca && fs.existsSync(marca)) { process.stdout.write(fs.readFileSync(marca, 'utf8')); process.exit(0); }
  process.stdout.write(JSON.stringify({ loggedIn: !dir, email: dir ? null : 'maquina@exemplo.com', subscriptionType: dir ? null : 'team' }));
  process.exit(dir ? 1 : 0);
}
if (args === 'auth logout') { if (marca) fs.rmSync(marca, { force: true }); process.exit(0); }
process.exit(2);
`;

/** Login falso: pede um código no terminal e grava a marca de login no perfil da conta. */
const LOGIN_FALSO = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
process.stdout.write('Abra o navegador e cole o codigo: ');
let lido = '';
process.stdin.setRawMode && process.stdin.setRawMode(true);
process.stdin.on('data', (d) => {
  lido += String(d);
  process.stdout.write(String(d));
  if (!/[\\r\\n]/.test(lido)) return;
  fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'logado.json'), JSON.stringify({ loggedIn: true, email: 'pessoal@exemplo.com', subscriptionType: 'pro' }));
  process.stdout.write('\\r\\nLogin successful.\\r\\n');
  process.exit(0);
});
`;

async function novaTarefa(janela: Page, titulo: string, conta?: string): Promise<void> {
  await janela.getByRole('button', { name: 'Nova tarefa em next-loja' }).click();
  await janela.getByRole('radio', { name: 'Bug' }).click();
  await janela.getByLabel('Título').fill(titulo);
  await janela.getByRole('button', { name: 'Continuar' }).click();
  await janela.getByRole('button', { name: 'Continuar' }).click();
  await janela.getByLabel(/O que acontece/).fill('Algo falha');
  await janela.getByLabel(/Como deveria funcionar/).fill('Não falhar');
  await janela.getByRole('button', { name: 'Continuar' }).click();
  await janela.getByRole('button', { name: 'Continuar' }).click();
  await expect(janela.getByRole('textbox', { name: 'Prompt gerado' })).toContainText('T-00');
  if (conta) {
    await janela.getByRole('button', { name: /^Conta da tarefa: .*Trocar conta$/ }).click();
    await janela.getByRole('menuitem', { name: new RegExp(`^${conta}`) }).click();
    await expect(janela.getByRole('button', { name: `Conta da tarefa: ${conta}. Trocar conta` })).toBeVisible();
  }
  await janela.getByRole('button', { name: 'Abrir em nova conversa' }).click();
}

/**
 * Pronto quando da v0.5.1 (parte automática, com o agente simulado e um Claude Code falso): conecto uma
 * segunda conta pelo terminal do app, escolho uma para o projeto e outra para uma tarefa, as duas
 * conversas rodam ao mesmo tempo marcadas com a sua conta, lado a lado e no modo foco; o grafo ganha
 * resumos escritos por IA. A parte com contas reais está em docs/roteiros/v0.5.1.md.
 */
test.describe('v0.5.1 — contas e refinamentos', () => {
  let raiz: string;
  let pasta: string;
  let falsos: string;

  test.beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-e2e-contas-'));
    pasta = join(raiz, 'next-loja');
    await cp(EXEMPLO, pasta, { recursive: true });
    falsos = join(raiz, 'falsos');
    await mkdir(falsos);
    await writeFile(join(falsos, 'claude'), CLAUDE_FALSO);
    await writeFile(join(falsos, 'login'), LOGIN_FALSO);
    await chmod(join(falsos, 'claude'), 0o755);
    await chmod(join(falsos, 'login'), 0o755);
  });

  test.afterEach(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  test('duas contas: login pelo terminal, conta do projeto e da tarefa, conversas lado a lado e no modo foco, resumos do grafo', async () => {
    const { app, janela } = await abrirApp(join(raiz, 'home'), {
      BAYEUX_PROVEDOR: 'fake',
      BAYEUX_EQUIPE_PADRAO: 'agente-unico',
      BAYEUX_COFRE: 'memoria',
      BAYEUX_CLAUDE_BIN: join(falsos, 'claude'),
      BAYEUX_COMANDO_LOGIN: join(falsos, 'login'),
    });

    // Configurações → Contas → Adicionar conta → login no terminal do app.
    await janela.getByRole('button', { name: 'Configurações' }).click();
    const secao = janela.getByRole('region', { name: 'Contas' });
    await expect(secao.getByRole('list', { name: 'Contas conectadas' })).toContainText('Claude Code (padrão)');
    await secao.getByRole('button', { name: 'Adicionar conta' }).click();
    await janela.getByLabel('Nome').fill('Pessoal');
    await janela.getByRole('button', { name: 'Criar e conectar' }).click();
    const login = janela.getByRole('dialog', { name: 'Conectar Pessoal' });
    await expect(login).toContainText('cole o codigo', { timeout: 15_000 });
    await login.locator('.xterm').click();
    await janela.keyboard.type('abc123');
    await janela.keyboard.press('Enter');
    await expect(login.getByRole('status')).toContainText('Conectada: pessoal@exemplo.com', { timeout: 15_000 });
    await login.getByRole('button', { name: 'Concluir' }).click();
    await expect(secao.getByRole('list', { name: 'Contas conectadas' })).toContainText('Pessoal');

    // Projeto na conta padrão; uma tarefa na conta Pessoal, outra herdando a do projeto.
    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('button', { name: 'Todos os projetos' }).click();
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();
    await expect(janela.getByRole('heading', { name: 'next-loja' })).toBeVisible();
    await expect(janela.getByRole('button', { name: 'Conta do projeto: Claude Code (padrão). Trocar conta' })).toBeVisible();

    await novaTarefa(janela, 'Tarefa da conta pessoal', 'Pessoal');
    const abas = janela.getByRole('tablist', { name: 'Agentes' });
    await expect(abas.getByRole('tab', { name: /T-001/ })).toBeVisible();
    const painel = janela.getByRole('complementary', { name: 'Painel do agente' });
    await expect(painel.getByTestId('conta-da-conversa')).toHaveText('Pessoal');

    await novaTarefa(janela, 'Tarefa da conta do projeto');
    await expect(abas.getByRole('tab', { name: /T-002/ })).toBeVisible();
    await expect(painel.getByTestId('conta-da-conversa')).toHaveText('Claude Code (padrão)');

    // As duas rodam ao mesmo tempo (o agente simulado para no pedido de permissão de cada uma).
    await expect(janela.getByRole('contentinfo')).toContainText('2 aguardando você', { timeout: 15_000 });

    // Lado a lado: T-001 abre ao lado da T-002; cada coluna mostra a conta da sua conversa.
    await abas.getByRole('button', { name: 'Ações de T-001' }).click();
    await janela.getByRole('menuitem', { name: 'Abrir ao lado' }).click();
    const colunas = painel.getByTestId('colunas-conversa');
    await expect(colunas.getByRole('region', { name: /^Conversa T-/ })).toHaveCount(2);
    await expect(colunas.getByTestId('conta-da-conversa')).toHaveText(['Claude Code (padrão)', 'Pessoal']);

    // Modo foco: só as abas e as conversas; Esc volta.
    await janela.getByRole('button', { name: 'Modo foco' }).click();
    await expect(janela.locator('[data-modo-foco="true"]')).toBeVisible();
    await expect(janela.getByRole('navigation', { name: 'Projeto next-loja' })).toHaveCount(0);
    await expect(colunas.getByRole('region', { name: /^Conversa T-/ })).toHaveCount(2);
    await janela.keyboard.press('Escape');
    await expect(janela.locator('[data-modo-foco="true"]')).toHaveCount(0);
    await expect(janela.getByRole('navigation', { name: 'Projeto next-loja' })).toBeVisible();

    // Grafo: "Resumir com IA" mostra o custo antes; os resumos entram nas notas e na visão geral.
    await janela.getByRole('navigation', { name: 'Projeto next-loja' }).getByRole('button', { name: 'Grafo' }).click();
    await janela.getByRole('button', { name: /^Resumir com IA \(\d+\)$/ }).click();
    const dialogo = janela.getByRole('dialog', { name: 'Resumos escritos por IA' });
    await expect(dialogo).toContainText('Custo estimado');
    await expect(dialogo).toContainText('Claude Code (padrão)');
    await dialogo.getByRole('button', { name: /^Resumir \d+ nós$/ }).click();
    await expect(janela.getByRole('button', { name: 'Resumos com IA' })).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => readFile(join(pasta, '.bayeux', 'grafo', 'visao-geral.md'), 'utf8').catch(() => '')).toContain('Resumo simulado');

    await app.close();
  });
});
