import { expect, test, type ElectronApplication } from '@playwright/test';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirApp, simularEscolhaDePasta } from './app';

const EXEMPLO = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos', 'next-loja');

/** Agente simulado com 85% da janela de 5 horas e 10% da semanal usados (passa do alerta de 80%). */
const AMBIENTE = {
  BAYEUX_PROVEDOR: 'fake',
  BAYEUX_EQUIPE_PADRAO: 'agente-unico',
  BAYEUX_FAKE_ATRASO_MS: '80',
  BAYEUX_FAKE_LIMITES: '0.85,0.10',
  BAYEUX_REGISTRAR_NOTIFICACOES: '1',
};

async function notificacoes(app: ElectronApplication): Promise<{ titulo: string; corpo: string }[]> {
  return app.evaluate(() => (globalThis as { __bayeuxNotificacoes?: { titulo: string; corpo: string }[] }).__bayeuxNotificacoes ?? []);
}

/**
 * Pronto quando da v0.6 (parte automática, com o FakeProvider): vejo a porcentagem da janela de 5 horas e
 * da semanal no app, e uma tarefa simples roda com modelo menor automaticamente. A conferência com a
 * conta real está em docs/roteiros/v0.6.md.
 */
test.describe('v0.6 — limites e custos', () => {
  let raiz: string;
  let pasta: string;

  test.beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-e2e-limites-'));
    pasta = join(raiz, 'next-loja');
    await cp(EXEMPLO, pasta, { recursive: true });
  });

  test.afterEach(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  test('tarefa simples roda com Sonnet · baixo; vejo 5 horas e semanal no chat, na barra lateral e no painel', async () => {
    const { app, janela } = await abrirApp(join(raiz, 'home'), AMBIENTE);
    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();
    await expect(janela.getByRole('heading', { name: 'next-loja' })).toBeVisible();

    // Tarefa simples: o formulário mostra o modelo escolhido pela complexidade.
    await janela.getByRole('button', { name: 'Nova tarefa em next-loja' }).click();
    await janela.getByRole('radio', { name: 'Bug' }).click();
    await janela.getByLabel('Título').fill('Texto do botão errado');
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByLabel(/O que acontece/).fill('O botão diz "Comprar" no carrinho');
    await janela.getByLabel(/Como deveria funcionar/).fill('Diz "Finalizar compra"');
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByRole('radiogroup', { name: 'Complexidade' }).getByRole('radio', { name: /simples/ }).click();
    const economia = janela.getByTestId('seletor-economia');
    await expect(economia).toContainText('O agente vai rodar com Sonnet · baixo, escolhido pela complexidade.');
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await expect(janela.getByRole('textbox', { name: 'Prompt gerado' })).toContainText('T-001');
    await janela.getByRole('button', { name: 'Abrir em nova conversa' }).click();

    // A conversa começa com o modelo menor, fixado no cabeçalho.
    const painel = janela.getByRole('complementary', { name: 'Painel do agente' });
    await expect(painel.getByTestId('modelo-da-conversa')).toHaveText('Sonnet · baixo');

    // Depois da primeira resposta, o anel do chat mostra a janela mais perto de acabar (5 horas, 85%).
    const anel = painel.getByTestId('anel-conversa');
    await expect(anel).toContainText('85%');
    await expect(anel).toHaveAttribute('aria-label', /5 horas: 85% · renova em/);

    // Passar de 80% vira notificação do sistema (uma vez só).
    await expect.poll(async () => (await notificacoes(app)).map((n) => n.titulo).join('\n')).toContain('80% da janela de 5 horas');

    // Barra lateral: o anel da conta tem as duas janelas no rótulo; clicar abre o painel de limites.
    const aneis = janela.getByRole('button', { name: /^Limites:/ });
    await expect(aneis).toHaveAttribute('aria-label', /5 horas: 85%.*Semanal: 10%/);
    await aneis.click();
    await expect(janela.getByRole('heading', { name: 'Limites e consumo' })).toBeVisible();
    const cartao = janela.getByRole('region', { name: /^Limites da conta/ });
    await expect(cartao.getByRole('listitem', { name: '5 horas: 85%' })).toBeVisible();
    await expect(cartao.getByRole('listitem', { name: 'Semanal: 10%' })).toBeVisible();
    // O consumo é registrado quando a vez do agente termina (aqui ele espera uma permissão): coberto em apps/daemon/test/uso.test.ts.
    await expect(janela.getByRole('region', { name: 'Consumo' })).toBeVisible();
    expect((await notificacoes(app)).filter((n) => n.titulo.includes('80%'))).toHaveLength(1);
    await app.close();
  });
});
