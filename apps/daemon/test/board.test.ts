import { ListaQuadros, ResultadoLeituraBoard, TarefaDetalhe, type QuadroBoard } from '@bayeux/core';
import { FakeProvider } from '@bayeux/providers';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BANCO, type Banco } from '../src/banco/banco';
import { tarefas } from '../src/banco/schema';
import { propor } from '../src/quadros/proposta';
import { QuadrosService } from '../src/quadros/quadros.service';
import { SincronizacaoBoardService } from '../src/quadros/sincronizacao.service';
import { TarefasService } from '../src/tarefas/tarefas.service';
import { IssuesService } from '../src/git/issues.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { boardDoPainel, GithubFalso, type ProjectFalso } from './github-falso';
import { criarTarefa } from './workspace-ajudantes';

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
  github.reposProibidos = new Set();
  github.falharItensDasIssues = 0;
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

const banco = (): Banco => amb.app.get(BANCO);
const quadrosSvc = (): QuadrosService => amb.app.get(QuadrosService);
/** Espera a coluna e a escrita no board (que rodam na fila da tarefa) acabarem. */
async function esperarEscrita() {
  for (let i = 0; i < 3; i++) {
    await quadrosSvc().aguardar();
    await amb.app.get(SincronizacaoBoardService).aguardar();
  }
}
const campo = (nome: string) => board.campos.find((c) => c.nome === nome)!;

function issueNoBoard(numero: number, status: string, titulo = `Issue ${numero}`) {
  github.issues.push({
    repo: REPO,
    number: numero,
    title: titulo,
    body: 'corpo',
    autor: 'ana',
    associacao: 'MEMBER',
    labels: [],
  });
  board.itens.push({
    itemId: `it-${numero}`,
    repo: REPO,
    numero,
    valores: { [campo('Status').id]: { valor: status, atualizadoEm: '2026-12-10T10:00:00Z' } },
    atualizadoPor: null,
  });
}

async function ligar(link = LINK) {
  const r = await http
    .post(`/projetos/${projetoId}/board`)
    .set(amb.auth)
    .send({ link })
    .expect(201);
  return ResultadoLeituraBoard.parse(r.body);
}
async function listar(): Promise<QuadroBoard[]> {
  await quadrosSvc().aguardar();
  return ListaQuadros.parse(
    (await http.get(`/projetos/${projetoId}/quadros`).set(amb.auth).expect(200)).body,
  ).quadros;
}
const nomeDe = (q: QuadroBoard, id: string) => q.colunas.find((c) => c.id === id)!.nome;
const colunaNomeada = (q: QuadroBoard, nome: string) => q.colunas.find((c) => c.nome === nome)!;

async function tarefaDaIssue(numero: number, repo = REPO) {
  const t = await criarTarefa(http, amb, projetoId);
  const origem = {
    tipo: 'github-issue',
    repo,
    numero,
    url: `https://github.com/${repo}/issues/${numero}`,
    autor: 'ana',
    externa: false,
    aprovadaEm: null,
  };
  banco()
    .update(tarefas)
    .set({ origem: JSON.stringify(origem) })
    .where(eq(tarefas.id, t.id))
    .run();
  await quadrosSvc().aguardar();
  return t;
}

