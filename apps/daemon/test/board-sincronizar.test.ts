import {
  ListaQuadros,
  TarefaDetalhe,
  type Evento,
  type QuadroBoard,
  type Tarefa,
} from '@bayeux/core';
import { FakeProvider, type Roteiros } from '@bayeux/providers';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { BANCO } from '../src/banco/banco';
import { tarefasColunas } from '../src/banco/schema';
import { EventosService } from '../src/eventos/eventos.service';
import { QuadrosService } from '../src/quadros/quadros.service';
import { SincronizacaoBoardService } from '../src/quadros/sincronizacao.service';
import { TarefasService } from '../src/tarefas/tarefas.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { boardDoPainel, GithubFalso, type ProjectFalso } from './github-falso';
import { git, montarWorkspace } from './workspace-ajudantes';

/** Dois sentidos (v0.13): Bayeux → board pela fila da tarefa, board → Bayeux pelo polling, sem eco. */

const github = new GithubFalso();
let amb: Ambiente;
let http: ReturnType<typeof request>;
let fake: FakeProvider;
let roteiros: Roteiros | undefined;
let projetoId: string;
let board: ProjectFalso;
let eventos: Evento[];
const REPO = 'GroupWave-Painel-3-0/painel';
const LINK = 'https://github.com/orgs/GroupWave-Painel-3-0/projects/1';
const antes = '2026-12-10T10:00:00Z';

beforeAll(async () => {
  await github.iniciar();
  process.env.BAYEUX_GITHUB_API = github.url;
  process.env.BAYEUX_BOARD_INTERVALO_MS = '0';
  process.env.BAYEUX_BOARD_ESPERA_MS = '0';
});
afterAll(async () => {
  await github.parar();
  for (const k of ['BAYEUX_GITHUB_API', 'BAYEUX_BOARD_INTERVALO_MS', 'BAYEUX_BOARD_ESPERA_MS'])
    delete process.env[k];
});
beforeEach(async () => {
  github.issues = [];
  github.projects = [];
  github.mutacoes = [];
  github.escopos = null;
  github.milestones = [];
  github.modelos = [];
  github.falharAtualizarCampo = 0;
  github.falharItensPorIds = 0;
  github.itensProibidos = new Set();
  github.erroDeOrganizacao = null;
  process.env.BAYEUX_BOARD_ESPERA_MS = '0';
  board = boardDoPainel(github);
  fake = new FakeProvider(roteiros);
  amb = await criarAmbiente({ provedor: fake });
  http = request(amb.app.getHttpServer());
  eventos = [];
  amb.app.get(EventosService).ouvir((e) => eventos.push(e));
  const dir = join(amb.dirProjetos, 'painel');
  await mkdir(dir);
  projetoId = (await http.post('/projetos/abrir').set(amb.auth).send({ caminho: dir }).expect(200))
    .body.projeto.id;
  await http.post('/github/token').set(amb.auth).send({ token: github.token }).expect(200);
});
afterEach(async () => {
  await amb.fechar();
});

const campo = (nome: string) => board.campos.find((c) => c.nome === nome)!;
const v = (valor: string, atualizadoEm = antes) => ({ valor, atualizadoEm });
const colunaNomeada = (q: QuadroBoard, nome: string) => q.colunas.find((c) => c.nome === nome)!;
const sinc = (): SincronizacaoBoardService => amb.app.get(SincronizacaoBoardService);
const item = (numero: number) => board.itens.find((i) => i.numero === numero)!;
const escritasDeStatus = (itemId?: string) =>
  github.mutacoes.filter(
    (m) =>
      m.nome === 'AtualizarCampo' &&
      m.variaveis.fieldId === campo('Status').id &&
      (!itemId || m.variaveis.itemId === itemId),
  );

/** Espera as reações aos eventos (coluna pela orquestração e escrita no board) acabarem. */
async function esperar(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await amb.app.get(QuadrosService).aguardar();
    await sinc().aguardar();
  }
}

function issueNoBoard(
  repo: string,
  numero: number,
  status: string,
  campos: Record<string, string> = {},
) {
  github.issues.push({
    repo,
    number: numero,
    title: `Issue ${numero}`,
    body: 'corpo',
    autor: 'ana',
    associacao: 'MEMBER',
    labels: [],
  });
  const valores: Record<string, { valor: string; atualizadoEm: string }> = {
    [campo('Status').id]: v(status),
  };
  for (const [nome, valor] of Object.entries(campos)) valores[campo(nome).id] = v(valor);
  board.itens.push({ itemId: `it-${numero}`, repo, numero, valores, atualizadoPor: null });
}

