import { ConversaBay, DadosAcaoBay, DESTINOS_BAY, DESTINOS_DE_PROJETO, TIPOS_ACAO_BAY } from '@bayeux/core';
import { FakeProvider, ROTEIRO_EQUIPE } from '@bayeux/providers';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { BayContextoService } from '../src/bay/bay-contexto.service';
import { sistemaDoBay } from '../src/bay/bay.service';
import { GUIA_DO_BAYEUX } from '../src/bay/guia';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { montarWorkspace } from './workspace-ajudantes';

/** O Bay conhece o sistema: o guia cobre cada tela que ele sabe abrir e o que o usuário faz nela. */

describe('guia do Bay', () => {
  it('cada destino da ação "abrir" está explicado no guia', () => {
    for (const d of DESTINOS_BAY)
      expect(GUIA_DO_BAYEUX, `destino ${d}`).toContain(`destino "${d}"`);
    expect(sistemaDoBay(false)).toContain(DESTINOS_BAY.join('|'));
  });

  it('explica os fluxos do GitHub e do workspace passo a passo', () => {
    for (const trecho of [
      'Importar do GitHub',
      'GitHub Project',
      'read:project',
      'Novo workspace',
      'Escolher da minha conta do GitHub',
      'Importar skills e regras',
      'Aprovar e abrir PR',
      'nunca é apagado',
      'destino "board"',
      'destino "enviar_tarefa"',
      'Enviar ao GitHub',
      'Juntar numa tarefa',
      'cada sub-issue aberta vira uma tarefa própria',
      'tarefa de acompanhamento',
      'Configurar agora',
      'Ler de novo',
      'permissão project',
      'Só no Bayeux',
    ])
      expect(GUIA_DO_BAYEUX).toContain(trecho);
    expect(GUIA_DO_BAYEUX).not.toContain('isso é a v0.13');
    // O Bay move cartões com o sim, pelo cartão (v0.15); com board, mover é mover no GitHub.
    expect(GUIA_DO_BAYEUX).not.toContain('eu não movo cartões');
    expect(GUIA_DO_BAYEUX).toContain('Eu movo com o seu sim, pelo cartão (ação mover_coluna');
    expect(GUIA_DO_BAYEUX).toContain('com board, mover é mover no GitHub');
    expect(sistemaDoBay(false)).toContain('- mover_coluna (');
    expect(GUIA_DO_BAYEUX).not.toContain('Estudando, Trabalhando, Revisando');
  });
});

describe('guia da v0.14', () => {
  it('explica o processo de entrega, o pedido e as issues novas, e lista as ações novas', () => {
    expect(DESTINOS_BAY).toEqual(expect.arrayContaining(['processo', 'issues_novas']));
    expect(DESTINOS_DE_PROJETO).toEqual(expect.arrayContaining(['processo', 'issues_novas']));
    for (const trecho of [
      'Montar com o Bay',
      'Trava de aprovação',
      'porta única',
      'Começar assim mesmo',
      'Continuar, Pular ou Feito',
      'Revisão retida',
      'Mandar para o agente',
      'Conversar sobre o pedido',
      'Histórico do pedido',
      'Só começa com o pedido aceito',
      'issues novas para você no',
      'Ver corpo completo',
      'posso só negar (com motivo)',
      'Desligar a trava num passo que publica no GitHub',
      'importar sozinho',
      'enviar_tarefa_github',
    ])
      expect(GUIA_DO_BAYEUX, trecho).toContain(trecho);
    const sistema = sistemaDoBay(false);
    expect(sistema).toContain('propor_processo');
    expect(sistema).toContain('enviar_tarefa_github');
    expect(sistema).toContain('"aba"');
  });

  it('"abrir" aceita a aba da tarefa e recusa uma aba que não existe', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const ok = DadosAcaoBay.safeParse({ tipo: 'abrir', destino: 'tarefa', projeto: id, tarefa: 'T-001', aba: 'pedido' });
    expect(ok.success).toBe(true);
    expect(DadosAcaoBay.safeParse({ tipo: 'abrir', destino: 'tarefa', projeto: id, tarefa: 'T-001', aba: 'historico' }).success).toBe(true);
    expect(DadosAcaoBay.safeParse({ tipo: 'abrir', destino: 'tarefa', projeto: id, tarefa: 'T-001', aba: 'x' }).success).toBe(false);
    expect(DadosAcaoBay.safeParse({ tipo: 'abrir', destino: 'board', projeto: id, aba: 'pedido' }).success).toBe(false);
  });
});

