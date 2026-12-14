import { expect, test } from '@playwright/test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirApp, simularEscolhaDePasta } from './app';

/**
 * Pronto quando da v0.7: crio o agente "revisor-js" uma vez, ele aparece como sugestão em um projeto JS
 * e não aparece em um projeto Java. A parte manual está em docs/roteiros/v0.7.md.
 */
test.describe('v0.7 — biblioteca global', () => {
  let raiz: string;
  let pastaJs: string;
  let pastaJava: string;

  test.beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-e2e-biblioteca-'));
    pastaJs = join(raiz, 'loja-js');
    pastaJava = join(raiz, 'api-java');
    await mkdir(pastaJs, { recursive: true });
    await mkdir(pastaJava, { recursive: true });
    await writeFile(join(pastaJs, 'package.json'), JSON.stringify({ dependencies: { next: '^16.0.0' } }));
    await writeFile(join(pastaJava, 'pom.xml'), '<project><modelVersion>4.0.0</modelVersion></project>\n');
  });

  test.afterEach(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  test('revisor-js criado uma vez aparece no projeto JS e não no projeto Java', async () => {
    const { app, janela } = await abrirApp(join(raiz, 'home'), { BAYEUX_PROVEDOR: 'fake', BAYEUX_EQUIPE_PADRAO: 'agente-unico' });
    const lateral = janela.getByRole('complementary', { name: 'Barra lateral' });

    // Cria o agente na biblioteca.
    await lateral.getByRole('button', { name: 'Biblioteca' }).click();
    await janela.getByRole('button', { name: 'Criar o primeiro item' }).click();
    await janela.getByRole('textbox', { name: 'Id', exact: true }).fill('revisor-js');
    await janela.getByRole('textbox', { name: 'Descrição', exact: true }).fill('Revisão de bugs, segurança e padrões em JS/TS');
    const linguagens = janela.getByRole('group', { name: 'Linguagens do item' });
    await linguagens.getByRole('button', { name: 'JavaScript' }).click();
    await linguagens.getByRole('button', { name: 'TypeScript' }).click();
    await janela.getByRole('button', { name: 'Criar', exact: true }).click();
    const itens = janela.getByRole('navigation', { name: 'Itens da biblioteca' });
    await expect(itens.getByRole('button', { name: /revisor-js/ })).toBeVisible();
    const meta = JSON.parse(await readFile(join(raiz, 'home', 'biblioteca', 'agentes', 'revisor-js', 'bayeux.item.json'), 'utf8'));
    expect(meta).toMatchObject({ id: 'revisor-js', tipo: 'agente', versao: '1.0.0', linguagens: ['js', 'ts'] });

    // Projeto JS: aparece como sugestão e entra no projeto.
    await simularEscolhaDePasta(app, pastaJs);
    await lateral.getByRole('button', { name: 'Abrir pasta' }).click();
    await expect(janela.getByRole('heading', { name: 'loja-js' })).toBeVisible();
    await janela.getByRole('main').getByRole('button', { name: 'Instruções para IA' }).click();
    const faixa = janela.getByRole('status', { name: 'Biblioteca neste projeto' });
    await expect(faixa).toContainText('1 sugestão');
    await faixa.getByRole('button', { name: 'Ver biblioteca' }).click();
    const sugestoes = janela.getByRole('region', { name: 'Sugestões da biblioteca' });
    await expect(sugestoes).toContainText('revisor-js');
    await sugestoes.getByRole('button', { name: 'Adicionar revisor-js' }).click();
    await expect(janela.getByRole('region', { name: 'Itens adicionados da biblioteca' })).toContainText('revisor-js');
    await expect.poll(() => readFile(join(pastaJs, '.bayeux', 'agentes', 'revisor-js.md'), 'utf8').catch(() => '')).toContain('papel:');
    const manifesto = JSON.parse(await readFile(join(pastaJs, '.bayeux', 'bayeux.json'), 'utf8'));
    expect(manifesto.biblioteca.agentes).toEqual(['revisor-js@1.0.0']);
    await janela.keyboard.press('Escape');

    // Projeto Java: não aparece.
    await simularEscolhaDePasta(app, pastaJava);
    await lateral.getByRole('button', { name: 'Abrir pasta' }).click();
    await expect(janela.getByRole('heading', { name: 'api-java' })).toBeVisible();
    await janela.getByRole('main').getByRole('button', { name: 'Instruções para IA' }).click();
    const faixaJava = janela.getByRole('status', { name: 'Biblioteca neste projeto' });
    await expect(faixaJava).toContainText('nada para este projeto ainda');
    await expect(faixaJava).toContainText('Java');
    await faixaJava.getByRole('button', { name: 'Ver biblioteca' }).click();
    await expect(janela.getByRole('region', { name: 'Sugestões da biblioteca' })).toContainText('Nada novo para sugerir');
    await expect(janela.getByRole('region', { name: 'Sugestões da biblioteca' })).not.toContainText('revisor-js');

    await app.close();
  });
});