async function ligar(id = projetoId): Promise<QuadroBoard> {
  await http.post(`/projetos/${id}/board`).set(amb.auth).send({ link: LINK }).expect(201);
  const lista = async () =>
    ListaQuadros.parse(
      (await http.get(`/projetos/${id}/quadros`).set(amb.auth).expect(200)).body,
    ).quadros.find((q) => q.tipo === 'github')!;
  const q = await lista();
  const proposta = (
    await http.get(`/projetos/${id}/board/${q.id}/proposta`).set(amb.auth).expect(200)
  ).body;
  await http
    .put(`/projetos/${id}/board/${q.id}/configuracao`)
    .set(amb.auth)
    .send(proposta)
    .expect(200);
  return lista();
}

async function importar(
  id: string,
  issues: { repo: string; numero: number }[],
  extra: Record<string, unknown> = {},
): Promise<Tarefa> {
  const r = await http
    .post(`/projetos/${id}/github/issues/importar`)
    .set(amb.auth)
    .send({ issues, ...extra })
    .expect(201);
  await esperar();
  return TarefaDetalhe.parse(r.body[0]).tarefa;
}

async function detalhe(id: string, tarefaId: string): Promise<TarefaDetalhe> {
  return TarefaDetalhe.parse(
    (await http.get(`/projetos/${id}/tarefas/${tarefaId}`).set(amb.auth).expect(200)).body,
  );
}
async function ler(id: string, tarefaId: string): Promise<Tarefa> {
  return (await detalhe(id, tarefaId)).tarefa;
}

async function arrastar(id: string, tarefaId: string, q: QuadroBoard, nome: string): Promise<void> {
  await http
    .patch(`/projetos/${id}/tarefas/${tarefaId}/coluna`)
    .set(amb.auth)
    .send({ quadroId: q.id, colunaId: colunaNomeada(q, nome).id })
    .expect(200);
  await esperar();
}

async function sincronizar(id = projetoId): Promise<number> {
  const { body } = await http.post(`/projetos/${id}/board/sincronizar`).set(amb.auth).expect(200);
  await esperar();
  return (body as { mudadas: number }).mudadas;
}

const colunaEm = (t: Tarefa, q: QuadroBoard) => t.colunas.find((c) => c.quadroId === q.id)!;
const daqui = (n: number) => new Date(Date.now() + n).toISOString();

describe('Bayeux → board', () => {
  it('mover no Bayeux muda a coluna no board', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    expect(github.mutacoes).toEqual([]);
    await arrastar(projetoId, t.id, q, 'In review');
    expect(escritasDeStatus('it-1').map((m) => m.variaveis.valor)).toEqual([
      { singleSelectOptionId: 'st-in-review' },
    ]);
    expect(item(1).valores[campo('Status').id]!.valor).toBe('In review');
    // Já escrito: o polling não traz de volta (o valor gravado é o do board).
    expect(await sincronizar()).toBe(0);
  });

  it('orquestração escreve pelo destino', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    const tarefas = amb.app.get(TarefasService);
    await tarefas.mudarStatus(projetoId, t.id, 'estudando', 'agente');
    await esperar();
    expect(item(1).valores[campo('Status').id]!.valor).toBe('In progress');
    expect(colunaEm(await ler(projetoId, t.id), q).colunaId).toBe(
      colunaNomeada(q, 'In progress').id,
    );
    // Aprovado e PR aberto: o destino de `pronto` no PainelWave é In review.
    await tarefas.mudarStatus(projetoId, t.id, 'pronto', 'usuario');
    await esperar();
    expect(item(1).valores[campo('Status').id]!.valor).toBe('In review');
    expect(escritasDeStatus('it-1').map((m) => m.variaveis.valor)).toEqual([
      { singleSelectOptionId: 'st-in-progress' },
      { singleSelectOptionId: 'st-in-review' },
    ]);
  });

  it('campos mudados no Bayeux vão ao board', async () => {
    issueNoBoard(REPO, 1, 'Ready', { Priority: 'P1' });
    await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    await http
      .patch(`/projetos/${projetoId}/tarefas/${t.id}/campos`)
      .set(amb.auth)
      .send({ prioridade: 'P2', entrega: '2026-12-30' })
      .expect(200);
    await esperar();
    expect(item(1).valores[campo('Priority').id]!.valor).toBe('P2');
    expect(item(1).valores[campo('Target date').id]!.valor).toBe('2026-12-30');
    expect(await sincronizar()).toBe(0);
  });
});

