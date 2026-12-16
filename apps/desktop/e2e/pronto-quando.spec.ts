import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirApp, simularEscolhaDePasta } from './app';

/**
 * Pronto quando da v0.1: abrir uma pasta, ver o projeto na lista,
 * fechar e reabrir o app e ele lembrar dos projetos.
 */
test.describe('v0.1 — abrir pasta e lembrar após reabrir', () => {
  let raiz: string;
  let bayeuxHome: string;
  let pastaProjeto: string;

  test.beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-e2e-'));
    bayeuxHome = join(raiz, 'home');
    pastaProjeto = join(raiz, 'loja-exemplo');
    await mkdir(pastaProjeto, { recursive: true });
    await writeFile(join(pastaProjeto, 'package.json'), JSON.stringify({ dependencies: { next: '^16.0.0' } }));
  });

  test.afterEach(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  test('abre uma pasta, lista o projeto e lembra dele depois de reabrir', async () => {
    // 1ª execução: lista vazia, abre a pasta.
    const primeira = await abrirApp(bayeuxHome);
    const { janela } = primeira;
    await expect(janela.getByText('Nenhum projeto ainda.')).toBeVisible();

    await simularEscolhaDePasta(primeira.app, pastaProjeto);
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();

    // O projeto fica em foco na janela (seletor, título) e aparece entre os projetos do seletor.
    await expect(janela.getByRole('button', { name: 'Projeto em foco: loja-exemplo. Trocar projeto' })).toBeVisible();
    await expect(janela).toHaveTitle('loja-exemplo — Bayeux');
    await expect(janela.getByRole('heading', { name: 'loja-exemplo' })).toBeVisible();
    await expect(janela.getByRole('list', { name: 'Stack detectada' })).toContainText('next@16');

    // O manifesto foi criado na pasta do projeto.
    const manifesto = JSON.parse(readFileSync(join(pastaProjeto, '.bayeux', 'bayeux.json'), 'utf8'));
    expect(manifesto).toMatchObject({ nome: 'loja-exemplo', stack: { next: '16' } });

    // Fecha o app: o daemon também encerra e apaga daemon.json.
    await primeira.app.close();
    await expect.poll(() => existsSync(join(bayeuxHome, 'daemon.json'))).toBe(false);

    // 2ª execução: o projeto continua na lista.
    const segunda = await abrirApp(bayeuxHome);
    await expect(segunda.janela.getByRole('list', { name: 'Lista de projetos' })).toContainText('loja-exemplo');
    await segunda.janela.getByRole('button', { name: 'Escolher projeto' }).click();
    await expect(segunda.janela.getByRole('menuitem', { name: 'loja-exemplo', exact: true })).toBeVisible();
    await segunda.app.close();
  });

  test('a janela roda isolada: sem Node na tela e só a ponte mínima exposta', async () => {
    const { app, janela } = await abrirApp(bayeuxHome);
    const naTela = await janela.evaluate(() => ({
      require: typeof (globalThis as { require?: unknown }).require,
      process: typeof (globalThis as { process?: unknown }).process,
      ponte: Object.keys((window as unknown as { bayeux: object }).bayeux).sort(),
      origem: location.origin,
    }));
    // `contextBridge` só funciona com contextIsolation ligado: a ponte existir já prova o isolamento.
    expect(naTela).toEqual({ require: 'undefined', process: 'undefined', ponte: ['ajustesMicrofone', 'aoAbrirLimites', 'aoAbrirTarefa', 'arrastarPrint', 'conexao', 'definirIcone', 'escolherArquivo', 'escolherPasta', 'escolherPdf', 'microfone', 'mostrarPrint', 'novaJanela'], origem: 'app://bayeux' });
    await app.close();
  });
});
