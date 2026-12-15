import { expect, test } from '@playwright/test';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { abrirApp, simularEscolhaDePasta } from './app';

const EXEMPLO = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos', 'next-loja');

/** Bay e equipe simulados (sem tokens) e a voz com o transcritor falso (sem baixar o Whisper). */
const AMBIENTE = { BAYEUX_PROVEDOR: 'fake', BAYEUX_FAKE_ROTEIRO: 'equipe', BAYEUX_FAKE_ATRASO_MS: '30', BAYEUX_VOZ: 'fake' };

/**
 * Pronto quando da v0.11 (parte automática): pergunto ao Bay o que temos para hoje, ele cita as tarefas
 * reais; peço para começar a T-001, ele mostra o cartão, só inicia depois de confirmar, e a tarefa anda
 * com a equipe. A voz de verdade (microfone e Whisper) fica na verificação do usuário.
 */
test.describe('v0.11 — Bay, o assistente geral', () => {
  let raiz: string;
  let pasta: string;

  test.beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-e2e-bay-'));
    pasta = join(raiz, 'next-loja');
    await cp(EXEMPLO, pasta, { recursive: true });
  });

  test.afterEach(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  test('o Bay responde com as tarefas reais e inicia a tarefa só depois de confirmar', async () => {
    const { app, janela } = await abrirApp(join(raiz, 'home'), AMBIENTE);
    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();
    await expect(janela.getByRole('heading', { name: 'next-loja' })).toBeVisible();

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

    // O Bay fica no pé da barra lateral; um clique abre a conversa.
    await expect(janela.getByTestId('botao-bay')).toBeVisible();
    await janela.getByTestId('botao-bay').click();
    const painel = janela.getByRole('region', { name: 'Conversa com o Bay' });
    await expect(painel.getByTestId('cartao-voz')).toContainText('Baixar o modelo de voz');

    await painel.getByRole('button', { name: 'O que temos para hoje?' }).click();
    await expect(painel.locator('[data-papel="bay"]').last()).toContainText('A fazer: T-001');

    await painel.getByRole('textbox', { name: 'Mensagem para o Bay' }).fill('Começa a T-001');
    await painel.getByRole('button', { name: 'Enviar para o Bay' }).click();
    const cartao = painel.getByTestId('acao-bay-iniciar_tarefa');
    await expect(cartao).toContainText('Iniciar T-001 em next-loja');
    await expect(cartao).toHaveAttribute('data-estado', 'pendente');

    await cartao.getByRole('button', { name: 'Confirmar' }).click();
    await expect(cartao).toHaveAttribute('data-estado', 'feita');
    await expect(cartao).toContainText('entrou na fila da equipe padrao');

    // A tarefa anda com a equipe: a aba do agente mostra a faixa da equipe.
    await cartao.getByRole('button', { name: 'Abrir a tarefa' }).click();
    const agente = janela.getByRole('complementary', { name: 'Painel do agente' });
    await expect(agente.getByTestId('faixa-equipe')).toContainText('Equipe padrao');

    // O Bay fica no pé da barra lateral e não cobre a tela; a conversa abre ao lado da barra.
    const lateral = janela.getByRole('complementary', { name: 'Barra lateral' });
    await expect(lateral.getByTestId('botao-bay')).toBeVisible();
    const barra = (await lateral.boundingBox())!;
    expect((await painel.boundingBox())!.x).toBeGreaterThanOrEqual(barra.x + barra.width);
    await lateral.getByTestId('botao-bay').screenshot({ path: test.info().outputPath('bay-barra-lateral.png') });

    // A voz: o modelo (falso nos testes) baixa com a confirmação e o botão do microfone libera.
    await painel.getByRole('button', { name: 'Baixar o modelo de voz' }).click();
    await expect(painel.getByTestId('cartao-voz')).toHaveCount(0);
    await expect(painel.getByRole('button', { name: 'Falar com o Bay' })).toBeEnabled();

    // A voz do Bay (faber; falsa nos testes): o cartão mostra as licenças e baixa com a confirmação.
    const cartaoFala = painel.getByTestId('cartao-fala');
    await expect(cartaoFala).toContainText('CC0');
    await expect(cartaoFala).toContainText('GPL-3.0');
    await cartaoFala.getByRole('button', { name: 'Baixar a voz do Bay' }).click();
    await expect(cartaoFala).toHaveCount(0);
    // Configurações → Bay: "Ouvir amostra" fala com ela e volta ao normal quando termina.
    await janela.getByRole('button', { name: 'Configurações' }).click();
    const amostra = janela.getByTestId('secao-bay').getByRole('button', { name: 'Ouvir amostra' });
    await amostra.click();
    await expect(janela.getByTestId('secao-bay').getByRole('button', { name: 'Ouvir amostra' })).toBeEnabled({ timeout: 15_000 });

    await app.close();
  });

  test('cria uma tarefa conversando: o rascunho se completa e "pode criar" cria, sem clicar', async () => {
    const { app, janela } = await abrirApp(join(raiz, 'home'), AMBIENTE);
    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();
    await expect(janela.getByRole('heading', { name: 'next-loja' })).toBeVisible();

    await janela.getByTestId('botao-bay').click();
    const painel = janela.getByRole('region', { name: 'Conversa com o Bay' });
    const caixa = painel.getByRole('textbox', { name: 'Mensagem para o Bay' });
    const dizer = async (texto: string) => {
      // Às vezes o macOS acrescenta uma letra ao texto preenchido no Electron (1 em ~20): preenche de novo até ficar limpo.
      await expect(async () => {
        await caixa.fill(texto);
        await janela.waitForTimeout(120);
        await expect(caixa).toHaveValue(texto, { timeout: 100 });
      }).toPass({ timeout: 10_000 });
      await caixa.press('Enter');
      await expect(painel.locator('[data-papel="usuario"]').last()).toHaveText(texto);
      await expect(painel.getByText('Pensando…')).toHaveCount(0);
    };

    await dizer('Quero criar uma tarefa de bug no next-loja');
    await expect(painel.locator('[data-papel="bay"]').last()).toContainText('Qual o título da tarefa?');
    const rascunho = painel.getByRole('region', { name: 'Rascunho da tarefa' });
    await expect(rascunho).toContainText('Falta: Título, O que acontece, Como deveria funcionar.');

    await dizer('Cupom vencido sem aviso');
    await dizer('O cupom some do carrinho');
    await dizer('Mostra a mensagem cupom vencido');
    await expect(rascunho).toContainText('Rascunho da T-001');
    await expect(rascunho.getByRole('button', { name: 'Criar' })).toBeVisible();
    await expect(painel.locator('[data-papel="bay"]').last()).toContainText('Posso criar?');

    await dizer('muda o título para Cupom vencido sem mensagem');
    await expect(rascunho).toContainText('Cupom vencido sem mensagem');

    await dizer('pode criar');
    await expect(rascunho).toHaveCount(0);
    const cartao = painel.getByTestId('acao-bay-criar_tarefa');
    await expect(cartao).toHaveAttribute('data-estado', 'feita');
    await expect(cartao).toContainText('Confirmada por texto');
    await expect(painel.locator('[data-papel="bay"]').last()).toContainText('Criei T-001 "Cupom vencido sem mensagem" na fila. Quer que eu já comece?');

    // A tarefa está no quadro; "abre o grafo" só navega.
    await cartao.getByRole('button', { name: 'Abrir a tarefa' }).click();
    await expect(janela.getByRole('main')).toContainText('Cupom vencido sem mensagem');
    await dizer('abre o grafo do next-loja');
    await expect(painel.getByTestId('acao-bay-abrir')).toHaveCount(1);

    await app.close();
  });

  test('avisa pelo nome quando o agente espera; respondo pelo Bay e o agente segue até a entrega', async () => {
    const { app, janela } = await abrirApp(join(raiz, 'home'), {
      BAYEUX_PROVEDOR: 'fake',
      BAYEUX_FAKE_ATRASO_MS: '30',
      BAYEUX_VOZ: 'fake',
      BAYEUX_EQUIPE_PADRAO: 'agente-unico',
    });
    await simularEscolhaDePasta(app, pasta);
    await janela.getByRole('main').getByRole('button', { name: 'Abrir pasta' }).first().click();
    await expect(janela.getByRole('heading', { name: 'next-loja' })).toBeVisible();

    // Na primeira conversa o Bay pergunta como te chamar.
    await janela.getByTestId('botao-bay').click();
    const painel = janela.getByRole('region', { name: 'Conversa com o Bay' });
    const nome = painel.getByTestId('pedir-nome-bay');
    await nome.getByLabel('Como quer que eu te chame?').fill('Gabriel');
    await nome.getByRole('button', { name: 'Salvar' }).click();
    await expect(nome).toHaveCount(0);

    // Configurações → Bay: o nome está lá; os avisos falados ficam desligados (o teste não tem voz).
    await janela.getByRole('button', { name: 'Configurações' }).click();
    const secao = janela.getByTestId('secao-bay');
    await expect(secao.getByLabel('Como o Bay te chama')).toHaveValue('Gabriel');
    const desligados = secao.getByLabel('Avisos falados', { exact: true }).getByText('Desligados', { exact: true });
    await desligados.click();
    await expect(desligados).toHaveAttribute('data-state', 'on');

    const caixa = painel.getByRole('textbox', { name: 'Mensagem para o Bay' });
    const dizer = async (texto: string) => {
      // Às vezes o macOS acrescenta uma letra ao texto preenchido no Electron (1 em ~20): preenche de novo até ficar limpo.
      await expect(async () => {
        await caixa.fill(texto);
        await janela.waitForTimeout(120);
        await expect(caixa).toHaveValue(texto, { timeout: 100 });
      }).toPass({ timeout: 10_000 });
      await caixa.press('Enter');
      await expect(painel.locator('[data-papel="usuario"]').last()).toHaveText(texto);
      await expect(painel.getByText('Pensando…')).toHaveCount(0);
    };
    await dizer('cria uma tarefa para exportar a lista');
    await dizer('sim');
    await expect(painel.getByTestId('acao-bay-criar_tarefa')).toHaveAttribute('data-estado', 'feita');
    await dizer('Começa a T-001');
    await dizer('sim');
    await expect(painel.getByTestId('acao-bay-iniciar_tarefa')).toHaveAttribute('data-estado', 'feita');

    // Com o painel fechado, o aviso fica marcado no boneco.
    await painel.getByRole('button', { name: 'Fechar a conversa com o Bay' }).click();
    await expect(janela.getByTestId('bay-avisos')).toHaveText('1');
    await janela.getByTestId('botao-bay').click();
    await expect(janela.getByTestId('bay-avisos')).toHaveCount(0);
    const avisos = painel.locator('[data-aviso="esperando"]');
    await expect(avisos.first()).toContainText('Gabriel, o agente da T-001 do next-loja está esperando você: pede permissão para usar Bash. Quer que eu leia?');

    await dizer('o que ele quer saber?');
    await expect(painel.locator('[data-papel="bay"]').last()).toContainText('O agente da T-001 pede: quer usar Bash: pnpm test');
    await dizer('permite');
    const resposta = painel.getByTestId('acao-bay-responder_pergunta');
    await expect(resposta.last()).toHaveAttribute('data-estado', 'pendente');
    await dizer('sim');
    await expect(resposta.first()).toHaveAttribute('data-estado', 'feita');
    await expect(resposta.first()).toContainText('Confirmada por texto');

    // A pergunta com opções: leio, escolho a primeira e confirmo.
    await expect(avisos).toHaveCount(2);
    await dizer('o que ele quer saber?');
    await expect(painel.locator('[data-papel="bay"]').last()).toContainText('As opções: 1, Cupom vencido; 2, Este cupom venceu. Qual?');
    await dizer('a primeira');
    await dizer('sim');
    await expect(resposta.last()).toHaveAttribute('data-estado', 'feita');

    // O agente segue até a entrega: o Bay avisa que terminou, e "Abrir a tarefa" leva ao agente.
    const terminou = painel.locator('[data-aviso="terminou"]');
    await expect(terminou).toContainText('Gabriel, o agente terminou a T-001 do next-loja e entregou para revisão.');
    await terminou.getByRole('button', { name: 'Abrir a tarefa' }).click();
    await expect(janela.getByRole('complementary', { name: 'Painel do agente' })).toBeVisible();

    await app.close();
  });
});
