import { ConversaBay, ListaQuadros, TarefaDetalhe, type QuadroBoard } from '@bayeux/core';
import { FakeProvider, respostaDoBay } from '@bayeux/providers';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { QuadrosService } from '../src/quadros/quadros.service';
import { SincronizacaoBoardService } from '../src/quadros/sincronizacao.service';
import { termoDesconhecido } from '../src/bay/acoes/contexto';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { boardDoPainel, GithubFalso, type ProjectFalso } from './github-falso';

/** Termos estranhos da transcrição (v0.15): por voz, status e coluna que não existem voltam como erro e o Bay pergunta "Você quis dizer Ready?". */

const github = new GithubFalso();
let amb: Ambiente;
let fake: FakeProvider;
let http: ReturnType<typeof request>;
let projetoId: string;
let board: ProjectFalso;
const REPO = 'GroupWave-Painel-3-0/painel';
const LINK = 'https://github.com/orgs/GroupWave-Painel-3-0/projects/1';
const agora = '2026-12-10T10:00:00Z';

beforeAll(async () => {
  await github.iniciar();
  process.env.BAYEUX_GITHUB_API = github.url;
  process.env.BAYEUX_BOARD_INTERVALO_MS = '0';
  process.env.BAYEUX_BOARD_ESPERA_MS = '0';
});
afterAll(async () => {
  await github.parar();
  for (const k of ['BAYEUX_GITHUB_API', 'BAYEUX_BOARD_INTERVALO_MS', 'BAYEUX_BOARD_ESPERA_MS']) delete process.env[k];
});
beforeEach(async () => {
  github.issues = [];
  github.projects = [];
  github.mutacoes = [];
  github.escopos = null;
  github.milestones = [];
  github.modelos = [];
  board = boardDoPainel(github);
  fake = new FakeProvider();
  amb = await criarAmbiente({ provedor: fake });
  http = request(amb.app.getHttpServer());
  const dir = join(amb.dirProjetos, 'painel');
  await mkdir(dir);
  projetoId = (await http.post('/projetos/abrir').set(amb.auth).send({ caminho: dir }).expect(200)).body.projeto.id;
  await http.post('/github/token').set(amb.auth).send({ token: github.token }).expect(200);
});
afterEach(async () => {
  await amb.fechar();
});

const campo = (nome: string) => board.campos.find((c) => c.nome === nome)!;

async function esperar(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await amb.app.get(QuadrosService).aguardar();
    await amb.app.get(SincronizacaoBoardService).aguardar();
  }
}

const quadros = async () => {
  await esperar();
  return ListaQuadros.parse((await http.get(`/projetos/${projetoId}/quadros`).set(amb.auth).expect(200)).body).quadros;
};
const doGithub = async () => (await quadros()).find((q) => q.tipo === 'github')!;

/** Liga o board e, com `configurar`, confirma a proposta (sem configurar, o Bayeux não escreve nele). */
async function ligar(configurar = true): Promise<QuadroBoard> {
  await http.post(`/projetos/${projetoId}/board`).set(amb.auth).send({ link: LINK }).expect(201);
  const q = await doGithub();
  if (configurar) {
    const proposta = (await http.get(`/projetos/${projetoId}/board/${q.id}/proposta`).set(amb.auth).expect(200)).body;
    await http.put(`/projetos/${projetoId}/board/${q.id}/configuracao`).set(amb.auth).send(proposta).expect(200);
  }
  return doGithub();
}

/** A issue 1 em Ready no board, importada como T-001. */
async function tarefaNoBoard(configurar = true): Promise<{ q: QuadroBoard; tarefaId: string }> {
  github.issues.push({ repo: REPO, number: 1, title: 'Issue 1', body: 'corpo', autor: 'ana', associacao: 'MEMBER', labels: [] });
  board.itens.push({ itemId: 'it-1', repo: REPO, numero: 1, valores: { [campo('Status').id]: { valor: 'Ready', atualizadoEm: agora } }, atualizadoPor: null });
  const q = await ligar(configurar);
  const r = await http.post(`/projetos/${projetoId}/github/issues/importar`).set(amb.auth).send({ issues: [{ repo: REPO, numero: 1 }] }).expect(201);
  await esperar();
  return { q, tarefaId: TarefaDetalhe.parse(r.body[0]).tarefa.id };
}


/** A 1ª resposta propõe a ação; na correção (com <erros>) responde o Fake de verdade. */
const responder = (tipo: string, dados: Record<string, unknown>, corrige = true) => {
  fake.respostaResumo = (o) =>
    corrige && /<erros>/.test(o.prompt) ? respostaDoBay(o) : `Preparei.\n\n<acao tipo="${tipo}">${JSON.stringify({ projeto: projetoId, ...dados })}</acao>`;
};

async function falar(texto: string, porVoz: boolean) {
  const conversa = ConversaBay.parse((await http.post('/bay/conversas').set(amb.auth).send({}).expect(201)).body);
  return ConversaBay.parse((await http.post(`/bay/conversas/${conversa.id}/mensagens`).set(amb.auth).send({ texto, porVoz }).expect(200)).body);
}