describe('labels', () => {
  it('labels vão à issue e voltam dela, sem inventar label', async () => {
    github.labels = new Set(['bug', 'api']);
    issueNoBoard(REPO, 1, 'Ready');
    await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    // A 1ª leitura guarda os labels vistos na issue.
    expect(await sincronizar()).toBe(0);
    await http
      .patch(`/projetos/${projetoId}/tarefas/${t.id}/campos`)
      .set(amb.auth)
      .send({ labels: ['bug', 'inventada'] })
      .expect(200);
    await esperar();
    expect(github.issues[0]!.labels).toEqual(['bug']);
    expect(await sincronizar()).toBe(0);
    await http
      .patch(`/projetos/${projetoId}/tarefas/${t.id}/campos`)
      .set(amb.auth)
      .send({ labels: ['api'] })
      .expect(200);
    await esperar();
    expect(github.issues[0]!.labels).toEqual(['api']);
    // Mudou na issue: volta para a tarefa.
    github.issues[0]!.labels = ['api', 'bug'];
    expect(await sincronizar()).toBe(1);
    expect((await ler(projetoId, t.id)).campos.labels).toEqual(['api', 'bug']);
  });
});

describe('board → Bayeux', () => {
  it('mudar no board muda no Bayeux, sem eco e sem iniciar nada', async () => {
    issueNoBoard(REPO, 1, 'Ready', { Priority: 'P1' });
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    const mutacoesAntes = github.mutacoes.length;
    item(1).valores[campo('Status').id] = v('In progress', daqui(0));
    item(1).valores[campo('Priority').id] = v('P0', daqui(0));
    item(1).atualizadoPor = 'maria';

    expect(await sincronizar()).toBe(1);
    const depois = await ler(projetoId, t.id);
    expect(colunaEm(depois, q)).toMatchObject({
      colunaId: colunaNomeada(q, 'In progress').id,
      origem: 'board',
    });
    expect(depois.campos.prioridade).toBe('P0');
    expect(depois.status).toBe('na-fila');
    expect((await detalhe(projetoId, t.id)).historico.at(-1)).toMatchObject({
      de: 'na-fila',
      para: 'na-fila',
      origem: 'sistema',
      motivo: 'Movida no board por @maria para In progress.',
    });
    const doBoard = eventos.filter((e) => e.tipo === 'tarefa.board');
    expect(doBoard).toHaveLength(1);
    expect(doBoard[0]).toMatchObject({
      tarefaId: t.id,
      quadroId: q.id,
      colunaId: colunaNomeada(q, 'In progress').id,
      por: 'maria',
    });
    expect(fake.chamadas).toHaveLength(0);
    expect(fake.opcoesRecebidas).toHaveLength(0);
    expect(github.mutacoes).toHaveLength(mutacoesAntes);
    expect(await sincronizar()).toBe(0);
  });

  it('leitura antiga não desfaz o que o Bayeux acabou de escrever', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    // O polling lê o item (ainda Ready) e, antes de aplicar, o Bayeux escreve In progress.
    const s = sinc() as unknown as { aplicarDoBoard: (...a: unknown[]) => boolean };
    const lidoEm = new Date(Date.now() - 1000).toISOString();
    await arrastar(projetoId, t.id, q, 'In progress');
    const antigo = { ...item(1), valores: { [campo('Status').id]: v('Ready') } };
    const itemProject = {
      itemId: 'it-1',
      issue: { repo: REPO, numero: 1, rotulos: [] },
      valores: antigo.valores,
      atualizadoPor: null,
    };
    const mudou = s.aplicarDoBoard(projetoId, t.id, q, new Map([['it-1', itemProject]]), lidoEm);
    expect(mudou).toBe(false);
    expect(colunaEm(await ler(projetoId, t.id), q).colunaId).toBe(
      colunaNomeada(q, 'In progress').id,
    );
  });

  it('mudança do board mais velha que o movimento no Bayeux (ainda sem escrita) não o desfaz', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    // O polling leu o item (Done, mudado há 5 s); antes de aplicar, o usuário move no Bayeux e a escrita
    // dele ainda está na fila (nada escrito, nada pendente).
    const lidoEm = new Date(Date.now() - 1000).toISOString();
    amb.app
      .get(BANCO)
      .update(tarefasColunas)
      .set({ colunaId: colunaNomeada(q, 'In progress').id, mudadaEm: daqui(0), origem: 'usuario' })
      .where(and(eq(tarefasColunas.tarefaId, t.id), eq(tarefasColunas.quadroId, q.id)))
      .run();
    const s = sinc() as unknown as { aplicarDoBoard: (...a: unknown[]) => boolean };
    const itemProject = {
      itemId: 'it-1',
      issue: { repo: REPO, numero: 1, rotulos: [] },
      valores: { [campo('Status').id]: v('Done', daqui(-5_000)) },
      atualizadoPor: 'maria',
    };
    s.aplicarDoBoard(projetoId, t.id, q, new Map([['it-1', itemProject]]), lidoEm);
    expect(colunaEm(await ler(projetoId, t.id), q).colunaId).toBe(
      colunaNomeada(q, 'In progress').id,
    );
    // Uma mudança do board depois do movimento vale.
    itemProject.valores[campo('Status').id] = v('Blocked', daqui(5_000));
    expect(s.aplicarDoBoard(projetoId, t.id, q, new Map([['it-1', itemProject]]), lidoEm)).toBe(
      true,
    );
    expect(colunaEm(await ler(projetoId, t.id), q).colunaId).toBe(colunaNomeada(q, 'Blocked').id);
  });

  it('issue fechada segue o Status do board', async () => {
    issueNoBoard(REPO, 1, 'In review');
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    github.issues[0]!.fechada = true;
    item(1).valores[campo('Status').id] = v('Done', daqui(0));
    expect(await sincronizar()).toBe(1);
    const depois = await ler(projetoId, t.id);
    expect(colunaEm(depois, q).colunaId).toBe(colunaNomeada(q, 'Done').id);
    expect(depois.status).toBe(t.status);
    expect(github.mutacoes).toEqual([]);
  });

  it('issue não ligada nunca recebe escrita', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    issueNoBoard(REPO, 2, 'Ready');
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    item(2).valores[campo('Status').id] = v('Done', daqui(0));
    expect(await sincronizar()).toBe(0);
    await arrastar(projetoId, t.id, q, 'In progress');
    await http
      .patch(`/projetos/${projetoId}/tarefas/${t.id}/campos`)
      .set(amb.auth)
      .send({ prioridade: 'P0' })
      .expect(200);
    await esperar();
    expect(escritasDeStatus('it-1')).toHaveLength(1);
    expect(github.mutacoes.filter((m) => m.variaveis.itemId === 'it-2')).toEqual([]);
    expect(item(2).valores[campo('Status').id]!.valor).toBe('Done');
  });
});

