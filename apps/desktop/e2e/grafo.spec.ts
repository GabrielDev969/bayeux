import { expect, test } from '@playwright/test';
import { appendFile, cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirApp, simularEscolhaDePasta } from './app';

const EXEMPLO = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos', 'next-loja');

/**
 * Pronto quando da v0.2: o projeto gera o grafo navegável e
 * mudar um arquivo atualiza só os nós dele.
 */
test.describe('v0.2 — grafo do projeto', () => {
  let raiz: string;
  let pastaProjeto: string;

  test.beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-e2e-grafo-'));
    pastaProjeto = join(raiz, 'next-loja');
    await cp(EXEMPLO, pastaProjeto, { recursive: true });
  });

  test.afterEach(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  test('indexa, busca, mostra a nota e atualiza só o nó do arquivo alterado', async () => {
    const { app, janela } = await abrirApp(join(raiz, 'home'));
    await simularEscolhaDePasta(app, pastaProjeto);
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();
    await expect(janela.getByRole('heading', { name: 'next-loja' })).toBeVisible();

    // Abre o grafo do projeto em foco: ele nunca foi indexado, então indexa sozinho.
    await janela.getByRole('button', { name: 'Ver grafo' }).click();
    await expect(janela.getByRole('navigation', { name: 'Projeto next-loja' }).getByRole('button', { name: 'Grafo' })).toHaveAttribute('aria-current', 'page');
    await expect(janela.getByText(/^\d+ nós · indexado/)).toBeVisible({ timeout: 30_000 });
    await expect(janela.getByTestId('visao-grafo').locator('canvas').first()).toBeVisible();
    await expect(janela.getByRole('group', { name: 'Filtrar por tipo' }).getByRole('button', { name: /Tela/ })).toBeVisible();

    // Busca (sem acento e sem diferenciar maiúsculas) e abre a nota.
    await janela.getByRole('combobox', { name: 'Buscar nó' }).fill('CHÉCKOUT');
    await janela.getByRole('listbox', { name: 'Resultados da busca' }).getByRole('option', { name: '/checkout Tela' }).click();
    const nota = janela.getByRole('complementary', { name: 'Nota do nó' });
    await expect(nota.getByRole('heading', { name: '/checkout' })).toBeVisible();
    await expect(nota.getByRole('list', { name: 'Arquivos do nó' })).toContainText('src/app/(loja)/checkout/page.tsx');
    await expect(nota).toContainText('.bayeux/grafo/telas/tela-checkout.md');

    // Um link da nota seleciona outro nó.
    await nota.getByRole('button', { name: /POST \/api\/pagamentos/ }).first().click();
    await expect(nota.getByRole('heading', { name: 'POST /api/pagamentos' })).toBeVisible();
    await expect(nota.getByRole('list', { name: 'Arquivos do nó' })).toContainText('src/app/api/pagamentos/route.ts:6-10');

    // Mudar um arquivo no disco: só o nó dele fica desatualizado e depois é atualizado.
    await janela.getByRole('combobox', { name: 'Buscar nó' }).fill('src/lib');
    await janela.getByRole('listbox', { name: 'Resultados da busca' }).getByRole('option', { name: /^src\/lib/ }).click();
    await expect(nota.getByRole('heading', { name: 'src/lib' })).toBeVisible();
    // A marca "desatualizado" dura só até a reindexação (cerca de 0,5 s): um observador na página a registra.
    await janela.evaluate(() => {
      const painel = document.querySelector('aside[aria-label="Nota do nó"]')!;
      const marca = window as unknown as { viuDesatualizado: boolean };
      marca.viuDesatualizado = false;
      new MutationObserver(() => {
        if (painel.textContent?.includes('desatualizado')) marca.viuDesatualizado = true;
      }).observe(painel, { subtree: true, childList: true, characterData: true });
    });
    await appendFile(join(pastaProjeto, 'src', 'lib', 'dinheiro.ts'), '\nexport function somarFrete(v: number): number {\n  return v + 990;\n}\n');
    await expect(nota).toContainText('somarFrete', { timeout: 15_000 });
    await expect(nota.getByText('desatualizado')).toBeHidden();
    expect(await janela.evaluate(() => (window as unknown as { viuDesatualizado: boolean }).viuDesatualizado)).toBe(true);

    await app.close();
  });
});
