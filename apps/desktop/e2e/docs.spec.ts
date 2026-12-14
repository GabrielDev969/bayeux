import { expect, test } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirApp, simularEscolhaDePasta } from './app';

/**
 * Pronto quando da v0.8 (parte da interface): crio o pacote do Stripe a partir de um link (servido aqui,
 * com llms.txt), reviso a prévia, salvo e adiciono o pacote ao projeto. A consulta do agente numa tarefa
 * está no teste de integração do daemon (docs.test.ts); a parte manual em docs/roteiros/v0.8.md.
 */
test.describe('v0.8 — documentação versionada', () => {
  let raiz: string;
  let projeto: string;
  let servidor: Server;
  let base: string;

  test.beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-e2e-docs-'));
    projeto = join(raiz, 'loja');
    await mkdir(join(projeto, 'node_modules', 'stripe'), { recursive: true });
    await writeFile(join(projeto, 'package.json'), JSON.stringify({ name: 'loja', dependencies: { stripe: '^17.2.0' } }));
    await writeFile(join(projeto, 'node_modules', 'stripe', 'package.json'), JSON.stringify({ version: '17.4.0' }));

    const paginas: Record<string, string> = {
      '/docs/webhooks.md': '# Webhooks\n\nUse stripe.webhooks.constructEvent para verificar a assinatura.',
      '/docs/checkout.md': '# Checkout\n\nUse stripe.checkout.sessions.create.',
    };
    servidor = createServer((req, res) => {
      const rota = (req.url ?? '').split('?')[0]!;
      if (rota === '/llms.txt') {
        res.writeHead(200, { 'content-type': 'text/plain' }).end(`# Stripe\n\n- [Webhooks](${base}/docs/webhooks.md)\n- [Checkout](${base}/docs/checkout.md)\n`);
      } else if (paginas[rota]) res.writeHead(200, { 'content-type': 'text/markdown' }).end(paginas[rota]);
      else res.writeHead(404).end();
    });
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  });

  test.afterEach(async () => {
    await new Promise<void>((r) => servidor.close(() => r()));
    await rm(raiz, { recursive: true, force: true });
  });

  test('cria o pacote do Stripe a partir do link, revisa, salva e adiciona ao projeto', async () => {
    const home = join(raiz, 'home');
    const { app, janela } = await abrirApp(home, { BAYEUX_PROVEDOR: 'fake', BAYEUX_EQUIPE_PADRAO: 'agente-unico', BAYEUX_DOCS_REDE_LOCAL: '1' });
    const lateral = janela.getByRole('complementary', { name: 'Barra lateral' });

    await lateral.getByRole('button', { name: 'Biblioteca' }).click();
    await janela.getByRole('radio', { name: 'Docs' }).click();
    await janela.getByRole('button', { name: 'Criar o primeiro pacote' }).click();
    await janela.getByRole('textbox', { name: 'Nome do pacote' }).fill('stripe-node');
    await janela.getByRole('textbox', { name: 'Versão' }).fill('17');
    await janela.getByRole('textbox', { name: 'Nome nas dependências do projeto' }).fill('stripe');
    await janela.getByRole('textbox', { name: 'Link da documentação' }).fill(`${base}/docs`);
    await janela.getByRole('button', { name: 'Criar pacote', exact: true }).click();

    // Prévia: arquivos gerados, editor e ajuste.
    const aberto = janela.getByRole('region', { name: 'Pacote aberto' });
    await expect(aberto).toContainText('Pronto para revisar', { timeout: 20_000 });
    await expect(aberto).toContainText('fonte: llms.txt');
    const arquivos = aberto.getByRole('navigation', { name: 'Arquivos do pacote' });
    await expect(arquivos.getByRole('button', { name: 'webhooks.md' })).toBeVisible();
    await arquivos.getByRole('button', { name: 'webhooks.md' }).click();
    await expect(aberto.getByRole('textbox', { name: 'Conteúdo de topicos/webhooks.md' })).toContainText('constructEvent');
    await aberto.getByRole('textbox', { name: 'O que ajustar' }).fill('detalha a verificação de assinatura');
    await aberto.getByRole('button', { name: 'Pedir ajuste' }).click();
    await expect(aberto.getByRole('textbox', { name: 'Conteúdo de topicos/webhooks.md' })).toContainText('detalha a verificação de assinatura', { timeout: 20_000 });

    await aberto.getByRole('button', { name: 'Salvar na biblioteca' }).click();
    const pacotes = janela.getByRole('navigation', { name: 'Pacotes de documentação' });
    await expect(pacotes.getByRole('button', { name: /stripe-node/ })).toContainText('Não verificado');
    const manifesto = JSON.parse(await readFile(join(home, 'biblioteca', 'docs', 'stripe-node@17', 'bayeux.doc.json'), 'utf8'));
    expect(manifesto).toMatchObject({ id: 'stripe-node', versao: '17', faixa_compativel: '>=17.0.0 <18.0.0', verificado: false, dependencias: ['stripe'] });
    expect(manifesto.sha256).toMatch(/^[0-9a-f]{64}$/);

    // No projeto: aparece como sugestão pela dependência e entra no bayeux.json.
    await simularEscolhaDePasta(app, projeto);
    await lateral.getByRole('button', { name: 'Abrir pasta' }).click();
    await expect(janela.getByRole('heading', { name: 'loja' })).toBeVisible();
    await janela.getByRole('main').getByRole('button', { name: 'Instruções para IA' }).click();
    const faixa = janela.getByRole('status', { name: 'Docs do projeto' });
    await expect(faixa).toContainText('1 sugestão');
    await faixa.getByRole('button', { name: 'Ver docs' }).click();
    await janela.getByRole('region', { name: 'Sugestões de docs' }).getByRole('button', { name: 'Adicionar stripe-node@17' }).click();
    await expect(janela.getByRole('region', { name: 'Pacotes do projeto' })).toContainText('stripe-node@17');
    await expect
      .poll(async () => JSON.parse(await readFile(join(projeto, '.bayeux', 'bayeux.json'), 'utf8').catch(() => '{}')).biblioteca?.docs)
      .toEqual(['stripe-node@17']);

    // Tirar e adicionar de novo à mão, sem depender da sugestão.
    await janela.getByRole('region', { name: 'Pacotes do projeto' }).getByRole('button', { name: 'Tirar stripe-node@17 do projeto' }).click();
    await expect(janela.getByRole('region', { name: 'Pacotes do projeto' })).toContainText('Nenhum pacote ainda');
    const manual = janela.getByRole('region', { name: 'Adicionar pacote da biblioteca' });
    await manual.getByRole('combobox', { name: 'Pacote para adicionar' }).selectOption('stripe-node@17');
    await manual.getByRole('button', { name: 'Adicionar' }).click();
    await expect(janela.getByRole('region', { name: 'Pacotes do projeto' })).toContainText('stripe-node@17');
    await expect(manual).toContainText('Todos os pacotes da biblioteca já estão no projeto');

    await app.close();
  });
});