describe('conflito', () => {
  it('conflito: vale a mais recente', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    issueNoBoard(REPO, 2, 'Ready');
    const q = await ligar();
    const [t1] = [await importar(projetoId, [{ repo: REPO, numero: 1 }])];
    const t2 = await importar(projetoId, [{ repo: REPO, numero: 2 }]);

    // O board mudou depois da mudança do Bayeux: fica a do board, sem escrever.
    item(1).valores[campo('Status').id] = v('Done', daqui(60_000));
    await arrastar(projetoId, t1!.id, q, 'In review');
    const a = await ler(projetoId, t1!.id);
    expect(colunaEm(a, q).colunaId).toBe(colunaNomeada(q, 'Done').id);
    expect(a.avisoBoard).toBe('O board mudou também; ficou Done.');
    expect((await detalhe(projetoId, t1!.id)).historico.at(-1)).toMatchObject({
      origem: 'sistema',
      motivo: 'Movida no board para Done.',
    });
    expect(escritasDeStatus('it-1')).toEqual([]);
    expect(item(1).valores[campo('Status').id]!.valor).toBe('Done');

    // O board mudou antes (e o polling ainda não viu): o Bayeux escreve e avisa.
    item(2).valores[campo('Status').id] = v('Blocked', daqui(-60_000));
    await arrastar(projetoId, t2.id, q, 'In review');
    const b = await ler(projetoId, t2.id);
    expect(colunaEm(b, q).colunaId).toBe(colunaNomeada(q, 'In review').id);
    expect(b.avisoBoard).toBe('O board mudou também; ficou In review.');
    expect(item(2).valores[campo('Status').id]!.valor).toBe('In review');

    // A próxima escrita sem conflito limpa o aviso.
    await arrastar(projetoId, t2.id, q, 'In progress');
    expect((await ler(projetoId, t2.id)).avisoBoard).toBeNull();
    // E a próxima mudança do board aplicada sem conflito também.
    item(1).valores[campo('Status').id] = v('Blocked', daqui(120_000));
    expect(await sincronizar()).toBe(1);
    expect((await ler(projetoId, t1!.id)).avisoBoard).toBeNull();
  });

  it('erro de permissão falha na hora e avisa', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    board.podeEscrever = false;
    await arrastar(projetoId, t.id, q, 'In progress');
    expect(escritasDeStatus('it-1')).toHaveLength(1);
    expect((await ler(projetoId, t.id)).avisoBoard).toMatch(
      /^Não consegui atualizar o board: .*Resource not accessible/,
    );
  });

  it('erro passageiro: tenta de novo e escreve', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    github.falharAtualizarCampo = 2;
    await arrastar(projetoId, t.id, q, 'In progress');
    expect(escritasDeStatus('it-1')).toHaveLength(3);
    expect(item(1).valores[campo('Status').id]!.valor).toBe('In progress');
    expect((await ler(projetoId, t.id)).avisoBoard).toBeNull();
    // Passageiro sempre: depois das 3 novas tentativas, avisa.
    github.falharAtualizarCampo = 10;
    await arrastar(projetoId, t.id, q, 'In review');
    expect(escritasDeStatus('it-1')).toHaveLength(7);
    expect((await ler(projetoId, t.id)).avisoBoard).toMatch(
      /^Não consegui atualizar o board: GitHub respondeu 502/,
    );
  });

  it('escrita esperando nova tentativa não trava o sincronizar nem o fechar', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    issueNoBoard(REPO, 2, 'Ready');
    const q = await ligar();
    const t1 = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    const t2 = await importar(projetoId, [{ repo: REPO, numero: 2 }]);
    process.env.BAYEUX_BOARD_ESPERA_MS = '60000';
    github.falharAtualizarCampo = 100;
    await http
      .patch(`/projetos/${projetoId}/tarefas/${t1.id}/coluna`)
      .set(amb.auth)
      .send({ quadroId: q.id, colunaId: colunaNomeada(q, 'In progress').id })
      .expect(200);
    await amb.app.get(QuadrosService).aguardar();
    await vi.waitFor(() => expect(escritasDeStatus('it-1')).toHaveLength(1));
    // A t1 espera 60 s pela nova tentativa; a t2 muda no board e o sincronizar volta logo.
    item(2).valores[campo('Status').id] = v('Done', daqui(0));
    const inicio = Date.now();
    const { body } = await http
      .post(`/projetos/${projetoId}/board/sincronizar`)
      .set(amb.auth)
      .expect(200);
    expect(body).toEqual({ mudadas: 1 });
    expect(colunaEm(await ler(projetoId, t2.id), q).colunaId).toBe(colunaNomeada(q, 'Done').id);
    // Fechar corta a espera e não tenta de novo.
    await sinc().onApplicationShutdown();
    expect(Date.now() - inicio).toBeLessThan(5000);
    expect(escritasDeStatus('it-1')).toHaveLength(1);
  });

  it('falha ao aplicar não perde a mudança do board', async () => {
    issueNoBoard(REPO, 1, 'Ready', { Priority: 'P1' });
    await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    item(1).valores[campo('Priority').id] = v('P0', daqui(0));
    const espiao = vi
      .spyOn(amb.app.get(TarefasService), 'editarCampos')
      .mockImplementationOnce(() => {
        throw new Error('banco ocupado');
      });
    expect(await sincronizar()).toBe(0);
    espiao.mockRestore();
    expect(await sincronizar()).toBe(1);
    expect((await ler(projetoId, t.id)).campos.prioridade).toBe('P0');
  });

  it('item que saiu do board em duas voltas seguidas para de sincronizar e avisa', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    const fora = board.itens.find((i) => i.numero === 1)!;
    board.itens = board.itens.filter((i) => i.numero !== 1);
    // Uma volta só sem o item não basta (pode ser um tropeço do GitHub).
    expect(await sincronizar()).toBe(0);
    expect((await ler(projetoId, t.id)).issues[0]).toMatchObject({ itemId: 'it-1' });
    expect(await sincronizar()).toBe(1);
    const depois = await ler(projetoId, t.id);
    expect(depois.avisoBoard).toBe(`A issue ${REPO}#1 saiu do board.`);
    expect(depois.issues[0]).toMatchObject({ numero: 1, itemId: null, quadroId: null });
    expect(await sincronizar()).toBe(0);
    await http
      .patch(`/projetos/${projetoId}/tarefas/${t.id}/campos`)
      .set(amb.auth)
      .send({ prioridade: 'P0' })
      .expect(200);
    await esperar();
    expect(github.mutacoes).toEqual([]);

    // A issue voltou ao board: Ler de novo religa.
    board.itens.push(fora);
    await http.post(`/projetos/${projetoId}/board/${q.id}/ler`).set(amb.auth).expect(201);
    expect((await ler(projetoId, t.id)).issues[0]).toMatchObject({
      itemId: 'it-1',
      quadroId: q.id,
    });
    await arrastar(projetoId, t.id, q, 'In progress');
    expect(item(1).valores[campo('Status').id]!.valor).toBe('In progress');
  });

  it('item que falta numa volta e volta na seguinte continua ligado', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    const it1 = item(1);
    for (let i = 0; i < 3; i++) {
      board.itens = board.itens.filter((x) => x.numero !== 1);
      expect(await sincronizar()).toBe(0);
      board.itens.push(it1);
      expect(await sincronizar()).toBe(0);
    }
    const depois = await ler(projetoId, t.id);
    expect(depois.issues[0]).toMatchObject({ itemId: 'it-1' });
    expect(depois.avisoBoard).toBeNull();
  });

  it('sem acesso ao board (token trocado, SAML) não desliga nada', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    // Sem acesso, o GitHub diz que não acha o item e o Project também não lê.
    board.itens = board.itens.filter((i) => i.numero !== 1);
    github.erroDeOrganizacao = { type: 'FORBIDDEN', message: 'Resource protected by SAML' };
    for (let i = 0; i < 3; i++) expect(await sincronizar()).toBe(0);
    const depois = await ler(projetoId, t.id);
    expect(depois.issues[0]).toMatchObject({ itemId: 'it-1' });
    expect(depois.avisoBoard).toBeNull();
  });

  it('item sem acesso ou lote que falha não derruba a volta das outras tarefas', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    issueNoBoard(REPO, 2, 'Ready');
    const q = await ligar();
    const t1 = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    const t2 = await importar(projetoId, [{ repo: REPO, numero: 2 }]);
    github.itensProibidos.add('it-1');
    item(2).valores[campo('Status').id] = v('Done', daqui(0));
    expect(await sincronizar()).toBe(1);
    expect(colunaEm(await ler(projetoId, t2.id), q).colunaId).toBe(colunaNomeada(q, 'Done').id);
    expect(await sincronizar()).toBe(0);
    expect((await ler(projetoId, t1.id)).issues[0]).toMatchObject({ itemId: 'it-1' });
    // O lote inteiro falhando (502) também não desliga nem quebra.
    github.itensProibidos.clear();
    github.falharItensPorIds = 1;
    expect(await sincronizar()).toBe(0);
    item(1).valores[campo('Status').id] = v('Blocked', daqui(0));
    expect(await sincronizar()).toBe(1);
    expect(colunaEm(await ler(projetoId, t1.id), q).colunaId).toBe(colunaNomeada(q, 'Blocked').id);
  });

  it('escrita que falhou nas tentativas fica pendente e a próxima volta reenvia', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    github.falharAtualizarCampo = 4;
    await arrastar(projetoId, t.id, q, 'In review');
    expect(escritasDeStatus('it-1')).toHaveLength(4);
    expect(item(1).valores[campo('Status').id]!.valor).toBe('Ready');
    expect((await ler(projetoId, t.id)).avisoBoard).toMatch(/^Não consegui atualizar o board/);
    // O board ainda diz Ready, mas a tarefa não volta: a mudança do Bayeux é a mais nova e vai na volta.
    expect(await sincronizar()).toBe(0);
    expect(item(1).valores[campo('Status').id]!.valor).toBe('In review');
    const depois = await ler(projetoId, t.id);
    expect(colunaEm(depois, q).colunaId).toBe(colunaNomeada(q, 'In review').id);
    expect(depois.avisoBoard).toBeNull();
    expect(await sincronizar()).toBe(0);
    expect(escritasDeStatus('it-1')).toHaveLength(5);
  });

  it('reconfigurar o board não desfaz um movimento ainda pendente', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    github.falharAtualizarCampo = 4;
    await arrastar(projetoId, t.id, q, 'In review');
    expect(item(1).valores[campo('Status').id]!.valor).toBe('Ready');
    // Salvar a configuração de novo (pela tela) não relê o board por cima da tarefa.
    const proposta = (
      await http.get(`/projetos/${projetoId}/board/${q.id}/proposta`).set(amb.auth).expect(200)
    ).body;
    await http
      .put(`/projetos/${projetoId}/board/${q.id}/configuracao`)
      .set(amb.auth)
      .send(proposta)
      .expect(200);
    await esperar();
    expect(colunaEm(await ler(projetoId, t.id), q).colunaId).toBe(colunaNomeada(q, 'In review').id);
    expect(await sincronizar()).toBe(0);
    expect(item(1).valores[campo('Status').id]!.valor).toBe('In review');
    expect((await ler(projetoId, t.id)).avisoBoard).toBeNull();
  });

  it('as escritas no board saem da lista de pendentes quando acabam', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    await http
      .patch(`/projetos/${projetoId}/tarefas/${t.id}/coluna`)
      .set(amb.auth)
      .send({ quadroId: q.id, colunaId: colunaNomeada(q, 'In progress').id })
      .expect(200);
    await vi.waitFor(() => expect(item(1).valores[campo('Status').id]!.valor).toBe('In progress'));
    await vi.waitFor(() =>
      expect((sinc() as unknown as { pendentes: unknown[] }).pendentes).toHaveLength(0),
    );
  });

  it('movimento no Bayeux depois da mudança do board não é desfeito por ela', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    // O board mudou há pouco (o polling ainda não viu) e o usuário move depois; a escrita falha.
    item(1).valores[campo('Status').id] = v('Done', daqui(-5_000));
    board.podeEscrever = false;
    await arrastar(projetoId, t.id, q, 'In progress');
    expect((await ler(projetoId, t.id)).avisoBoard).toMatch(/^Não consegui atualizar o board/);
    board.podeEscrever = true;
    expect(await sincronizar()).toBe(0);
    const depois = await ler(projetoId, t.id);
    expect(colunaEm(depois, q).colunaId).toBe(colunaNomeada(q, 'In progress').id);
    expect(item(1).valores[campo('Status').id]!.valor).toBe('In progress');
    expect(depois.avisoBoard).toBeNull();
  });

  it('o aviso de issue que saiu do board não some por escrita de outro campo', async () => {
    // Duas issues numa tarefa (sub-issues viram tarefas próprias: junta-se uma de outro repositório).
    const OUTRO = 'GroupWave-Painel-3-0/outro';
    issueNoBoard(REPO, 1, 'Ready');
    issueNoBoard(OUTRO, 2, 'Ready');
    await ligar();
    const grupo = [
      { repo: REPO, numero: 1 },
      { repo: OUTRO, numero: 2 },
    ];
    const t = await importar(projetoId, grupo, { juntar: [grupo] });
    expect(t.issues).toHaveLength(2);
    board.itens = board.itens.filter((i) => i.numero !== 2);
    await sincronizar();
    await sincronizar();
    const aviso = `A issue ${OUTRO}#2 saiu do board.`;
    expect((await ler(projetoId, t.id)).avisoBoard).toBe(aviso);
    await http
      .patch(`/projetos/${projetoId}/tarefas/${t.id}/campos`)
      .set(amb.auth)
      .send({ prioridade: 'P0' })
      .expect(200);
    await esperar();
    expect(item(1).valores[campo('Priority').id]!.valor).toBe('P0');
    expect((await ler(projetoId, t.id)).avisoBoard).toBe(aviso);
  });
});

