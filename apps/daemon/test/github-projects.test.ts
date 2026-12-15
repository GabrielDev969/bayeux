import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { lerLinkDoProject, projectDoLink } from '@bayeux/core';
import { ClienteGithub } from '../src/git/github/cliente';
import { boardDoPainel, GithubFalso, type ProjectFalso } from './github-falso';

const falso = new GithubFalso();
let cliente: ClienteGithub;
let board: ProjectFalso;
const REPO = 'GroupWave-Painel-3-0/painel';

beforeAll(async () => {
  await falso.iniciar();
  cliente = new ClienteGithub({ api: falso.url, web: falso.url }, falso.token);
});
afterAll(() => falso.parar());
beforeEach(() => {
  falso.issues = [];
  falso.projects = [];
  falso.mutacoes = [];
  falso.escopos = null;
  falso.milestones = [];
  falso.modelos = [];
  falso.falharCriarIssueEm = null;
  board = boardDoPainel(falso);
});

const campo = (nome: string) => board.campos.find((c) => c.nome === nome)!;
const opcao = (nome: string, valor: string) => campo(nome).opcoes.find((o) => o.nome === valor)!;

describe('lerLinkDoProject', () => {
  it('lê o link de uma visão com filterQuery', () => {
    const url =
      'https://github.com/orgs/GroupWave-Painel-3-0/projects/1/views/3?filterQuery=status%3AReady';
    expect(lerLinkDoProject(url)).toEqual({
      project: 'GroupWave-Painel-3-0/1',
      visao: 3,
      filterQuery: 'status:Ready',
    });
    expect(projectDoLink(url)).toBe('GroupWave-Painel-3-0/1');
  });
  it('link sem visão e valor que não é link', () => {
    expect(lerLinkDoProject('https://github.com/users/gabriel/projects/7')).toEqual({
      project: 'gabriel/7',
      visao: null,
      filterQuery: null,
    });
    expect(lerLinkDoProject('org/12')).toBeNull();
    expect(projectDoLink('org/12')).toBe('org/12');
  });
});

describe('lerProject', () => {
  it('traz as opções do Status na ordem do board, os campos com tipo e as visões', async () => {
    const p = await cliente.lerProject('GroupWave-Painel-3-0/1');
    expect(p.id).toBe(board.id);
    expect(p.titulo).toBe(board.titulo);
    expect(p.podeEscrever).toBe(true);
    expect(p.campoStatus?.opcoes.map((o) => o.nome)).toEqual([
      'Triage',
      'Backlog',
      'Refinement',
      'Ready',
      'In progress',
      'In review',
      'Done',
      'Blocked',
    ]);
    const tipos = Object.fromEntries(p.campos.map((c) => [c.nome, c.tipo]));
    expect(tipos).toMatchObject({
      Status: 'single_select',
      Priority: 'single_select',
      'Story points': 'number',
      'Target date': 'date',
    });
    expect(p.visoes).toEqual([{ numero: 3, nome: 'Ready', filtro: 'status:Ready assignee:@me' }]);
  });
  it('project de usuário (users/<login>) e @me', async () => {
    board.dono = 'gabriel';
    board.usuario = true;
    expect((await cliente.lerProject('gabriel/1')).id).toBe(board.id);
    expect((await cliente.lerProject('@me/1')).id).toBe(board.id);
  });
  it('erro que não é NOT_FOUND na organização (SAML) aparece, sem cair para usuário', async () => {
    falso.erroDeOrganizacao = {
      type: 'FORBIDDEN',
      message: 'Resource protected by organization SAML enforcement.',
    };
    try {
      await expect(cliente.lerProject('GroupWave-Painel-3-0/1')).rejects.toThrow(
        /SAML enforcement/,
      );
    } finally {
      falso.erroDeOrganizacao = null;
    }
  });
  it('project inexistente dá erro', async () => {
    await expect(cliente.lerProject('outro/9')).rejects.toThrow(/não encontrado/);
  });
});

describe('itensDoProject', () => {
  it('traz valores com atualizadoEm, quem mudou e o pai nativo', async () => {
    falso.issues.push(
      {
        repo: REPO,
        number: 1,
        title: 'Épico',
        body: '',
        autor: 'a',
        associacao: 'MEMBER',
        labels: [],
      },
      {
        repo: REPO,
        number: 2,
        title: 'Filha',
        body: 'corpo',
        autor: 'a',
        associacao: 'MEMBER',
        labels: ['bug'],
        pai: { repo: REPO, numero: 1 },
      },
    );
    board.itens.push({
      itemId: 'it-2',
      repo: REPO,
      numero: 2,
      valores: {
        [campo('Status').id]: { valor: 'Ready', atualizadoEm: '2026-12-10T10:00:00Z' },
        [campo('Story points').id]: { valor: '3', atualizadoEm: '2026-12-11T10:00:00Z' },
      },
      atualizadoPor: 'maria',
    });
    const { itens, cortado } = await cliente.itensDoProject('GroupWave-Painel-3-0/1', {});
    expect(cortado).toBe(false);
    expect(itens).toHaveLength(1);
    const i = itens[0]!;
    expect(i.itemId).toBe('it-2');
    expect(i.issue).toMatchObject({
      repo: REPO,
      numero: 2,
      titulo: 'Filha',
      rotulos: ['bug'],
      fechada: false,
      pai: { repo: REPO, numero: 1 },
    });
    expect(i.issue.issueId).toBeTruthy();
    expect(i.valores[campo('Status').id]).toEqual({
      valor: 'Ready',
      atualizadoEm: '2026-12-10T10:00:00Z',
    });
    expect(i.valores[campo('Story points').id]!.valor).toBe('3');
    expect(i.atualizadoPor).toBe('maria');
  });
  it('itensPorIds busca pelos ids dos itens', async () => {
    falso.issues.push({
      repo: REPO,
      number: 5,
      title: 'x',
      body: '',
      autor: 'a',
      associacao: 'MEMBER',
      labels: [],
    });
    board.itens.push({ itemId: 'it-5', repo: REPO, numero: 5, valores: {}, atualizadoPor: null });
    const r = await cliente.itensPorIds(['it-5', 'nao-existe']);
    expect(r.itens.map((i) => i.itemId)).toEqual(['it-5']);
    expect(r.itens[0]!.atualizadoPor).toBeNull();
    expect(r.ausentes).toEqual(['nao-existe']);
  });
});

