import { ConversaBay, ListaQuadros, TarefaDetalhe, type QuadroBoard } from '@bayeux/core';
import { FakeProvider } from '@bayeux/providers';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { QuadrosService } from '../src/quadros/quadros.service';
import { SincronizacaoBoardService } from '../src/quadros/sincronizacao.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { boardDoPainel, GithubFalso, type ProjectFalso } from './github-falso';

/** Ação mover_coluna do Bay (v0.15): prévia "T-001: Ready → In progress", e só move depois do sim, pelo arrastar da tela. */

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
const escritasDeStatus = () => github.mutacoes.filter((m) => m.nome === 'AtualizarCampo' && m.variaveis.fieldId === campo('Status').id);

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
const colunaNomeada = (q: QuadroBoard, nome: string) => q.colunas.find((c) => c.nome === nome)!;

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

const colunaDaTarefa = async (tarefaId: string, q: QuadroBoard) => {
  await esperar();
  const t = TarefaDetalhe.parse((await http.get(`/projetos/${projetoId}/tarefas/${tarefaId}`).set(amb.auth).expect(200)).body).tarefa;
  const id = t.colunas.find((c) => c.quadroId === q.id)?.colunaId;
  return q.colunas.find((c) => c.id === id)?.nome;
};

const responder = (dados: Record<string, unknown>, texto = 'Preparei.') => {
  fake.respostaResumo = () => `${texto}\n\n<acao tipo="mover_coluna">${JSON.stringify({ projeto: projetoId, ...dados })}</acao>`;
};

async function conversar() {
  const conversa = ConversaBay.parse((await http.post('/bay/conversas').set(amb.auth).send({}).expect(201)).body);
  const base = `/bay/conversas/${conversa.id}`;
  const falar = async (texto: string) => ConversaBay.parse((await http.post(`${base}/mensagens`).set(amb.auth).send({ texto, porVoz: false }).expect(200)).body);
  const confirmar = (n: number) => http.post(`${base}/acoes/${n}/confirmar`).set(amb.auth);
  return { falar, confirmar };
}