describe('proposta', () => {
  it('proposta do PainelWave', async () => {
    const { quadro } = await ligar();
    const { body } = await http
      .get(`/projetos/${projetoId}/board/${quadro.id}/proposta`)
      .set(amb.auth)
      .expect(200);
    const papelDe = (nome: string) =>
      body.papeis.find((p: { colunaId: string }) => p.colunaId === colunaNomeada(quadro, nome).id)
        .papel;
    for (const n of ['Triage', 'Backlog', 'Refinement', 'Ready'])
      expect(papelDe(n)).toBe('esperando');
    expect(papelDe('In progress')).toBe('trabalhando');
    expect(papelDe('In review')).toBe('revisao');
    expect(papelDe('Done')).toBe('pronto');
    expect(papelDe('Blocked')).toBe('bloqueado');
    expect(body.destinos.esperando).toBeNull();
    const emProgresso = colunaNomeada(quadro, 'In progress').id;
    expect(body.destinos).toEqual({
      esperando: null,
      trabalhando: emProgresso,
      aguardando: emProgresso,
      revisao: emProgresso,
      pronto: colunaNomeada(quadro, 'In review').id,
      bloqueado: emProgresso,
      falhou: emProgresso,
    });
    expect(body.reserva).toBe(emProgresso);
    expect(body.correspondencia).toEqual({
      prioridade: campo('Priority').id,
      tamanho: campo('Size').id,
      pontos: campo('Story points').id,
      inicio: campo('Start date').id,
      entrega: campo('Target date').id,
      tipoNoBoard: campo('Item Type').id,
    });
  });
  it('propor é pura e reconhece nomes sem caixa nem acento', () => {
    const r = propor(
      [
        { id: 'a', nome: 'TO DO' },
        { id: 'b', nome: 'Doing' },
        { id: 'c', nome: 'Revisão' },
      ],
      [],
    );
    expect(r.papeis.map((p) => p.papel)).toEqual(['esperando', 'trabalhando', 'esperando']);
    const r2 = propor([{ id: 'c', nome: 'Revisão' }], [], {
      colunas: [{ nome: 'revisao', papel: 'revisao' }],
    });
    expect(r2.papeis[0]!.papel).toBe('revisao');
  });
});