describe('criar e mexer no board', () => {
  it('criarIssue + adicionarAoProject + atualizarCampo + limpar + sub-issue', async () => {
    const nova = await cliente.criarIssue(REPO, {
      titulo: 'Nova',
      corpo: 'texto',
      labels: ['feature'],
      responsaveis: ['gabriel'],
      milestone: null,
    });
    expect(nova.numero).toBeGreaterThan(0);
    expect(nova.url).toContain(`/${REPO}/issues/${nova.numero}`);
    expect(nova.issueId).toBeTruthy();
    expect(falso.issues.find((i) => i.number === nova.numero)?.labels).toEqual(['feature']);

    const itemId = await cliente.adicionarAoProject(board.id, nova.issueId);
    expect(itemId).toBeTruthy();
    await cliente.atualizarCampo(board.id, itemId, campo('Priority'), 'P1');
    await cliente.atualizarCampo(board.id, itemId, campo('Target date'), '2026-12-20');
    await cliente.atualizarCampo(board.id, itemId, campo('Story points'), 3);
    await cliente.atualizarCampo(board.id, itemId, campo('Priority'), null);

    const nomes = falso.mutacoes.map((m) => m.nome);
    expect(nomes).toEqual([
      'AdicionarAoProject',
      'AtualizarCampo',
      'AtualizarCampo',
      'AtualizarCampo',
      'LimparCampo',
    ]);
    expect(falso.mutacoes[0]!.variaveis).toMatchObject({
      projectId: board.id,
      contentId: nova.issueId,
    });
    expect(falso.mutacoes[1]!.variaveis).toMatchObject({
      projectId: board.id,
      itemId,
      fieldId: campo('Priority').id,
      valor: { singleSelectOptionId: opcao('Priority', 'P1').id },
    });
    expect(falso.mutacoes[2]!.variaveis).toMatchObject({ valor: { date: '2026-12-20' } });
    expect(falso.mutacoes[3]!.variaveis).toMatchObject({ valor: { number: 3 } });
    expect(falso.mutacoes[4]!.variaveis).toEqual({
      projectId: board.id,
      itemId,
      fieldId: campo('Priority').id,
    });

    // O estado do board reflete o que foi escrito.
    const item = board.itens.find((i) => i.itemId === itemId)!;
    expect(item.valores[campo('Story points').id]!.valor).toBe('3');
    expect(item.valores[campo('Priority').id]).toBeUndefined();

    const pai = await cliente.criarIssue(REPO, {
      titulo: 'Pai',
      corpo: '',
      labels: [],
      responsaveis: [],
      milestone: null,
    });
    await cliente.adicionarSubIssue(pai.issueId, nova.issueId);
    expect(falso.mutacoes.at(-1)).toEqual({
      nome: 'AdicionarSubIssue',
      variaveis: { issueId: pai.issueId, subIssueId: nova.issueId },
    });
    expect(falso.issues.find((i) => i.number === nova.numero)?.pai).toEqual({
      repo: REPO,
      numero: pai.numero,
    });
  });
  it('opção inexistente no single_select dá erro e falha na criação aparece', async () => {
    await expect(cliente.atualizarCampo(board.id, 'x', campo('Priority'), 'P9')).rejects.toThrow(
      /P9/,
    );
    falso.falharCriarIssueEm = REPO;
    await expect(
      cliente.criarIssue(REPO, {
        titulo: 'x',
        corpo: '',
        labels: [],
        responsaveis: [],
        milestone: null,
      }),
    ).rejects.toThrow(/500/);
  });
});

describe('repositório e conta', () => {
  it('labels, milestones e modelos de issue', async () => {
    falso.labels.add('bug');
    falso.milestones.push({ repo: REPO, numero: 4, titulo: 'v1' });
    falso.modelos.push({
      repo: REPO,
      arquivo: 'bug.md',
      conteudo: '---\nname: Bug\nlabels: bug, urgente\n---\n## Passos\n',
    });
    expect((await cliente.labelsDoRepo(REPO)).map((l) => l.nome)).toEqual(['bug']);
    expect(await cliente.milestonesDoRepo(REPO)).toEqual([{ numero: 4, titulo: 'v1' }]);
    expect(await cliente.modelosDeIssue(REPO)).toEqual([
      { nome: 'Bug', corpo: '## Passos\n', labels: ['bug', 'urgente'] },
    ]);
    expect(await cliente.modelosDeIssue('outro/repo')).toEqual([]);
  });
  it('escopos lê o cabeçalho; sem cabeçalho, null', async () => {
    falso.escopos = 'repo, read:org, read:project';
    expect(await cliente.escopos()).toEqual(['repo', 'read:org', 'read:project']);
    falso.escopos = null;
    expect(await cliente.escopos()).toBeNull();
  });
});