describe('várias issues', () => {
  let tmp: string;
  const BACK = 'dono/wave-backend';
  const FRONT = 'dono/wave-front';
  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it('duas issues em colunas diferentes', async () => {
    tmp = await mkdtemp(join(tmpdir(), 'bayeux bs '));
    const ws = await montarWorkspace(http, amb, tmp);
    git(ws.api, 'config', 'bayeux.github', BACK);
    git(ws.web, 'config', 'bayeux.github', FRONT);
    issueNoBoard(BACK, 10, 'Ready');
    issueNoBoard(FRONT, 11, 'Ready');
    const q = await ligar(ws.id);
    const grupo = [
      { repo: BACK, numero: 10 },
      { repo: FRONT, numero: 11 },
    ];
    const t = await importar(ws.id, grupo, { juntar: [grupo] });
    expect(t.issues).toHaveLength(2);

    item(10).valores[campo('Status').id] = v('Done', daqui(0));
    item(11).valores[campo('Status').id] = v('In progress', daqui(-30_000));
    expect(await sincronizar(ws.id)).toBe(1);
    const depois = await ler(ws.id, t.id);
    const col = colunaEm(depois, q);
    expect(col.colunaId).toBe(colunaNomeada(q, 'Done').id);
    const porRepo = Object.fromEntries(col.porRepositorio.map((p) => [p.repoId, p.colunaId]));
    const repoDe = (repo: string) => depois.issues.find((i) => i.repo === repo)!.repoId;
    expect(porRepo).toEqual({
      [repoDe(BACK)]: colunaNomeada(q, 'Done').id,
      [repoDe(FRONT)]: colunaNomeada(q, 'In progress').id,
    });

    await arrastar(ws.id, t.id, q, 'Ready');
    expect(
      escritasDeStatus()
        .map((m) => m.variaveis.itemId)
        .sort(),
    ).toEqual(['it-10', 'it-11']);
    expect(item(10).valores[campo('Status').id]!.valor).toBe('Ready');
    expect(item(11).valores[campo('Status').id]!.valor).toBe('Ready');
    expect(colunaEm(await ler(ws.id, t.id), q).porRepositorio).toEqual([]);
  });
});