describe('Bay move a tarefa de coluna', () => {
  it('com board: o cartão mostra "T-001: Ready → In progress" e só move no GitHub depois do sim, uma vez', async () => {
    const { q, tarefaId } = await tarefaNoBoard();
    responder({ tarefa: 'T-001', coluna: 'in progress' });
    const { falar, confirmar } = await conversar();

    const r = await falar('move a T-001 para in progress');
    const acao = r.acoes[0]!;
    expect(acao).toMatchObject({ tipo: 'mover_coluna', estado: 'pendente', erros: [], projetoId, tarefaId, titulo: 'T-001: Ready → In progress' });
    expect(acao.detalhes).toContain('Move no GitHub (board Painel 3.0).');
    expect(r.mensagens.at(-1)!.texto).toMatch(/Movo a T-001 para In progress no GitHub\?$/);
    expect(r.mensagens.at(-1)!.pergunta).toEqual([0]);
    // A prévia só lê.
    await esperar();
    expect(escritasDeStatus()).toEqual([]);
    expect(await colunaDaTarefa(tarefaId, q)).toBe('Ready');

    const c = ConversaBay.parse((await confirmar(0).expect(200)).body);
    expect(c.acoes[0]!.estado).toBe('feita');
    expect(c.acoes[0]!.resultado).toBe('Movi a T-001 de Ready para In progress no GitHub (board Painel 3.0).');
    expect(await colunaDaTarefa(tarefaId, q)).toBe('In progress');
    expect(escritasDeStatus().map((m) => m.variaveis.valor)).toEqual([{ singleSelectOptionId: 'st-in-progress' }]);
    expect(board.itens[0]!.valores[campo('Status').id]!.valor).toBe('In progress');

    await confirmar(0).expect(409);
    await esperar();
    expect(escritasDeStatus()).toHaveLength(1);
  });

  it('coluna que não existe: erro com as colunas do quadro', async () => {
    await tarefaNoBoard();
    responder({ tarefa: 'T-001', coluna: 'Fazendo' });
    const { falar } = await conversar();
    const acao = (await falar('move a T-001 para fazendo')).acoes[0]!;
    expect(acao.erros).toEqual(['Coluna Fazendo não existe. Colunas: Triage, Backlog, Refinement, Ready, In progress, In review, Done, Blocked.']);
  });

  it('a mesma coluna em que já está: erro', async () => {
    await tarefaNoBoard();
    responder({ tarefa: 'T-001', coluna: 'ready' });
    const { falar } = await conversar();
    const acao = (await falar('move a T-001 para ready')).acoes[0]!;
    expect(acao.erros).toEqual(['A T-001 já está em Ready.']);
  });

  it('tarefa que não existe: erro no cartão', async () => {
    responder({ tarefa: 'T-042', coluna: 'Pronto' });
    const { falar } = await conversar();
    const acao = (await falar('move a T-042 para pronto')).acoes[0]!;
    expect(acao.erros[0]).toMatch(/^A tarefa T-042 não existe em painel/);
  });

  it('board sem configurar: o mesmo erro do arrastar, e nada se move', async () => {
    const { q, tarefaId } = await tarefaNoBoard(false);
    responder({ tarefa: 'T-001', coluna: 'Done', quadroId: q.id });
    const { falar, confirmar } = await conversar();
    const acao = (await falar('move a T-001 para done')).acoes[0]!;
    expect(acao.erros).toEqual(['Board sem configurar: configure na seção Board para mover.']);
    // Cartão com erro não se confirma.
    await confirmar(0).expect(400);
    expect(await colunaDaTarefa(tarefaId, q)).toBe('Ready');
  });

  it('board só de leitura: o mesmo erro do arrastar', async () => {
    github.escopos = 'repo, read:org, read:project';
    await tarefaNoBoard();
    responder({ tarefa: 'T-001', coluna: 'Done' });
    const { falar } = await conversar();
    const acao = (await falar('move a T-001 para done')).acoes[0]!;
    expect(acao.erros).toHaveLength(1);
    expect(acao.erros[0]).toMatch(/^Só leitura: O token precisa da permissão project.* Mova no GitHub\.$/);
    await esperar();
    expect(escritasDeStatus()).toEqual([]);
  });

  it('sem board: move no quadro local, sem falar em GitHub', async () => {
    const form = { titulo: 'Local', locais: [], complexidade: 'media', detalhes: { tipo: 'bug', atual: 'Nada acontece', esperado: 'Mostra uma mensagem' } };
    const previa = (await http.post(`/projetos/${projetoId}/tarefas/prompt`).set(amb.auth).send(form).expect(200)).body;
    const t = TarefaDetalhe.parse((await http.post(`/projetos/${projetoId}/tarefas`).set(amb.auth).send({ ...form, prompt: previa.prompt }).expect(201)).body).tarefa;
    const local = (await quadros()).find((q) => q.tipo === 'local')!;
    responder({ tarefa: 'T-001', coluna: 'pronto' });
    const { falar, confirmar } = await conversar();
    const r = await falar('move a T-001 para pronto');
    const acao = r.acoes[0]!;
    expect(acao).toMatchObject({ erros: [], titulo: 'T-001: Na fila → Pronto' });
    expect(acao.detalhes.join('\n')).not.toMatch(/GitHub/);
    expect(r.mensagens.at(-1)!.texto).toMatch(/Movo a T-001 para Pronto\?$/);
    const c = ConversaBay.parse((await confirmar(0).expect(200)).body);
    expect(c.acoes[0]!.resultado).toBe('Movi a T-001 de Na fila para Pronto.');
    expect(await colunaDaTarefa(t.id, local)).toBe('Pronto');
  });

  it('a tarefa mudou de coluna antes do sim: ainda move para o destino e diz de onde saiu', async () => {
    const { q, tarefaId } = await tarefaNoBoard();
    responder({ tarefa: 'T-001', coluna: 'In review' });
    const { falar, confirmar } = await conversar();
    await falar('move a T-001 para in review');
    await http.patch(`/projetos/${projetoId}/tarefas/${tarefaId}/coluna`).set(amb.auth).send({ quadroId: q.id, colunaId: colunaNomeada(q, 'In progress').id }).expect(200);
    const c = ConversaBay.parse((await confirmar(0).expect(200)).body);
    expect(c.acoes[0]!.resultado).toBe('Movi a T-001 de In progress para In review no GitHub (board Painel 3.0). No cartão ela estava em Ready.');
    expect(await colunaDaTarefa(tarefaId, q)).toBe('In review');
  });
});