describe('termoDesconhecido', () => {
  const colunas = ['Triage', 'Ready', 'In progress', 'Done'];
  it.each([
    ['Ready', colunas, null],
    ['ready', colunas, null],
    ['  READY  ', colunas, null],
    ['Prontó', ['Pronto'], null],
    ['pronto', ['Prontó'], null],
    ['cama', [], null],
  ])('%s em %j', (termo, conhecidos, esperado) => {
    expect(termoDesconhecido(termo, conhecidos)).toBe(esperado);
  });
  it('a mensagem lista as opções, no máximo 10 e "e mais N"', () => {
    expect(termoDesconhecido('cama', colunas)).toBe("'cama' não existe; as opções são: Triage, Ready, In progress, Done");
    const muitas = Array.from({ length: 12 }, (_, i) => `C${i}`);
    expect(termoDesconhecido('x', muitas)).toBe(`'x' não existe; as opções são: ${muitas.slice(0, 10).join(', ')}, e mais 2`);
  });
});

describe('Bay confere os termos da transcrição', () => {
  it('importar_issues por voz com status "cama": erro com as colunas, correção "Você quis dizer Ready?" e nenhum cartão confirmável', async () => {
    await ligar();
    responder('importar_issues', { filtro: { status: 'cama' } });
    const r = await falar('importa as issues da cama', true);
    expect(fake.resumos).toHaveLength(2);
    expect(fake.resumos[1]!.prompt).toMatch(/'cama' não existe; as opções são: Triage, Backlog, Refinement, Ready/);
    expect(r.mensagens.at(-1)!.texto).toContain('Você quis dizer Ready?');
    expect(r.acoes).toEqual([]);
  });

  it('importar_issues por texto com status "cama": cai no erro normal da prévia, sem issues', async () => {
    await ligar();
    responder('importar_issues', { filtro: { status: 'cama' } }, false);
    const r = await falar('importa as issues da cama', false);
    expect(r.acoes[0]!.erros).toEqual(['Nenhuma issue aberta com esses filtros.']);
    expect(r.acoes[0]!.erros.join()).not.toContain('não existe');
  });

  it('importar_issues por voz com status que existe ("ready") segue para a prévia', async () => {
    await ligar();
    responder('importar_issues', { filtro: { status: 'ready' } });
    const r = await falar('importa as issues de ready', true);
    expect(r.acoes[0]!.erros.join()).not.toContain('não existe; as opções');
  });

  it('mover_coluna por voz com coluna "cama": erro com as colunas, "Você quis dizer Ready?" e nenhum cartão', async () => {
    await tarefaNoBoard();
    responder('mover_coluna', { tarefa: 'T-001', coluna: 'cama' });
    const r = await falar('move a T-001 para cama', true);
    expect(fake.resumos[1]!.prompt).toMatch(/'cama' não existe; as opções são: Triage/);
    expect(r.mensagens.at(-1)!.texto).toContain('Você quis dizer Ready?');
    expect(r.acoes).toEqual([]);
  });

  it('pedido por voz e o resto digitado (link no campo): a conferência da transcrição continua valendo', async () => {
    await tarefaNoBoard();
    const conversa = ConversaBay.parse((await http.post('/bay/conversas').set(amb.auth).send({}).expect(201)).body);
    const mandar = async (texto: string, porVoz: boolean) =>
      ConversaBay.parse((await http.post(`/bay/conversas/${conversa.id}/mensagens`).set(amb.auth).send({ texto, porVoz }).expect(200)).body);
    // 1ª vez: o Bay só pede um dado, sem cartão.
    fake.respostaResumo = () => 'Qual tarefa?';
    await mandar('move para cama', true);
    // 2ª vez: a resposta vem digitada; a ação usa o termo da transcrição.
    responder('mover_coluna', { tarefa: 'T-001', coluna: 'cama' });
    const r = await mandar('T-001', false);
    expect(fake.resumos.at(-1)!.prompt).toMatch(/'cama' não existe; as opções são: Triage/);
    expect(r.acoes).toEqual([]);
  });

  it('depois de um cartão perguntado, o pedido novo digitado não herda a voz', async () => {
    await tarefaNoBoard();
    const conversa = ConversaBay.parse((await http.post('/bay/conversas').set(amb.auth).send({}).expect(201)).body);
    const mandar = async (texto: string, porVoz: boolean) =>
      ConversaBay.parse((await http.post(`/bay/conversas/${conversa.id}/mensagens`).set(amb.auth).send({ texto, porVoz }).expect(200)).body);
    responder('mover_coluna', { tarefa: 'T-001', coluna: 'Done' }, false);
    const primeira = await mandar('move a T-001 para Done', true);
    expect(primeira.mensagens.at(-1)!.pergunta).toEqual([0]);
    responder('mover_coluna', { tarefa: 'T-001', coluna: 'cama' }, false);
    const r = await mandar('agora move a T-001 para cama', false);
    expect(r.acoes[1]!.erros[0]).toMatch(/^Coluna cama não existe\. Colunas: /);
  });

  it('mover_coluna por texto com coluna "cama": continua a mensagem do service', async () => {
    await tarefaNoBoard();
    responder('mover_coluna', { tarefa: 'T-001', coluna: 'cama' }, false);
    const r = await falar('move a T-001 para cama', false);
    expect(r.acoes[0]!.erros[0]).toMatch(/^Coluna cama não existe\. Colunas: /);
  });
});