describe('prompt e guia da v0.15', () => {
  it('cada tipo de ação aparece no prompt e o guia lista o que o Bay faz por você', () => {
    const sistema = sistemaDoBay(false);
    for (const tipo of TIPOS_ACAO_BAY) expect(sistema, `ação ${tipo}`).toMatch(new RegExp(`^- ${tipo}[ :]`, 'm'));
    expect(GUIA_DO_BAYEUX).toContain('Atualizado até a v0.15');
    expect(GUIA_DO_BAYEUX).not.toMatch(/não movo/);
    expect(GUIA_DO_BAYEUX).toContain('Eu faço por você');
    // A linha inteira do "Eu faço por você" (até a quebra de linha) cita cada ação.
    const linha = /Eu faço por você[^\n]*/.exec(GUIA_DO_BAYEUX)![0];
    for (const acao of [
      'criar',
      'iniciar',
      'continuar',
      'pausar',
      'interromper',
      'responder o agente',
      'mover a tarefa de coluna',
      'propor equipe, agente e processo de entrega',
      'abrir pasta ou criar projeto',
      'criar workspace',
      'adicionar repositório',
      'ligar o board',
      'importar issues',
      'dispensar issues novas',
      'enviar a tarefa ao GitHub',
      'importar skills',
      'gerar instruções',
      'reindexar o grafo',
      'abrir a tela certa',
    ])
      expect(linha, `"Eu faço por você": ${acao}`).toContain(acao);
    // O prompt lista o envio ao GitHub entre o que muda ou gasta.
    expect(/muda ou gasta \(([^)]*)\)/.exec(sistema)![1]).toContain('enviar a tarefa ao GitHub');
    for (const tipo of ['abrir_projeto', 'criar_workspace', 'adicionar_repositorio', 'importar_skills', 'gerar_instrucoes', 'reindexar_grafo', 'mover_coluna', 'ligar_board', 'importar_issues', 'enviar_tarefa_github', 'propor_processo'])
      expect(GUIA_DO_BAYEUX, `guia: ${tipo}`).toContain(tipo);
  });

  it('o campo nunca pede senha ou token, a confirmação traz os números e não há "colar na caixa de mensagem"', () => {
    const sistema = sistemaDoBay(false);
    expect(sistema).toMatch(/Nunca peça senha, token ou chave[^.]*o campo não aceita/);
    expect(sistema).toMatch(/<campo tipo="link\|pasta\|arquivo"/);
    expect(sistema).toMatch(/números do cartão/);
    expect(sistema).not.toMatch(/colar[^.]*na caixa de mensagem/);
    expect(GUIA_DO_BAYEUX).not.toMatch(/colar[^.]*na caixa de mensagem/);
    // O que continua só na tela.
    expect(GUIA_DO_BAYEUX).toContain('eu não aprovo por você');
    expect(sistema).toContain('aprovar (commit, push e PR) é no app');
  });
});

describe('voz e o que não se dita', () => {
  it('o Bay confirma palavra que não faz sentido e pede para colar link, sem pedir segredo', () => {
    const sistema = sistemaDoBay(false);
    expect(sistema).toMatch(/não adivinhe/);
    expect(sistema).toMatch(/Você quis dizer/);
    expect(sistema).toMatch(/colar ou digitar/);
    expect(sistema).toMatch(/Nunca peça senha, token ou chave/);
    // Erros reais da transcrição (Whisper e o reconhecimento do macOS) com o termo certo.
    for (const t of ['Ready', 'Done', 'In progress', 'pull request', 'NestJS', 'cama']) expect(sistema).toContain(t);
  });
});

describe('Bay no workspace', () => {
  let amb: Ambiente | null = null;
  let tmp = '';
  afterEach(async () => {
    await amb?.fechar();
    amb = null;
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });

  it('o resumo mostra o workspace com os repositórios, e "importar_issues" leva às tarefas do workspace', async () => {
    const fake = new FakeProvider(ROTEIRO_EQUIPE);
    amb = await criarAmbiente({ provedor: fake });
    const http = request(amb.app.getHttpServer());
    tmp = await mkdtemp(join(tmpdir(), 'bayeux bay ws '));
    const ws = await montarWorkspace(http, amb, tmp);

    const resumo = amb.app.get(BayContextoService).montar();
    expect(resumo).toMatch(
      /## Workspace Painel Wave \(projeto: [^)]+\) · repositórios: .*wave-backend-next/,
    );
    // Os repositórios não aparecem soltos como projetos.
    expect(resumo).not.toMatch(/## Projeto wave-backend-next/);

    const conversa = ConversaBay.parse(
      (await http.post('/bay/conversas').set(amb.auth).send({}).expect(201)).body,
    );
    const filho = ws.repos[0]!.projetoId;
    fake.respostaResumo = () =>
      `Abro para você. <acao tipo="abrir">{"destino": "importar_issues", "projeto": "${filho}"}</acao>`;
    const r = ConversaBay.parse(
      (
        await http
          .post(`/bay/conversas/${conversa.id}/mensagens`)
          .set(amb.auth)
          .send({ texto: 'como importo as issues?', porVoz: false })
          .expect(200)
      ).body,
    );
    expect(r.acoes[0]).toMatchObject({ tipo: 'abrir', estado: 'feita', projetoId: ws.id });
    expect(fake.resumos.at(-1)!.sistema).toContain('Importar do GitHub');
  });
});
