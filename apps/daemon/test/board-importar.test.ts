import { ListaPreviaIssues, ListaQuadros, TarefaDetalhe, type QuadroBoard } from '@bayeux/core';
import { FakeProvider } from '@bayeux/providers';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { QuadrosService } from '../src/quadros/quadros.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { boardDoPainel, GithubFalso, type ProjectFalso } from './github-falso';
import { git, montarWorkspace, type WorkspaceDeTeste } from './workspace-ajudantes';

const github = new GithubFalso();
let amb: Ambiente;
let http: ReturnType<typeof request>;
let projetoId: string;
let board: ProjectFalso;
const REPO = 'GroupWave-Painel-3-0/painel';
const LINK = 'https://github.com/orgs/GroupWave-Painel-3-0/projects/1';

beforeAll(async () => {
  await github.iniciar();
  process.env.BAYEUX_GITHUB_API = github.url;
});
afterAll(async () => {
  await github.parar();
  delete process.env.BAYEUX_GITHUB_API;
});
beforeEach(async () => {
  github.issues = [];
  github.projects = [];
  github.mutacoes = [];
  github.escopos = null;
  github.milestones = [];
  github.modelos = [];
  board = boardDoPainel(github);
  amb = await criarAmbiente({ provedor: new FakeProvider() });
  http = request(amb.app.getHttpServer());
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
const agora = '2026-12-10T10:00:00Z';
const v = (valor: string) => ({ valor, atualizadoEm: agora });

function issueNoBoard(
  repo: string,
  numero: number,
  status: string,
  extra: {
    responsaveis?: string[];
    labels?: string[];
    pai?: { repo: string; numero: number };
    campos?: Record<string, string>;
  } = {},
) {
  github.issues.push({
    repo,
    number: numero,
    title: `Issue ${numero}`,
    body: 'corpo',
    autor: 'ana',
    associacao: 'MEMBER',
    labels: extra.labels ?? [],
    responsaveis: extra.responsaveis ?? [],
    ...(extra.pai ? { pai: extra.pai } : {}),
  });
  const valores: Record<string, { valor: string; atualizadoEm: string }> = {
    [campo('Status').id]: v(status),
  };
  for (const [nome, valor] of Object.entries(extra.campos ?? {}))
    valores[campo(nome).id] = v(valor);
  board.itens.push({ itemId: `it-${numero}`, repo, numero, valores, atualizadoPor: null });
}

async function ligar(id = projetoId) {
  await http.post(`/projetos/${id}/board`).set(amb.auth).send({ link: LINK }).expect(201);
  await amb.app.get(QuadrosService).aguardar();
  return ListaQuadros.parse(
    (await http.get(`/projetos/${id}/quadros`).set(amb.auth).expect(200)).body,
  ).quadros.find((q) => q.tipo === 'github')!;
}
const colunaNomeada = (q: QuadroBoard, nome: string) => q.colunas.find((c) => c.nome === nome)!;
const importar = (
  id: string,
  issues: { repo: string; numero: number }[],
  extra: Record<string, unknown> = {},
) =>
  http
    .post(`/projetos/${id}/github/issues/importar`)
    .set(amb.auth)
    .send({ issues, ...extra });
const tarefasDe = async (id: string) =>
  (await http.get(`/projetos/${id}/tarefas`).set(amb.auth).expect(200)).body as { id: string }[];

const completa = {
  Priority: 'P1',
  Size: 'M',
  'Story points': '3',
  'Start date': '2026-12-16',
  'Target date': '2026-12-20',
  'Item Type': 'Bug',
};

describe('filtros do board', () => {
  it('colunas com contagem, responsáveis com o conectado primeiro e valores dos campos', async () => {
    issueNoBoard(REPO, 1, 'Ready', { responsaveis: ['maria', 'gabriel'], labels: ['bug'] });
    issueNoBoard(REPO, 2, 'Ready', { responsaveis: ['maria'] });
    issueNoBoard(REPO, 3, 'Backlog');
    const url = encodeURIComponent(`${LINK}/views/3`);
    const r = (
      await http.get(`/projetos/${projetoId}/board/filtros?link=${url}`).set(amb.auth).expect(200)
    ).body;
    expect(r.quadroId).toBeNull();
    expect(r.colunas.find((c: { nome: string }) => c.nome === 'Ready')).toEqual({
      nome: 'Ready',
      quantidade: 2,
    });
    expect(r.colunas.find((c: { nome: string }) => c.nome === 'Backlog').quantidade).toBe(1);
    expect(r.responsaveis[0]).toBe('gabriel');
    expect(r.responsaveis).toContain('maria');
    expect(r.prioridades).toEqual(['P0', 'P1', 'P2']);
    expect(r.itemTypes).toEqual(['Bug', 'Feature', 'Task']);
    expect(r.tamanhos).toEqual(['XS', 'S', 'M', 'L', 'XL']);
    expect(r.labels).toEqual(['bug']);
    expect(r.filtroDoLink).toEqual({ status: 'Ready', responsavel: '@me' });
    // Não ligou o board.
    expect(
      (
        await http.get(`/projetos/${projetoId}/quadros`).set(amb.auth).expect(200)
      ).body.quadros.filter((q: { tipo: string }) => q.tipo === 'github'),
    ).toHaveLength(0);
  });

  it('com o board ligado e sem link, usa o dele', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    const q = await ligar();
    const r = (await http.get(`/projetos/${projetoId}/board/filtros`).set(amb.auth).expect(200))
      .body;
    expect(r.quadroId).toBe(q.id);
    expect(r.filtroDoLink).toBeNull();
    expect(r.aviso).toBeNull();
    expect(r.colunas.find((c: { nome: string }) => c.nome === 'Ready').quantidade).toBe(1);
  });
});

describe('importar com o board', () => {
  it('importa Ready do usuário com os campos do board', async () => {
    issueNoBoard(REPO, 1, 'Ready', {
      responsaveis: ['gabriel'],
      labels: ['bug', 'api'],
      campos: completa,
    });
    issueNoBoard(REPO, 2, 'Ready', { responsaveis: ['maria'] });
    issueNoBoard(REPO, 3, 'Backlog', { responsaveis: ['gabriel'] });
    const q = await ligar();
    // A visão 3 (status:Ready assignee:@me) colada no link: só a 1.
    const previa = ListaPreviaIssues.parse(
      (
        await http
          .get(`/projetos/${projetoId}/github/issues/previa`)
          .query({ project: `${LINK}/views/3` })
          .set(amb.auth)
          .expect(200)
      ).body,
    );
    expect(previa.issues.map((i) => i.numero)).toEqual([1]);
    expect(previa.issues[0]).toMatchObject({
      coluna: 'Ready',
      tarefaLigada: null,
      pai: null,
      jaImportada: false,
    });
    expect(previa.issues[0]!.campos).toMatchObject({ prioridade: 'P1', tamanho: 'M', pontos: 3 });
    expect(previa.issues[0]!.issueId).toBeTruthy();

    const r = await importar(projetoId, [{ repo: REPO, numero: 1 }]).expect(201);
    const t = TarefaDetalhe.parse(r.body[0]).tarefa;
    expect(t.campos).toEqual({
      prioridade: 'P1',
      tamanho: 'M',
      pontos: 3,
      inicio: '2026-12-16',
      entrega: '2026-12-20',
      tipoNoBoard: 'Bug',
      labels: ['bug', 'api'],
    });
    expect(t.tipo).toBe('bug');
    expect(t.complexidade).toBe('media');
    expect(t.origem).toMatchObject({ repo: REPO, numero: 1 });
    expect(t.colunas.find((c) => c.quadroId === q.id)?.colunaId).toBe(colunaNomeada(q, 'Ready').id);
    expect(t.issues).toHaveLength(1);
    expect(t.issues[0]).toMatchObject({
      repo: REPO,
      numero: 1,
      quadroId: q.id,
      itemId: 'it-1',
      papel: 'filha',
    });

    const depois = ListaPreviaIssues.parse(
      (
        await http
          .get(`/projetos/${projetoId}/github/issues/previa`)
          .query({ project: LINK })
          .set(amb.auth)
          .expect(200)
      ).body,
    );
    expect(depois.issues.find((i) => i.numero === 1)).toMatchObject({
      jaImportada: true,
      tarefaLigada: { id: t.id, codigo: t.codigo },
    });
  });

  it('a prévia sem project usa o board ligado do projeto', async () => {
    issueNoBoard(REPO, 1, 'Ready');
    issueNoBoard(REPO, 2, 'Backlog');
    await ligar();
    const previa = ListaPreviaIssues.parse(
      (
        await http
          .get(`/projetos/${projetoId}/github/issues/previa`)
          .query({ status: 'Ready' })
          .set(amb.auth)
          .expect(200)
      ).body,
    );
    expect(previa.issues.map((i) => i.numero)).toEqual([1]);
  });

  it('filtros novos viram termos da consulta do board', async () => {
    issueNoBoard(REPO, 1, 'Ready', { campos: { Priority: 'P0', Size: 'S', 'Item Type': 'Bug' } });
    issueNoBoard(REPO, 2, 'Ready', { campos: { Priority: 'P1', Size: 'S', 'Item Type': 'Task' } });
    const nums = async (query: Record<string, string>) =>
      ListaPreviaIssues.parse(
        (
          await http
            .get(`/projetos/${projetoId}/github/issues/previa`)
            .query({ project: LINK, ...query })
            .set(amb.auth)
            .expect(200)
        ).body,
      ).issues.map((i) => i.numero);
    expect(await nums({ prioridade: 'P0' })).toEqual([1]);
    expect(await nums({ itemType: 'Task' })).toEqual([2]);
    expect(await nums({ tamanho: 'S' })).toEqual([1, 2]);
    expect(await nums({ consulta: 'priority:P1' })).toEqual([2]);
  });

  it('importar de novo atualiza, não duplica', async () => {
    issueNoBoard(REPO, 1, 'Ready', { campos: completa });
    const q = await ligar();
    const primeira = TarefaDetalhe.parse(
      (await importar(projetoId, [{ repo: REPO, numero: 1 }]).expect(201)).body[0],
    ).tarefa;
    board.itens[0]!.valores[campo('Priority').id] = v('P0');
    board.itens[0]!.valores[campo('Status').id] = v('In progress');
    const segunda = TarefaDetalhe.parse(
      (await importar(projetoId, [{ repo: REPO, numero: 1 }]).expect(201)).body[0],
    ).tarefa;
    expect(segunda.id).toBe(primeira.id);
    expect(await tarefasDe(projetoId)).toHaveLength(1);
    expect(segunda.campos.prioridade).toBe('P0');
    expect(segunda.colunas.find((c) => c.quadroId === q.id)).toMatchObject({
      colunaId: colunaNomeada(q, 'In progress').id,
      origem: 'board',
    });
    expect(segunda.issues).toHaveLength(1);
  });

  it('board grande: a issue além dos primeiros 2000 itens chega com coluna e campos', async () => {
    // Como o Wave Painel (milhares de itens): a lida do board inteiro para em 2000.
    for (let n = 1; n <= 2100; n++) issueNoBoard(REPO, n, 'Backlog');
    issueNoBoard(REPO, 9999, 'In progress', { campos: completa });
    const q = await ligar();
    const t = TarefaDetalhe.parse(
      (await importar(projetoId, [{ repo: REPO, numero: 9999 }]).expect(201)).body[0],
    ).tarefa;
    expect(t.colunas.find((c) => c.quadroId === q.id)).toMatchObject({
      colunaId: colunaNomeada(q, 'In progress').id,
    });
    expect(t.campos).toMatchObject({ prioridade: 'P1', tamanho: 'M', pontos: 3 });
    expect(t.issues[0]).toMatchObject({ numero: 9999, itemId: 'it-9999', quadroId: q.id });
    // Os filtros leem o board inteiro até o limite e dizem que as contagens são parciais.
    const r = (await http.get(`/projetos/${projetoId}/board/filtros`).set(amb.auth).expect(200))
      .body;
    expect(r.aviso).toMatch(/^O board tem mais de 2000 itens: as contagens/);
  });

  it('duas importações ao mesmo tempo não duplicam a tarefa', async () => {
    issueNoBoard(REPO, 1, 'Ready', { campos: completa });
    await ligar();
    const [a, b] = await Promise.all([
      importar(projetoId, [{ repo: REPO, numero: 1 }]),
      importar(projetoId, [{ repo: REPO, numero: 1 }]),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(await tarefasDe(projetoId)).toHaveLength(1);
    expect(a.body[0].tarefa.id).toBe(b.body[0].tarefa.id);
  });

  it('campos sem correspondência ficam só para ver', async () => {
    board.campos.push({ id: 'F_extra', nome: 'Squad', tipo: 'text', opcoes: [] });
    issueNoBoard(REPO, 1, 'Ready');
    board.itens[0]!.valores['F_extra'] = v('Pagamentos');
    await ligar();
    const t = TarefaDetalhe.parse(
      (await importar(projetoId, [{ repo: REPO, numero: 1 }]).expect(201)).body[0],
    ).tarefa;
    expect(t.camposDoBoard).toContainEqual({ nome: 'Squad', valor: 'Pagamentos' });
    expect(t.camposDoBoard.some((c) => c.nome === 'Priority')).toBe(false);
  });
});

describe('importar no workspace', () => {
  let tmp: string;
  let ws: WorkspaceDeTeste;
  const BACK = 'dono/wave-backend';
  const FRONT = 'dono/wave-front';

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'bayeux bi '));
    ws = await montarWorkspace(http, amb, tmp);
    git(ws.api, 'config', 'bayeux.github', BACK);
    git(ws.web, 'config', 'bayeux.github', FRONT);
  });
  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it('juntar duas issues de repositórios diferentes numa tarefa', async () => {
    issueNoBoard(BACK, 7, 'Ready', { campos: { Priority: 'P1' } });
    issueNoBoard(FRONT, 3, 'Ready');
    const q = await ligar(ws.id);
    const r = await importar(
      ws.id,
      [
        { repo: BACK, numero: 7 },
        { repo: FRONT, numero: 3 },
      ],
      {
        juntar: [
          [
            { repo: BACK, numero: 7 },
            { repo: FRONT, numero: 3 },
          ],
        ],
      },
    ).expect(201);
    expect(r.body).toHaveLength(1);
    const t = TarefaDetalhe.parse(r.body[0]).tarefa;
    expect(t.issues.map((i) => i.repo).sort()).toEqual([BACK, FRONT]);
    expect(t.repositorios.slice().sort()).toEqual(ws.repos.map((x) => x.id).sort());
    expect(t.colunas.find((c) => c.quadroId === q.id)?.colunaId).toBe(colunaNomeada(q, 'Ready').id);
    expect(await tarefasDe(ws.id)).toHaveLength(1);
  });

  it('juntar duas do mesmo repositório dá 400', async () => {
    issueNoBoard(BACK, 7, 'Ready');
    issueNoBoard(BACK, 8, 'Ready');
    await ligar(ws.id);
    await importar(
      ws.id,
      [
        { repo: BACK, numero: 7 },
        { repo: BACK, numero: 8 },
      ],
      {
        juntar: [
          [
            { repo: BACK, numero: 7 },
            { repo: BACK, numero: 8 },
          ],
        ],
      },
    ).expect(400);
    expect(await tarefasDe(ws.id)).toHaveLength(0);
  });

  it('raiz marcada traz as filhas', async () => {
    issueNoBoard(BACK, 10, 'Ready');
    issueNoBoard(BACK, 11, 'Ready', { pai: { repo: BACK, numero: 10 } });
    issueNoBoard(FRONT, 12, 'Ready', { pai: { repo: BACK, numero: 10 } });
    await ligar(ws.id);
    const r = await importar(ws.id, [{ repo: BACK, numero: 10 }]).expect(201);
    expect(r.body).toHaveLength(1);
    const t = TarefaDetalhe.parse(r.body[0]).tarefa;
    expect(t.issues.map((i) => [i.numero, i.papel]).sort()).toEqual([
      [10, 'raiz'],
      [11, 'filha'],
      [12, 'filha'],
    ]);
    expect(t.repositorios.slice().sort()).toEqual(ws.repos.map((x) => x.id).sort());

    // Marcar só uma filha importa só ela (a outra já está ligada: não duplica).
    issueNoBoard(BACK, 20, 'Ready');
    issueNoBoard(BACK, 21, 'Ready', { pai: { repo: BACK, numero: 20 } });
    const so = TarefaDetalhe.parse(
      (await importar(ws.id, [{ repo: BACK, numero: 21 }]).expect(201)).body[0],
    ).tarefa;
    expect(so.issues.map((i) => i.numero)).toEqual([21]);
    // Sem as filhas.
    const sem = TarefaDetalhe.parse(
      (await importar(ws.id, [{ repo: BACK, numero: 20 }], { comFilhas: false }).expect(201))
        .body[0],
    ).tarefa;
    expect(sem.issues.map((i) => i.numero)).toEqual([20]);
  });

  it('raiz nova não se junta à tarefa de uma filha que já existe', async () => {
    issueNoBoard(BACK, 60, 'Ready');
    issueNoBoard(BACK, 61, 'Ready', { pai: { repo: BACK, numero: 60 } });
    await ligar(ws.id);
    const filha = TarefaDetalhe.parse(
      (await importar(ws.id, [{ repo: BACK, numero: 61 }]).expect(201)).body[0],
    ).tarefa;
    const r = await importar(ws.id, [{ repo: BACK, numero: 60 }]).expect(201);
    const raiz = TarefaDetalhe.parse(r.body[0]).tarefa;
    expect(raiz.id).not.toBe(filha.id);
    expect(raiz.issues.map((i) => [i.numero, i.papel])).toEqual([[60, 'raiz']]);
    expect(raiz.origem).toMatchObject({ numero: 60 });
    const depois = TarefaDetalhe.parse(
      (await http.get(`/projetos/${ws.id}/tarefas/${filha.id}`).set(amb.auth).expect(200)).body,
    ).tarefa;
    expect(depois.issues.map((i) => i.numero)).toEqual([61]);
    expect(await tarefasDe(ws.id)).toHaveLength(2);
  });

  it('importar a raiz não mexe nos campos nem na coluna da tarefa da filha', async () => {
    issueNoBoard(BACK, 20, 'Ready', { campos: { Priority: 'P2' } });
    issueNoBoard(BACK, 21, 'In progress', {
      pai: { repo: BACK, numero: 20 },
      campos: { Priority: 'P1' },
    });
    const q = await ligar(ws.id);
    const t1 = TarefaDetalhe.parse(
      (await importar(ws.id, [{ repo: BACK, numero: 20 }], { comFilhas: false }).expect(201))
        .body[0],
    ).tarefa;
    const t2 = TarefaDetalhe.parse(
      (await importar(ws.id, [{ repo: BACK, numero: 21 }]).expect(201)).body[0],
    ).tarefa;
    expect(t1.id).not.toBe(t2.id);
    await importar(ws.id, [{ repo: BACK, numero: 20 }]).expect(201);
    const ler = async (id: string) =>
      TarefaDetalhe.parse(
        (await http.get(`/projetos/${ws.id}/tarefas/${id}`).set(amb.auth).expect(200)).body,
      ).tarefa;
    const a = await ler(t1.id);
    const b = await ler(t2.id);
    expect(a.campos.prioridade).toBe('P2');
    expect(a.issues.map((i) => i.numero)).toEqual([20]);
    expect(b.campos.prioridade).toBe('P1');
    expect(b.colunas.find((c) => c.quadroId === q.id)?.colunaId).toBe(
      colunaNomeada(q, 'In progress').id,
    );
  });

  it('juntar sem board também grava as ligações: importar de novo não duplica', async () => {
    github.issues.push(
      {
        repo: BACK,
        number: 7,
        title: 'a',
        body: 'x',
        autor: 'ana',
        associacao: 'MEMBER',
        labels: [],
      },
      {
        repo: FRONT,
        number: 3,
        title: 'b',
        body: 'x',
        autor: 'ana',
        associacao: 'MEMBER',
        labels: [],
      },
    );
    const grupo = [
      { repo: BACK, numero: 7 },
      { repo: FRONT, numero: 3 },
    ];
    const t = TarefaDetalhe.parse(
      (await importar(ws.id, grupo, { juntar: [grupo] }).expect(201)).body[0],
    ).tarefa;
    expect(t.issues).toHaveLength(2);
    expect(t.issues.every((i) => i.quadroId === null && i.itemId === null)).toBe(true);
    await importar(ws.id, [grupo[0]!]).expect(201);
    await importar(ws.id, grupo, { juntar: [] }).expect(201);
    expect(await tarefasDe(ws.id)).toHaveLength(1);
  });

  it('cada issue fica numa tarefa só: filha que também é pai e membro de grupo que também é filha', async () => {
    issueNoBoard(BACK, 40, 'Ready');
    issueNoBoard(BACK, 41, 'Ready', { pai: { repo: BACK, numero: 40 } });
    issueNoBoard(BACK, 42, 'Ready', { pai: { repo: BACK, numero: 41 } });
    await ligar(ws.id);
    // 41 e 42 marcadas, 42 antes: 41 é raiz de 42, numa tarefa só.
    const r = await importar(ws.id, [
      { repo: BACK, numero: 42 },
      { repo: BACK, numero: 41 },
    ]).expect(201);
    expect(r.body).toHaveLength(1);
    expect(
      TarefaDetalhe.parse(r.body[0])
        .tarefa.issues.map((i) => [i.numero, i.papel])
        .sort(),
    ).toEqual([
      [41, 'raiz'],
      [42, 'filha'],
    ]);

    issueNoBoard(BACK, 50, 'Ready', { pai: { repo: BACK, numero: 52 } });
    issueNoBoard(FRONT, 51, 'Ready');
    issueNoBoard(BACK, 52, 'Ready');
    const g = [
      { repo: BACK, numero: 50 },
      { repo: FRONT, numero: 51 },
    ];
    const r2 = await importar(ws.id, [...g, { repo: BACK, numero: 52 }], { juntar: [g] }).expect(
      201,
    );
    const todas = r2.body
      .flatMap((x: unknown) => TarefaDetalhe.parse(x).tarefa.issues.map((i) => i.numero))
      .sort();
    expect(todas).toEqual([50, 51, 52]);
    expect(await tarefasDe(ws.id)).toHaveLength(3);
  });
});
