import { expect, test, type ElectronApplication } from '@playwright/test';
import { cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirApp, simularEscolhaDePasta } from './app';

const EXEMPLO = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos', 'next-loja');

/** Agente simulado (sem tokens), devagar o bastante para a interface mostrar cada passo; notificações registradas. */
const AMBIENTE = { BAYEUX_PROVEDOR: 'fake', BAYEUX_EQUIPE_PADRAO: 'agente-unico', BAYEUX_FAKE_ATRASO_MS: '80', BAYEUX_REGISTRAR_NOTIFICACOES: '1' };

async function notificacoes(app: ElectronApplication): Promise<{ titulo: string; corpo: string }[]> {
  return app.evaluate(() => (globalThis as { __bayeuxNotificacoes?: { titulo: string; corpo: string }[] }).__bayeuxNotificacoes ?? []);
}

/**
 * Pronto quando da v0.5 (parte automática, com o FakeProvider): a tarefa vai para o agente, que muda o
 * status sozinho até a entrega para revisão (Pronto só quando o usuário aprova), pergunta e pede permissão pelo app (com notificação do sistema), e a conversa
 * continua depois de fechar e reabrir o app. A parte com o Claude Code real está em docs/roteiros/v0.5.md.
 */
test.describe('v0.5 — agente dentro do app', () => {
  let raiz: string;
  let pasta: string;

  test.beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-e2e-agente-'));
    pasta = join(raiz, 'next-loja');
    await cp(EXEMPLO, pasta, { recursive: true });
  });

  test.afterEach(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  test('o agente faz a tarefa e entrega para revisão, pergunta pelo app; aprovo e a conversa sobrevive a reabrir', async () => {
    const home = join(raiz, 'home');
    let { app, janela } = await abrirApp(home, AMBIENTE);
    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();
    await expect(janela.getByRole('heading', { name: 'next-loja' })).toBeVisible();

    // Nova tarefa e "Abrir em nova conversa" (cria e entrega ao agente).
    await janela.getByRole('button', { name: 'Nova tarefa em next-loja' }).click();
    await janela.getByRole('radio', { name: 'Bug' }).click();
    await janela.getByLabel('Título').fill('Cupom vencido sem mensagem');
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByLabel(/O que acontece/).fill('Cupom vencido some sem aviso');
    await janela.getByLabel(/Como deveria funcionar/).fill('Mostra uma mensagem de cupom vencido');
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await expect(janela.getByRole('textbox', { name: 'Prompt gerado' })).toContainText('T-001');
    await janela.getByRole('button', { name: 'Abrir em nova conversa' }).click();

    // Aba do agente e chat no painel da direita.
    const aba = janela.getByRole('tablist', { name: 'Agentes' }).getByRole('tab', { name: /T-001/ });
    await expect(aba).toBeVisible();
    const painel = janela.getByRole('complementary', { name: 'Painel do agente' });
    const conversa = painel.getByRole('log', { name: 'Conversa com o agente' });
    await expect(conversa).toContainText('Vou estudar a tarefa');

    // O painel do agente alarga pela borda (aqui, pelo teclado) e guarda a largura.
    const divisor = janela.getByRole('separator', { name: 'Largura do painel do agente' });
    await expect(divisor).toHaveAttribute('aria-valuenow', '352');
    await divisor.focus();
    await divisor.press('ArrowLeft');
    await divisor.press('ArrowLeft');
    await expect(divisor).toHaveAttribute('aria-valuenow', '416');
    expect((await painel.boundingBox())?.width).toBeCloseTo(416, 0);

    // Pedido de permissão para o terminal: aguardando você, com notificação do sistema.
    const permissao = conversa.getByRole('region', { name: 'Pedido de permissão' });
    await expect(permissao).toContainText('pnpm test');
    await expect(aba.getByRole('img', { name: 'Aguardando você' })).toBeVisible();
    await expect(janela.getByRole('contentinfo')).toContainText('1 aguardando você');
    await expect.poll(async () => (await notificacoes(app)).map((n) => n.corpo).join('\n')).toContain('pnpm test');
    await permissao.getByRole('button', { name: 'Permitir sempre nesta tarefa' }).click();
    await expect(permissao).toContainText('Você respondeu: Permitido sempre nesta tarefa');

    // Pergunta de escolha do agente (pedir_ajuda com opções), respondida no chat.
    const pergunta = conversa.getByRole('region', { name: 'Pergunta do agente' });
    await expect(pergunta).toContainText('Qual mensagem devo mostrar quando o cupom estiver vencido?');
    await pergunta.getByRole('radio', { name: /Este cupom venceu/ }).check();
    await pergunta.getByRole('button', { name: 'Responder' }).click();
    await expect(pergunta).toContainText('Você respondeu: Este cupom venceu');

    // O agente muda o status sozinho até "Para revisar" e entrega com as provas.
    const entrega = conversa.getByRole('region', { name: 'Entrega para revisão' });
    await expect(entrega).toContainText('O checkout mostra a mensagem combinada quando o cupom está vencido.');
    await expect(entrega).toContainText('Critérios de aceite · 2 de 2');
    await expect(entrega).toContainText('pnpm test');
    await expect(janela.getByRole('button', { name: 'Status: Para revisar. Mudar status' })).toBeVisible();
    await expect(aba.getByRole('img', { name: 'Para revisar' })).toBeVisible();
    await expect(janela.getByRole('complementary', { name: 'Detalhes da tarefa' })).toContainText('pelo agente');
    await expect.poll(async () => (await notificacoes(app)).map((n) => n.titulo).join('\n')).toContain('T-001 · Para revisar');
    await entrega.getByRole('button', { name: 'Ver print: checkout.png' }).click();
    await expect(entrega.getByRole('img', { name: 'Checkout com o cupom vencido' })).toBeVisible();

    // Só eu ponho Pronto, aprovando.
    await entrega.getByRole('button', { name: 'Aprovar' }).click();
    await expect(entrega).toContainText('Você respondeu: Entrega aprovada');
    await expect(janela.getByRole('button', { name: 'Status: Pronto. Mudar status' })).toBeVisible();
    await expect(aba.getByRole('img', { name: 'Pronto' })).toBeVisible();
    const [dir] = await readdir(join(pasta, '.bayeux', 'tarefas'));
    expect(await readFile(join(pasta, '.bayeux', 'tarefas', dir!, 'testes.md'), 'utf8')).toContain('agente simulado');
    expect(await readFile(join(pasta, '.bayeux', 'memoria', 'decisoes.md'), 'utf8')).toContain('Cupom vencido mostra a mensagem');

    // Fecha e reabre o app no mesmo BAYEUX_HOME: a conversa continua.
    await app.close();
    ({ app, janela } = await abrirApp(home, AMBIENTE));
    await janela.getByRole('button', { name: 'Escolher projeto' }).click();
    await janela.getByRole('menuitem', { name: 'next-loja', exact: true }).click();
    await janela.getByRole('navigation', { name: 'Projeto next-loja' }).getByRole('button', { name: /Tarefas/ }).click();
    await janela.getByRole('main').getByRole('button', { name: /^T-001 Cupom vencido/ }).click();
    await janela.getByRole('main').getByRole('button', { name: 'Abrir conversa' }).click();
    const painel2 = janela.getByRole('complementary', { name: 'Painel do agente' });
    await expect(janela.getByRole('separator', { name: 'Largura do painel do agente' })).toHaveAttribute('aria-valuenow', '416');
    const conversa2 = painel2.getByRole('log', { name: 'Conversa com o agente' });
    await expect(conversa2).toContainText('Entreguei para revisão: todos os critérios de aceite foram atendidos.');
    await expect(conversa2.getByRole('region', { name: 'Pergunta do agente' })).toContainText('Você respondeu: Este cupom venceu');
    await expect(conversa2.getByRole('region', { name: 'Entrega para revisão' })).toContainText('Você respondeu: Entrega aprovada');

    await painel2.getByRole('textbox', { name: 'Mensagem para o agente' }).fill('Confere o lint também?');
    await painel2.getByRole('textbox', { name: 'Mensagem para o agente' }).press('Enter');
    await expect(conversa2).toContainText('Recebi: Confere o lint também?');
    await app.close();
  });

  test('fechar no meio de uma pergunta: a aba volta sozinha e responder retoma o agente', async () => {
    const home = join(raiz, 'home');
    let { app, janela } = await abrirApp(home, AMBIENTE);
    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();
    await janela.getByRole('button', { name: 'Nova tarefa em next-loja' }).click();
    await janela.getByRole('radio', { name: 'Bug' }).click();
    await janela.getByLabel('Título').fill('Botão pagar sem foco');
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByLabel(/O que acontece/).fill('O botão não recebe foco pelo teclado');
    await janela.getByLabel(/Como deveria funcionar/).fill('O botão recebe foco');
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByRole('button', { name: 'Continuar' }).click();
    // Cria sem agente e inicia pelo botão da tarefa.
    await janela.getByRole('button', { name: 'Criar tarefa' }).click();
    await janela.getByRole('main').getByRole('button', { name: 'Iniciar com agente' }).click();

    const permissao = () => janela.getByRole('log', { name: 'Conversa com o agente' }).getByRole('region', { name: 'Pedido de permissão' });
    await expect(permissao()).toContainText('pnpm test');
    await app.close();

    ({ app, janela } = await abrirApp(home, AMBIENTE));
    await janela.getByRole('button', { name: 'Escolher projeto' }).click();
    await janela.getByRole('menuitem', { name: 'next-loja', exact: true }).click();
    // A sessão interrompida reabre a aba do agente.
    const aba = janela.getByRole('tablist', { name: 'Agentes' }).getByRole('tab', { name: /T-001/ });
    await aba.click();
    const conversa = janela.getByRole('log', { name: 'Conversa com o agente' });
    await expect(conversa).toContainText('Vou estudar a tarefa');
    await expect(permissao()).toContainText('O agente parou antes da resposta');
    await permissao().getByRole('button', { name: 'Permitir', exact: true }).click();
    await expect(permissao()).toContainText('Você respondeu: Permitido');
    await expect(conversa).toContainText(/Recebi: /);
    await app.close();
  });

  test('modo plano: escolho antes de iniciar, aprovo o plano e o modo muda; troco o modo pelo chat', async () => {
    const { app, janela } = await abrirApp(join(raiz, 'home'), AMBIENTE);
    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();
    await janela.getByRole('button', { name: 'Nova tarefa em next-loja' }).click();
    await janela.getByRole('radio', { name: 'Bug' }).click();
    await janela.getByLabel('Título').fill('Cupom vencido sem mensagem');
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByLabel(/O que acontece/).fill('Cupom vencido some sem aviso');
    await janela.getByLabel(/Como deveria funcionar/).fill('Mostra uma mensagem');
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByRole('button', { name: 'Continuar' }).click();
    await janela.getByRole('button', { name: 'Criar tarefa' }).click();

    // No painel, escolhe "Plano" antes de iniciar.
    const painel = janela.getByRole('complementary', { name: 'Painel do agente' });
    await painel.getByRole('button', { name: /^Modo: Aceitar edições/ }).click();
    await janela.getByRole('menuitem', { name: /^Plano/ }).click();
    await painel.getByRole('button', { name: 'Iniciar com agente' }).click();

    const conversa = painel.getByRole('log', { name: 'Conversa com o agente' });
    const plano = conversa.getByRole('region', { name: 'Plano do agente' });
    await expect(plano).toContainText('Mostrar a mensagem de cupom vencido');
    await expect(painel.getByRole('button', { name: /^Modo: Plano/ })).toBeVisible();
    await plano.getByRole('button', { name: 'Aprovar e executar' }).click();
    await expect(plano).toContainText('Você respondeu: Plano aprovado');
    await expect(painel.getByRole('button', { name: /^Modo: Aceitar edições/ })).toBeVisible();
    await expect(conversa).toContainText('Modo: Aceitar edições.');

    // Com o pedido de permissão aberto, troca para Auto pelo seletor.
    await expect(conversa.getByRole('region', { name: 'Pedido de permissão' })).toContainText('pnpm test');
    await painel.getByRole('button', { name: /^Modo: Aceitar edições/ }).click();
    await janela.getByRole('menuitem', { name: /^Auto/ }).click();
    await expect(painel.getByRole('button', { name: /^Modo: Auto/ })).toBeVisible();
    await app.close();
  });
});
