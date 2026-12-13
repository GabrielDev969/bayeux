import { expect, test } from '@playwright/test';
import { appendFile, cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirApp, simularEscolhaDePasta } from './app';

const EXEMPLO = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos', 'next-loja');

/**
 * Pronto quando da v0.3 (parte automática): o app gera as instruções e os agentes no formato
 * do Claude Code, edita a fonte e trata a edição à mão de um arquivo gerado.
 * A parte manual (`/context` e `/agents` no terminal) está em docs/roteiros/v0.3.md.
 */
test.describe('v0.3 — instruções para IA', () => {
  let raiz: string;
  let pasta: string;
  const ler = (c: string) => readFile(join(pasta, c), 'utf8');

  test.beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-e2e-instrucoes-'));
    pasta = join(raiz, 'next-loja');
    await cp(EXEMPLO, pasta, { recursive: true });
  });

  test.afterEach(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  test('gera, edita a fonte e traz para a fonte uma edição feita à mão', async () => {
    const { app, janela } = await abrirApp(join(raiz, 'home'));
    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();
    await expect(janela.getByRole('heading', { name: 'next-loja' })).toBeVisible();

    // Gerar.
    await janela.getByRole('main').getByRole('button', { name: 'Instruções para IA' }).click();
    await expect(
      janela.getByRole('navigation', { name: 'Projeto next-loja' }).getByRole('button', { name: 'Instruções para IA' }),
    ).toHaveAttribute('aria-current', 'page');
    await janela.getByRole('button', { name: 'Gerar instruções' }).click();
    await expect(janela.getByRole('status', { name: 'Resultado da geração' })).toContainText('criados');
    const lista = janela.getByRole('navigation', { name: 'Arquivos de instruções' });
    await expect(lista.getByRole('button', { name: 'revisor', exact: true })).toBeVisible();
    await expect(lista.getByRole('button', { name: '.claude/agents/explore.md' })).toBeVisible();
    expect(await ler('CLAUDE.md')).toContain('@AGENTS.md');
    expect(await ler('.claude/agents/explore.md')).toContain('model: haiku');
    expect(JSON.parse(await ler('.claude/settings.json')).permissions.deny).toContain('Read(node_modules/**)');

    // Formulário do projeto.md.
    await lista.getByRole('button', { name: 'Descrição do projeto' }).click();
    await janela.getByLabel('O que é').fill('Loja de exemplo para testar o Bayeux.');
    await janela.getByRole('button', { name: 'Salvar descrição' }).click();
    await expect(janela.getByRole('status').filter({ hasText: 'Salvo.' })).toBeVisible();
    expect(await ler('.bayeux/projeto.md')).toContain('Loja de exemplo para testar o Bayeux.');

    // Editar o AGENTS.md no editor e salvar com o atalho.
    await lista.getByRole('button', { name: 'AGENTS.md', exact: true }).click();
    const editor = janela.getByRole('textbox', { name: 'Conteúdo de AGENTS.md' });
    await expect(editor).toContainText('# next-loja');
    await editor.click();
    await janela.keyboard.press('ControlOrMeta+End');
    await janela.keyboard.type('\n- Nunca usar any no TypeScript.');
    await janela.keyboard.press('ControlOrMeta+s');
    await expect.poll(() => ler('AGENTS.md')).toContain('- Nunca usar any no TypeScript.');

    // Edição à mão num gerado: aviso, diff e "trazer para a fonte".
    await appendFile(join(pasta, 'CLAUDE.md'), '\nResponda sempre em português.\n');
    await janela.evaluate(() => window.dispatchEvent(new Event('focus')));
    const claudeMd = lista.locator('button[title="CLAUDE.md"]');
    await expect(claudeMd).toContainText('Editado à mão');
    await claudeMd.click();
    const aviso = janela.getByRole('region', { name: 'Edição feita à mão' });
    await expect(aviso).toBeVisible();
    await expect(janela.getByRole('textbox', { name: 'Conteúdo de CLAUDE.md' }).getByRole('insertion')).toContainText('Responda sempre em português.');
    await aviso.getByRole('button', { name: 'Trazer para a fonte' }).click();
    await expect(aviso).toBeHidden();
    expect(await ler('.bayeux/adaptadores/claude-code/CLAUDE.md')).toContain('Responda sempre em português.');
    expect(await ler('CLAUDE.md')).toContain('Responda sempre em português.');
    await expect(janela.getByText('Tudo em dia')).toBeVisible();

    await app.close();
  });
});