describe('ferramenta mover_coluna do agente', () => {
  beforeAll(() => {
    roteiros = {
      inicial: [
        { tipo: 'bayeux', nome: 'mover_coluna', args: { coluna: 'xyz' } },
        { tipo: 'bayeux', nome: 'mover_coluna', args: { coluna: 'done', motivo: 'terminei' } },
        { tipo: 'texto', texto: 'fim' },
      ],
      seguinte: [{ tipo: 'texto', texto: 'ok' }],
    };
  });
  afterAll(() => {
    roteiros = undefined;
  });

  it('move só a coluna (no board também) e erra com a lista de colunas', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    const q = await ligar();
    const t = await importar(projetoId, [{ repo: REPO, numero: 1 }]);
    const antes = await ler(projetoId, t.id);
    await http
      .post(`/projetos/${projetoId}/tarefas/${t.id}/aprovar-origem`)
      .set(amb.auth)
      .expect(200);
    await http.post(`/projetos/${projetoId}/tarefas/${t.id}/sessao`).set(amb.auth).expect(201);
    for (
      let i = 0;
      i < 100 && fake.resultados.filter((r) => r.nome === 'mover_coluna').length < 2;
      i++
    )
      await new Promise((r) => setTimeout(r, 50));
    await esperar();
    const [erro, ok] = fake.resultados.filter((r) => r.nome === 'mover_coluna');
    expect(erro).toMatchObject({
      erro: true,
      texto: expect.stringMatching(/Coluna xyz não existe\. Colunas: .*Done/),
    });
    expect(ok).toMatchObject({ erro: false, texto: 'Tarefa em Done.' });
    const depois = await ler(projetoId, t.id);
    expect(colunaEm(depois, q).colunaId).toBe(colunaNomeada(q, 'Done').id);
    expect(item(1).valores[campo('Status').id]!.valor).toBe('Done');
    expect(escritasDeStatus('it-1').map((m) => m.variaveis.valor)).toContainEqual({
      singleSelectOptionId: 'st-done',
    });
    // Só a coluna: o estado interno não muda por causa dela.
    expect(depois.status).toBe(antes.status);
  });
});