describe('ligar', () => {
  it('board sem configurar não escreve nem move; configurar põe na coluna do board', async () => {
    issueNoBoard(7, 'Ready');
    const t = await tarefaDaIssue(7);
    const { quadro } = await ligar();
    expect(quadro.configurado).toBe(false);
    expect(quadro.nome).toBe(board.titulo);
    const colunaNoBoard = async () =>
      TarefaDetalhe.parse(
        (await http.get(`/projetos/${projetoId}/tarefas/${t.id}`).set(amb.auth).expect(200)).body,
      ).tarefa.colunas.find((c) => c.quadroId === quadro.id)?.colunaId;
    // Arrastar num board sem configurar é recusado: mover só aqui deixaria o cartão diferente do board.
    const r = await http
      .patch(`/projetos/${projetoId}/tarefas/${t.id}/coluna`)
      .set(amb.auth)
      .send({ quadroId: quadro.id, colunaId: colunaNomeada(quadro, 'Done').id })
      .expect(409);
    expect(r.body.mensagem).toBe('Board sem configurar: configure na seção Board para mover.');
    // A orquestração também não mexe na coluna desse board (o estado interno muda normalmente).
    await amb.app.get(TarefasService).mudarStatus(projetoId, t.id, 'trabalhando', 'agente');
    await esperarEscrita();
    expect(await colunaNoBoard()).toBe(colunaNomeada(quadro, 'Ready').id);
    // O agente (mover_coluna) também não move nesse board: move no quadro local.
    let erro: unknown = null;
    try {
      quadrosSvc().moverPorNome(projetoId, t.id, 'Done');
    } catch (e) {
      erro = e;
    }
    expect((erro as { getResponse: () => { mensagem: string } }).getResponse().mensagem).toMatch(
      /^Coluna Done não existe\. Colunas: Na fila/,
    );
    expect(quadrosSvc().moverPorNome(projetoId, t.id, 'Pronto')).toBe('Pronto');
    await esperarEscrita();
    expect(await colunaNoBoard()).toBe(colunaNomeada(quadro, 'Ready').id);
    // A tarefa está ligada à issue do board: só não escreve porque o board não foi configurado.
    expect(
      (await http.get(`/projetos/${projetoId}/tarefas/${t.id}`).set(amb.auth).expect(200)).body
        .tarefa.issues[0],
    ).toMatchObject({ itemId: 'it-7', quadroId: quadro.id });
    expect(github.mutacoes).toEqual([]);
    await http.post(`/projetos/${projetoId}/board`).set(amb.auth).send({ link: LINK }).expect(409);

    // No GitHub a issue andou; configurar relê os itens ligados e põe a tarefa na coluna do Status.
    board.itens[0]!.valores[campo('Status').id] = {
      valor: 'In review',
      atualizadoEm: '2026-12-11T10:00:00Z',
    };
    const p = await http
      .get(`/projetos/${projetoId}/board/${quadro.id}/proposta`)
      .set(amb.auth)
      .expect(200);
    await http
      .put(`/projetos/${projetoId}/board/${quadro.id}/configuracao`)
      .set(amb.auth)
      .send(p.body)
      .expect(200);
    await esperarEscrita();
    expect(await colunaNoBoard()).toBe(colunaNomeada(quadro, 'In review').id);
    expect(github.mutacoes).toEqual([]);
  });

  it('ligar leva as tarefas importadas antes', async () => {
    issueNoBoard(7, 'In review');
    const t = await tarefaDaIssue(7);
    const { quadro } = await ligar();
    expect(quadro.colunas.map((c) => c.nome)).toEqual([
      'Triage',
      'Backlog',
      'Refinement',
      'Ready',
      'In progress',
      'In review',
      'Done',
      'Blocked',
    ]);
    expect(quadro.colunas.every((c) => c.opcaoId)).toBe(true);
    const det = TarefaDetalhe.parse(
      (await http.get(`/projetos/${projetoId}/tarefas/${t.id}`).set(amb.auth).expect(200)).body,
    );
    expect(det.tarefa.issues[0]).toMatchObject({ numero: 7, quadroId: quadro.id, itemId: 'it-7' });
    const col = det.tarefa.colunas.find((c) => c.quadroId === quadro.id)!;
    expect(nomeDe(quadro, col.colunaId)).toBe('In review');
    expect(quadro.permissoes).toEqual({ ler: true, escrever: true, falta: null });
  });

  it('token sem project: lê, diz o que falta e não escreve', async () => {
    github.escopos = 'repo, read:org, read:project';
    issueNoBoard(7, 'Ready');
    const t = await tarefaDaIssue(7);
    const { quadro } = await ligar();
    expect(quadro.permissoes).toMatchObject({ ler: true, escrever: false });
    expect(quadro.permissoes!.falta).toMatch(/project/);
    const p = await http
      .get(`/projetos/${projetoId}/board/${quadro.id}/proposta`)
      .set(amb.auth)
      .expect(200);
    await http
      .put(`/projetos/${projetoId}/board/${quadro.id}/configuracao`)
      .set(amb.auth)
      .send(p.body)
      .expect(200);
    const r = await http
      .patch(`/projetos/${projetoId}/tarefas/${t.id}/coluna`)
      .set(amb.auth)
      .send({ quadroId: quadro.id, colunaId: colunaNomeada(quadro, 'Done').id })
      .expect(409);
    expect(r.body.mensagem).toMatch(/^Só leitura: O token precisa da permissão project/);
    await http
      .patch(`/projetos/${projetoId}/tarefas/${t.id}/campos`)
      .set(amb.auth)
      .send({ prioridade: 'P0' })
      .expect(200);
    // Configurado e com a tarefa ligada: só não escreve porque o token não tem `project`.
    await esperarEscrita();
    expect(
      (await http.get(`/projetos/${projetoId}/tarefas/${t.id}`).set(amb.auth).expect(200)).body
        .tarefa.issues[0],
    ).toMatchObject({ itemId: 'it-7', quadroId: quadro.id });
    expect(github.mutacoes).toEqual([]);
    const q = (await listar()).find((x) => x.id === quadro.id)!;
    expect(q.configurado).toBe(true);
    expect(q.permissoes).toMatchObject({ escrever: false });
  });

  it('configurar grava papéis, destinos e correspondência', async () => {
    const { quadro } = await ligar();
    const p = (
      await http.get(`/projetos/${projetoId}/board/${quadro.id}/proposta`).set(amb.auth).expect(200)
    ).body;
    p.papeis = p.papeis.map((x: { colunaId: string; papel: string }) =>
      x.colunaId === colunaNomeada(quadro, 'Blocked').id ? { ...x, papel: 'falhou' } : x,
    );
    p.destinos.falhou = colunaNomeada(quadro, 'Blocked').id;
    const { body } = await http
      .put(`/projetos/${projetoId}/board/${quadro.id}/configuracao`)
      .set(amb.auth)
      .send(p)
      .expect(200);
    expect(body.configurado).toBe(true);
    expect(colunaNomeada(body, 'Blocked').papel).toBe('falhou');
    expect(body.destinos.falhou).toBe(colunaNomeada(quadro, 'Blocked').id);
  });

  it('coluna removida no GitHub', async () => {
    issueNoBoard(7, 'Blocked');
    const t = await tarefaDaIssue(7);
    const { quadro } = await ligar();
    const status = campo('Status');
    status.opcoes = status.opcoes.filter((o) => o.nome !== 'Blocked');
    const r = ResultadoLeituraBoard.parse(
      (await http.post(`/projetos/${projetoId}/board/${quadro.id}/ler`).set(amb.auth).expect(201))
        .body,
    );
    expect(r.avisos[0]).toMatch(/Blocked/);
    expect(r.quadro.colunas.map((c) => c.nome)).not.toContain('Blocked');
    const det = TarefaDetalhe.parse(
      (await http.get(`/projetos/${projetoId}/tarefas/${t.id}`).set(amb.auth).expect(200)).body,
    );
    const col = det.tarefa.colunas.find((c) => c.quadroId === quadro.id)!;
    expect(nomeDe(r.quadro, col.colunaId)).toBe('In progress');
  });

  it('ler de novo traz coluna nova com papel proposto e mantém o id na renomeada', async () => {
    const { quadro } = await ligar();
    const status = campo('Status');
    status.opcoes.find((o) => o.nome === 'Ready')!.nome = 'Pronto para fazer';
    status.opcoes.push({ id: 'st-qa', nome: 'Done QA' });
    const r = ResultadoLeituraBoard.parse(
      (await http.post(`/projetos/${projetoId}/board/${quadro.id}/ler`).set(amb.auth).expect(201))
        .body,
    );
    expect(colunaNomeada(r.quadro, 'Pronto para fazer').id).toBe(colunaNomeada(quadro, 'Ready').id);
    expect(colunaNomeada(r.quadro, 'Done QA').papel).toBe('esperando');
  });

  it('com board, statusNaIssue não marca', async () => {
    issueNoBoard(7, 'Ready');
    const t = await tarefaDaIssue(7);
    await ligar();
    await amb.app.get(IssuesService).aguardar();
    amb.app.get(TarefasService).mudarStatus(projetoId, t.id, 'trabalhando', 'usuario');
    await amb.app.get(IssuesService).aguardar();
    expect([...github.labels].filter((l) => l.startsWith('bayeux:'))).toEqual([]);
  });

  it('ligar, tirar e ligar de novo sincroniza a issue com o board', async () => {
    issueNoBoard(7, 'Ready');
    const t = await tarefaDaIssue(7);
    const { quadro } = await ligar();
    await http.delete(`/projetos/${projetoId}/board/${quadro.id}`).set(amb.auth).expect(200);
    board.itens[0]!.valores[campo('Status').id]!.valor = 'Done';
    const { quadro: novo } = await ligar();
    const det = TarefaDetalhe.parse(
      (await http.get(`/projetos/${projetoId}/tarefas/${t.id}`).set(amb.auth).expect(200)).body,
    );
    expect(det.tarefa.issues[0]).toMatchObject({ quadroId: novo.id, itemId: 'it-7' });
    const col = det.tarefa.colunas.find((c) => c.quadroId === novo.id)!;
    expect(nomeDe(novo, col.colunaId)).toBe('Done');
  });

  it('uma issue fica no primeiro board em que foi ligada', async () => {
    issueNoBoard(7, 'Ready');
    const t = await tarefaDaIssue(7);
    const outro = boardDoPainel(github);
    outro.numero = 2;
    outro.id = 'PVT_outro';
    outro.titulo = 'Backend';
    outro.itens.push({
      ...board.itens[0]!,
      itemId: 'it-b7',
      valores: { [outro.campos[0]!.id]: { valor: 'Done', atualizadoEm: '2026-12-10T10:00:00Z' } },
    });
    const primeiro = await ligar();
    const segundo = await ligar('https://github.com/orgs/GroupWave-Painel-3-0/projects/2');
    expect(segundo.avisos).toEqual([
      `1 issue(s) já estão ligadas ao board ${primeiro.quadro.nome} e ficam nele.`,
    ]);
    const det = TarefaDetalhe.parse(
      (await http.get(`/projetos/${projetoId}/tarefas/${t.id}`).set(amb.auth).expect(200)).body,
    );
    expect(det.tarefa.issues[0]).toMatchObject({ quadroId: primeiro.quadro.id, itemId: 'it-7' });
    expect(det.tarefa.colunas.some((c) => c.quadroId === segundo.quadro.id)).toBe(false);
  });

  it('duplo clique em Ligar liga o board uma vez só', async () => {
    const pedido = () =>
      http.post(`/projetos/${projetoId}/board`).set(amb.auth).send({ link: LINK });
    const [a, b] = await Promise.all([pedido(), pedido()]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect((await listar()).filter((q) => q.tipo === 'github')).toHaveLength(1);
  });

  it('ligar acha a issue da tarefa mesmo além dos primeiros 2000 itens do board', async () => {
    // Board grande (como o do Wave Painel): a issue da tarefa é o item 2101, depois do limite da leitura.
    for (let n = 1; n <= 2100; n++) issueNoBoard(n, 'Backlog');
    issueNoBoard(9999, 'In review');
    const t = await tarefaDaIssue(9999);
    const { quadro } = await ligar();
    const det = TarefaDetalhe.parse(
      (await http.get(`/projetos/${projetoId}/tarefas/${t.id}`).set(amb.auth).expect(200)).body,
    );
    expect(det.tarefa.issues[0]).toMatchObject({ numero: 9999, itemId: 'it-9999' });
    const col = det.tarefa.colunas.find((c) => c.quadroId === quadro.id)!;
    expect(nomeDe(quadro, col.colunaId)).toBe('In review');
  });

  it('repositório sem acesso não impede ligar: avisa e Ler de novo liga depois', async () => {
    const OUTRO = 'GroupWave-Painel-3-0/privado';
    issueNoBoard(7, 'In review');
    github.issues.push({ ...github.issues[0]!, repo: OUTRO, number: 8 });
    board.itens.push({ ...board.itens[0]!, itemId: 'it-o8', repo: OUTRO, numero: 8 });
    const t7 = await tarefaDaIssue(7);
    const t8 = await tarefaDaIssue(8, OUTRO);
    github.reposProibidos.add(OUTRO);
    const { quadro, avisos } = await ligar();
    expect(avisos).toEqual([
      `Não consegui ler 1 issue(s) (sem acesso: ${OUTRO}); dê acesso e use Ler de novo.`,
    ]);
    const issuesDe = async (id: string) =>
      TarefaDetalhe.parse(
        (await http.get(`/projetos/${projetoId}/tarefas/${id}`).set(amb.auth).expect(200)).body,
      ).tarefa.issues;
    expect((await issuesDe(t7.id))[0]).toMatchObject({ itemId: 'it-7', quadroId: quadro.id });
    expect(await issuesDe(t8.id)).toEqual([]);
    github.reposProibidos.clear();
    await http.post(`/projetos/${projetoId}/board/${quadro.id}/ler`).set(amb.auth).expect(201);
    expect((await issuesDe(t8.id))[0]).toMatchObject({ itemId: 'it-o8', quadroId: quadro.id });
  });

  it('GitHub fora do ar ao ler as issues: ligar avisa em vez de falhar', async () => {
    issueNoBoard(7, 'In review');
    const t = await tarefaDaIssue(7);
    github.falharItensDasIssues = 1;
    const { quadro, avisos } = await ligar();
    expect(avisos[0]).toMatch(
      /^Não consegui ler 1 issue\(s\) das tarefas \(.*502.*\); use Ler de novo\.$/,
    );
    await http.post(`/projetos/${projetoId}/board`).set(amb.auth).send({ link: LINK }).expect(409);
    const r = ResultadoLeituraBoard.parse(
      (await http.post(`/projetos/${projetoId}/board/${quadro.id}/ler`).set(amb.auth).expect(201))
        .body,
    );
    expect(r.avisos).toEqual([]);
    const det = TarefaDetalhe.parse(
      (await http.get(`/projetos/${projetoId}/tarefas/${t.id}`).set(amb.auth).expect(200)).body,
    );
    expect(det.tarefa.issues[0]).toMatchObject({ itemId: 'it-7', quadroId: quadro.id });
  });

  it('item arquivado no board não liga a tarefa', async () => {
    issueNoBoard(7, 'In review');
    board.itens[0]!.arquivado = true;
    const t = await tarefaDaIssue(7);
    await ligar();
    const det = TarefaDetalhe.parse(
      (await http.get(`/projetos/${projetoId}/tarefas/${t.id}`).set(amb.auth).expect(200)).body,
    );
    expect(det.tarefa.issues).toEqual([]);
  });

  it('issue de outra tarefa não põe esta tarefa no board', async () => {
    issueNoBoard(7, 'In review');
    // A tarefa A importou a issue sem board; a B (da v0.9) tem a mesma issue só na origem.
    github.projects = [];
    const importada = await http
      .post(`/projetos/${projetoId}/github/issues/importar`)
      .set(amb.auth)
      .send({ issues: [{ repo: REPO, numero: 7 }] })
      .expect(201);
    const a = TarefaDetalhe.parse(importada.body[0]).tarefa;
    github.projects = [board];
    const b = await tarefaDaIssue(7);
    const { quadro } = await ligar();
    const colunas = async (id: string) =>
      TarefaDetalhe.parse(
        (await http.get(`/projetos/${projetoId}/tarefas/${id}`).set(amb.auth).expect(200)).body,
      ).tarefa.colunas.filter((c) => c.quadroId === quadro.id);
    expect((await colunas(a.id)).map((c) => nomeDe(quadro, c.colunaId))).toEqual(['In review']);
    expect(await colunas(b.id)).toEqual([]);
  });

  it('dois boards no mesmo projeto', async () => {
    const outro = boardDoPainel(github);
    outro.numero = 2;
    outro.id = 'PVT_outro';
    outro.titulo = 'Backend';
    await ligar();
    await ligar('https://github.com/orgs/GroupWave-Painel-3-0/projects/2');
    const qs = await listar();
    expect(qs.map((q) => q.tipo)).toEqual(['local', 'github', 'github']);
  });

  it('tirar apaga o quadro e solta as issues', async () => {
    issueNoBoard(7, 'Ready');
    await tarefaDaIssue(7);
    const { quadro } = await ligar();
    await http.delete(`/projetos/${projetoId}/board/${quadro.id}`).set(amb.auth).expect(200);
    expect((await listar()).map((q) => q.tipo)).toEqual(['local']);
  });
});
