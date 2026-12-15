import {
  ListaQuadros,
  PreviaEnvio,
  ResultadoEnvio,
  TarefaDetalhe,
  type EnviarAoGithub,
  type QuadroBoard,
} from '@bayeux/core';
import { FakeProvider } from '@bayeux/providers';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BANCO, type Banco } from '../src/banco/banco';
import { tarefasIssues } from '../src/banco/schema';
import { QuadrosService } from '../src/quadros/quadros.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { boardDoPainel, GithubFalso, type ProjectFalso } from './github-falso';
import { FORM_TAREFA, git, montarWorkspace, type WorkspaceDeTeste } from './workspace-ajudantes';

const github = new GithubFalso();
let amb: Ambiente;
let http: ReturnType<typeof request>;
let projetoId: string;
let board: ProjectFalso;
const REPO = 'GroupWave-Painel-3-0/painel';
const LINK = 'https://github.com/orgs/GroupWave-Painel-3-0/projects/1';
const BACK = 'dono/wave-backend';
const FRONT = 'dono/wave-front';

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
  github.labels = new Set(['bug', 'api']);
  github.falharCriarIssueEm = null;
  board = boardDoPainel(github);
  amb = await criarAmbiente({ provedor: new FakeProvider() });
  http = request(amb.app.getHttpServer());
  const dir = join(amb.dirProjetos, 'painel');
  await mkdir(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'bayeux.github', REPO);
  projetoId = (await http.post('/projetos/abrir').set(amb.auth).send({ caminho: dir }).expect(200))
    .body.projeto.id;
  await http.post('/github/token').set(amb.auth).send({ token: github.token }).expect(200);
});
afterEach(async () => {
  await amb.fechar();
});

const banco = (): Banco => amb.app.get(BANCO);
const campo = (nome: string) => board.campos.find((c) => c.nome === nome)!;
const colunaNomeada = (q: QuadroBoard, nome: string) => q.colunas.find((c) => c.nome === nome)!;
const agora = '2026-12-10T10:00:00Z';

async function quadros(id: string): Promise<QuadroBoard[]> {
  await amb.app.get(QuadrosService).aguardar();
  return ListaQuadros.parse(
    (await http.get(`/projetos/${id}/quadros`).set(amb.auth).expect(200)).body,
  ).quadros;
}

/** Liga o board e confirma a proposta (sem configurar, o envio é recusado). */
async function ligar(id = projetoId, configurar = true): Promise<QuadroBoard> {
  await http.post(`/projetos/${id}/board`).set(amb.auth).send({ link: LINK }).expect(201);
  const q = (await quadros(id)).find((x) => x.tipo === 'github')!;
  if (configurar) {
    const proposta = (
      await http.get(`/projetos/${id}/board/${q.id}/proposta`).set(amb.auth).expect(200)
    ).body;
    await http
      .put(`/projetos/${id}/board/${q.id}/configuracao`)
      .set(amb.auth)
      .send(proposta)
      .expect(200);
  }
  return (await quadros(id)).find((x) => x.tipo === 'github')!;
}

async function novaTarefa(id: string, extra: Record<string, unknown> = {}) {
  const form = { ...FORM_TAREFA, locais: [] };
  const previa = (
    await http.post(`/projetos/${id}/tarefas/prompt`).set(amb.auth).send(form).expect(200)
  ).body;
  const { body } = await http
    .post(`/projetos/${id}/tarefas`)
    .set(amb.auth)
    .send({ ...form, prompt: previa.prompt, ...extra })
    .expect(201);
  return TarefaDetalhe.parse(body).tarefa;
}
const campos = {
  labels: ['bug'],
  prioridade: 'P1',
  tamanho: 'M',
  pontos: 3,
  inicio: '2026-12-16',
  entrega: '2026-12-20',
  tipoNoBoard: 'Bug',
};

const rotaEnvio = (id: string, tarefaId: string) => `/projetos/${id}/tarefas/${tarefaId}/github`;
const previaDe = async (id: string, tarefaId: string, quadroId?: string) =>
  PreviaEnvio.parse(
    (
      await http
        .get(rotaEnvio(id, tarefaId))
        .query(quadroId ? { quadroId } : {})
        .set(amb.auth)
        .expect(200)
    ).body,
  );
const enviar = (id: string, tarefaId: string, corpo: EnviarAoGithub) =>
  http.post(rotaEnvio(id, tarefaId)).set(amb.auth).send(corpo);
const mutacoes = (nome: string) => github.mutacoes.filter((m) => m.nome === nome);
const issuesDe = (repo: string) => github.issues.filter((i) => i.repo === repo);

describe('enviar ao GitHub', () => {
  it('envia tarefa de um repositório com os campos', async () => {
    const q = await ligar();
    const t = await novaTarefa(projetoId, { campos });
    const previa = await previaDe(projetoId, t.id, q.id);
    expect(previa.issues).toHaveLength(1);
    expect(previa.issues[0]).toMatchObject({
      repo: REPO,
      repoId: '',
      labels: ['bug'],
      pontos: 3,
      responsaveis: ['gabriel'],
      milestone: null,
    });
    expect(previa.quadroId).toBe(q.id);
    expect(previa.colunaId).toBe(q.destinos.esperando ?? q.colunas[0]!.id);
    expect(previa.issues[0]!.corpo).toContain('O total ignora o cupom');

    const corpo = { ...previa, colunaId: colunaNomeada(q, 'Ready').id };
    const r = ResultadoEnvio.parse((await enviar(projetoId, t.id, corpo).expect(200)).body);
    expect(r.faltam).toEqual([]);
    expect(r.criadas).toHaveLength(1);
    expect(r.criadas[0]).toMatchObject({ repo: REPO, numero: 1 });
    expect(issuesDe(REPO)).toHaveLength(1);
    expect(issuesDe(REPO)[0]).toMatchObject({ labels: ['bug'], responsaveis: ['gabriel'] });
    expect(board.itens).toHaveLength(1);

    const escritas = mutacoes('AtualizarCampo').map((m) => [
      m.variaveis.fieldId,
      m.variaveis.valor,
    ]);
    expect(escritas).toContainEqual([campo('Status').id, { singleSelectOptionId: 'st-ready' }]);
    expect(escritas).toContainEqual([campo('Priority').id, { singleSelectOptionId: 'pr-p1' }]);
    expect(escritas).toContainEqual([campo('Size').id, { singleSelectOptionId: 'sz-m' }]);
    expect(escritas).toContainEqual([campo('Target date').id, { date: '2026-12-20' }]);
    expect(escritas).toContainEqual([campo('Start date').id, { date: '2026-12-16' }]);
    expect(escritas).toContainEqual([campo('Story points').id, { number: 3 }]);
    expect(escritas).toContainEqual([campo('Item Type').id, { singleSelectOptionId: 'ty-bug' }]);

    expect(r.tarefa.tarefa.issues).toHaveLength(1);
    expect(r.tarefa.tarefa.issues[0]).toMatchObject({
      repo: REPO,
      numero: 1,
      quadroId: q.id,
      itemId: board.itens[0]!.itemId,
      pontos: 3,
      papel: 'filha',
    });
    expect(r.tarefa.tarefa.issues[0]!.issueId).toBeTruthy();
    expect(r.tarefa.tarefa.colunas.find((c) => c.quadroId === q.id)?.colunaId).toBe(
      colunaNomeada(q, 'Ready').id,
    );
    // "Só no Bayeux" some do Kanban pelo filtro da Task 12; aqui a tarefa tem a coluna do quadro github.
    expect(
      r.tarefa.tarefa.colunas.some(
        (c) => c.quadroId === q.id && c.colunaId === colunaNomeada(q, 'Ready').id,
      ),
    ).toBe(true);
  });

  it('envia tarefa de dois repositórios: uma issue por repositório', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'bayeux be '));
    try {
      const ws = await workspace(tmp);
      const q = await ligar(ws.id);
      const t = await novaTarefa(ws.id, { campos, repositorios: ws.repos.map((x) => x.id) });
      const previa = await previaDe(ws.id, t.id);
      expect(previa.issues.map((i) => i.repo)).toEqual([BACK, FRONT]);
      expect(previa.labelsDisponiveis[BACK]).toEqual(['bug', 'api']);
      const r = ResultadoEnvio.parse(
        (
          await enviar(ws.id, t.id, { ...previa, colunaId: colunaNomeada(q, 'Backlog').id }).expect(
            200,
          )
        ).body,
      );
      expect(r.faltam).toEqual([]);
      expect(issuesDe(BACK)).toHaveLength(1);
      expect(issuesDe(FRONT)).toHaveLength(1);
      expect(board.itens).toHaveLength(2);
      expect(r.tarefa.tarefa.issues.map((i) => i.repo)).toEqual([BACK, FRONT]);
      expect(r.tarefa.tarefa.issues.map((i) => i.repoId)).toEqual(ws.repos.map((x) => x.id));
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('com raiz: três issues e duas sub-issues', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'bayeux be '));
    try {
      const ws = await workspace(tmp);
      const q = await ligar(ws.id);
      const t = await novaTarefa(ws.id, { campos, repositorios: ws.repos.map((x) => x.id) });
      const previa = await previaDe(ws.id, t.id);
      const corpo = {
        ...previa,
        raiz: { repoId: ws.repos[0]!.id, titulo: 'Cupom no carrinho', corpo: 'Épico' },
      };
      const r = ResultadoEnvio.parse(
        (
          await enviar(ws.id, t.id, { ...corpo, colunaId: colunaNomeada(q, 'Ready').id }).expect(
            200,
          )
        ).body,
      );
      expect(r.faltam).toEqual([]);
      expect(r.criadas).toHaveLength(3);
      expect(mutacoes('AdicionarSubIssue')).toHaveLength(2);
      expect(github.issues.filter((i) => i.pai)).toHaveLength(2);
      expect(r.tarefa.tarefa.issues.map((i) => i.papel).sort()).toEqual(['filha', 'filha', 'raiz']);
      const raiz = r.tarefa.tarefa.issues.find((i) => i.papel === 'raiz')!;
      expect(raiz.repo).toBe(BACK);
      expect(github.issues.find((i) => i.repo === BACK && i.number === raiz.numero)?.title).toBe(
        'Cupom no carrinho',
      );
      // A raiz não repete os pontos das filhas.
      expect(raiz.pontos).toBeNull();
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('falha no meio é retomável', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'bayeux be '));
    try {
      const ws = await workspace(tmp);
      const q = await ligar(ws.id);
      const t = await novaTarefa(ws.id, { campos, repositorios: ws.repos.map((x) => x.id) });
      const corpo = { ...(await previaDe(ws.id, t.id)), colunaId: colunaNomeada(q, 'Ready').id };
      github.falharCriarIssueEm = FRONT;
      const r1 = ResultadoEnvio.parse((await enviar(ws.id, t.id, corpo).expect(200)).body);
      expect(r1.faltam).toHaveLength(1);
      expect(r1.faltam[0]).toMatchObject({ repo: FRONT, etapa: 'issue' });
      expect(r1.tarefa.tarefa.issues.map((i) => i.repo)).toEqual([BACK]);
      expect(issuesDe(BACK)).toHaveLength(1);
      expect(issuesDe(FRONT)).toHaveLength(0);

      github.falharCriarIssueEm = null;
      // Diálogo fechado e aberto de novo ("Concluir envio"): a prévia da tarefa já meio enviada responde e o envio retoma.
      const deNovo = { ...(await previaDe(ws.id, t.id)), colunaId: corpo.colunaId };
      expect(deNovo.issues.map((i) => i.repo).sort()).toEqual([BACK, FRONT].sort());
      const r2 = ResultadoEnvio.parse((await enviar(ws.id, t.id, deNovo).expect(200)).body);
      expect(r2.faltam).toEqual([]);
      expect(r2.criadas.map((c) => c.repo)).toEqual([FRONT]);
      expect(issuesDe(BACK)).toHaveLength(1);
      expect(issuesDe(FRONT)).toHaveLength(1);
      expect(board.itens).toHaveLength(2);
      expect(r2.tarefa.tarefa.issues).toHaveLength(2);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('falha nos campos deixa a issue ligada e o envio de novo só completa', async () => {
    const q = await ligar();
    const t = await novaTarefa(projetoId, { campos });
    const corpo = { ...(await previaDe(projetoId, t.id)), colunaId: colunaNomeada(q, 'Ready').id };
    board.podeEscrever = false;
    const r1 = ResultadoEnvio.parse((await enviar(projetoId, t.id, corpo).expect(200)).body);
    expect(r1.faltam.map((f) => f.etapa)).toEqual(['campos']);
    expect(r1.tarefa.tarefa.issues).toHaveLength(1);
    board.podeEscrever = true;
    const r2 = ResultadoEnvio.parse((await enviar(projetoId, t.id, corpo).expect(200)).body);
    expect(r2.faltam).toEqual([]);
    expect(issuesDe(REPO)).toHaveLength(1);
    expect(board.itens).toHaveLength(1);
    expect(mutacoes('AdicionarAoProject')).toHaveLength(1);
    expect(board.itens[0]!.valores[campo('Status').id]!.valor).toBe('Ready');
    expect(board.itens[0]!.valores[campo('Story points').id]!.valor).toBe('3');
  });

  it('enviar e importar de novo não duplica', async () => {
    const q = await ligar();
    const t = await novaTarefa(projetoId, { campos });
    const corpo = { ...(await previaDe(projetoId, t.id)), colunaId: colunaNomeada(q, 'Ready').id };
    const r = ResultadoEnvio.parse((await enviar(projetoId, t.id, corpo).expect(200)).body);
    const numero = r.criadas[0]!.numero;
    const importadas = await http
      .post(`/projetos/${projetoId}/github/issues/importar`)
      .set(amb.auth)
      .send({ issues: [{ repo: REPO, numero }] })
      .expect(201);
    expect(importadas.body).toHaveLength(1);
    expect(importadas.body[0].tarefa.id).toBe(t.id);
    const todas = (await http.get(`/projetos/${projetoId}/tarefas`).set(amb.auth).expect(200))
      .body as { id: string; issues: unknown[] }[];
    expect(todas).toHaveLength(1);
    expect(todas[0]!.issues).toHaveLength(1);
  });

  it('label inexistente é recusada antes de criar', async () => {
    const q = await ligar();
    const t = await novaTarefa(projetoId, { campos });
    const previa = await previaDe(projetoId, t.id);
    const corpo = {
      ...previa,
      colunaId: colunaNomeada(q, 'Ready').id,
      issues: [{ ...previa.issues[0]!, labels: ['bug', 'nao-existe'] }],
    };
    const r = await enviar(projetoId, t.id, corpo).expect(400);
    expect(JSON.stringify(r.body)).toContain('nao-existe');
    expect(github.issues).toHaveLength(0);
    expect(github.mutacoes).toHaveLength(0);
  });

  it('reenviar com outra coluna escreve a coluna nova no GitHub', async () => {
    const q = await ligar();
    const t = await novaTarefa(projetoId, { campos });
    const corpo = { ...(await previaDe(projetoId, t.id)), colunaId: colunaNomeada(q, 'Ready').id };
    await enviar(projetoId, t.id, corpo).expect(200);
    expect(board.itens[0]!.valores[campo('Status').id]!.valor).toBe('Ready');
    const antes = mutacoes('AtualizarCampo').length;
    const r = ResultadoEnvio.parse(
      (
        await enviar(projetoId, t.id, {
          ...corpo,
          colunaId: colunaNomeada(q, 'Backlog').id,
        }).expect(200)
      ).body,
    );
    expect(r.faltam).toEqual([]);
    const novas = mutacoes('AtualizarCampo').slice(antes);
    expect(novas.map((m) => m.variaveis.valor)).toEqual([{ singleSelectOptionId: 'st-backlog' }]);
    expect(board.itens[0]!.valores[campo('Status').id]!.valor).toBe('Backlog');
    expect(r.tarefa.tarefa.colunas.find((c) => c.quadroId === q.id)?.colunaId).toBe(
      colunaNomeada(q, 'Backlog').id,
    );
    expect(issuesDe(REPO)).toHaveLength(1);
  });

  it('issue já ligada a outro board é dita em faltam, não ignorada', async () => {
    const q = await ligar();
    const segundo = boardDoPainel(github);
    segundo.numero = 2;
    segundo.id = 'PVT_outro';
    segundo.titulo = 'Outro';
    await http
      .post(`/projetos/${projetoId}/board`)
      .set(amb.auth)
      .send({ link: 'https://github.com/orgs/GroupWave-Painel-3-0/projects/2' })
      .expect(201);
    const outro = (await quadros(projetoId)).find((x) => x.nome === 'Outro')!;
    const t = await novaTarefa(projetoId, { campos });
    const corpo = {
      ...(await previaDe(projetoId, t.id, q.id)),
      colunaId: colunaNomeada(q, 'Ready').id,
    };
    await enviar(projetoId, t.id, corpo).expect(200);
    banco()
      .update(tarefasIssues)
      .set({ quadroId: outro.id })
      .where(eq(tarefasIssues.tarefaId, t.id))
      .run();
    const r = ResultadoEnvio.parse((await enviar(projetoId, t.id, corpo).expect(200)).body);
    expect(r.faltam).toHaveLength(1);
    expect(r.faltam[0]).toMatchObject({ repo: REPO, etapa: 'project' });
    expect(r.faltam[0]!.erro).toContain('Outro');
  });

  it('issue importada sem id do GitHub é dita em faltam', async () => {
    github.issues.push({
      repo: REPO,
      number: 9,
      title: 'Solta',
      body: '',
      autor: 'ana',
      associacao: 'MEMBER',
      labels: [],
    });
    const importada = TarefaDetalhe.parse(
      (
        await http
          .post(`/projetos/${projetoId}/github/issues/importar`)
          .set(amb.auth)
          .send({ issues: [{ repo: REPO, numero: 9 }] })
          .expect(201)
      ).body[0],
    ).tarefa;
    expect(importada.issues[0]!.issueId).toBe('');
    const q = await ligar();
    const corpo = {
      ...(await previaDe(projetoId, importada.id, q.id)),
      colunaId: colunaNomeada(q, 'Ready').id,
    };
    const r = ResultadoEnvio.parse((await enviar(projetoId, importada.id, corpo).expect(200)).body);
    expect(r.faltam).toHaveLength(1);
    expect(r.faltam[0]).toMatchObject({ repo: REPO, etapa: 'project' });
    expect(r.faltam[0]!.erro).toContain('sem id do GitHub');
    expect(r.criadas).toEqual([]);
  });

  it('board sem configurar é recusado com o motivo (409)', async () => {
    const q = await ligar(projetoId, false);
    const t = await novaTarefa(projetoId, { campos });
    const previa = await previaDe(projetoId, t.id, q.id);
    const r = await enviar(projetoId, t.id, {
      ...previa,
      colunaId: colunaNomeada(q, 'Ready').id,
    }).expect(409);
    expect(JSON.stringify(r.body)).toMatch(/configur/i);
    expect(github.issues).toHaveLength(0);
  });

  it('board sem permissão de escrita é recusado com o que falta (409)', async () => {
    board.podeEscrever = false;
    const q = await ligar();
    const t = await novaTarefa(projetoId, { campos });
    const previa = await previaDe(projetoId, t.id, q.id);
    const r = await enviar(projetoId, t.id, {
      ...previa,
      colunaId: colunaNomeada(q, 'Ready').id,
    }).expect(409);
    expect(JSON.stringify(r.body)).toContain('Organization projects');
    expect(github.issues).toHaveLength(0);
  });

  it('a prévia parte do modelo do repositório e do padrão de título', async () => {
    github.modelos = [
      {
        repo: REPO,
        arquivo: 'feature.md',
        conteudo: '---\nname: Feature\nlabels: api\n---\n## Feature\n',
      },
      {
        repo: REPO,
        arquivo: 'bug.md',
        conteudo: '---\nname: Bug report\nlabels: bug\n---\n## Como reproduzir\n',
      },
    ];
    for (const n of [1, 2]) {
      github.issues.push({
        repo: REPO,
        number: n,
        title: `[Pagamentos] item ${n}`,
        body: '',
        autor: 'ana',
        associacao: 'MEMBER',
        labels: [],
        em: agora,
      });
      board.itens.push({
        itemId: `it-${n}`,
        repo: REPO,
        numero: n,
        valores: { [campo('Status').id]: { valor: 'Backlog', atualizadoEm: agora } },
        atualizadoPor: null,
      });
    }
    github.milestones = [{ repo: REPO, numero: 4, titulo: 'Sprint 4' }];
    await ligar();
    const t = await novaTarefa(projetoId, { campos: { ...campos, labels: ['bug', 'sumiu'] } });
    const previa = await previaDe(projetoId, t.id);
    const i = previa.issues[0]!;
    expect(i.corpo.startsWith('## Como reproduzir')).toBe(true);
    expect(i.corpo).toContain('O total ignora o cupom');
    expect(i.titulo).toBe('[Tema] Total errado no carrinho');
    expect(i.labels).toEqual(['bug']);
    expect(previa.milestonesDisponiveis[REPO]).toEqual([{ numero: 4, titulo: 'Sprint 4' }]);
    expect(previa.modelos).toHaveLength(2);
    expect(previa.quadros.map((x) => x.nome)).toContain('Painel 3.0');
  });
});

describe('ligação do board às issues já ligadas', () => {
  const issueFora = (repo: string, numero: number) => {
    github.issues.push({
      repo,
      number: numero,
      title: `Issue ${numero}`,
      body: 'corpo',
      autor: 'ana',
      associacao: 'MEMBER',
      labels: [],
    });
    board.itens.push({
      itemId: `it-${repo}-${numero}`,
      repo,
      numero,
      valores: {
        [campo('Status').id]: { valor: 'Ready', atualizadoEm: agora },
        [campo('Story points').id]: { valor: '5', atualizadoEm: agora },
      },
      atualizadoPor: null,
    });
  };

  it('adotar a linha sem board grava o id da issue e os pontos', async () => {
    issueFora(REPO, 1);
    const importada = TarefaDetalhe.parse(
      (
        await http
          .post(`/projetos/${projetoId}/github/issues/importar`)
          .set(amb.auth)
          .send({ issues: [{ repo: REPO, numero: 1 }] })
          .expect(201)
      ).body[0],
    ).tarefa;
    expect(importada.issues[0]).toMatchObject({ quadroId: null, issueId: '', pontos: null });
    const q = await ligar(projetoId, false);
    const t = TarefaDetalhe.parse(
      (await http.get(`/projetos/${projetoId}/tarefas/${importada.id}`).set(amb.auth).expect(200))
        .body,
    ).tarefa;
    expect(t.issues[0]).toMatchObject({ quadroId: q.id, itemId: `it-${REPO}-1`, pontos: 5 });
    expect(t.issues[0]!.issueId).toBe(`I_${REPO}#1`);
  });

  it('ligar o board adota todas as issues da tarefa, não só a origem', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'bayeux be '));
    try {
      const ws = await workspace(tmp);
      issueFora(BACK, 7);
      issueFora(FRONT, 3);
      const juntas = [
        [
          { repo: BACK, numero: 7 },
          { repo: FRONT, numero: 3 },
        ],
      ];
      const r = await http
        .post(`/projetos/${ws.id}/github/issues/importar`)
        .set(amb.auth)
        .send({
          issues: [
            { repo: BACK, numero: 7 },
            { repo: FRONT, numero: 3 },
          ],
          juntar: juntas,
        })
        .expect(201);
      const criada = TarefaDetalhe.parse(r.body[0]).tarefa;
      expect(criada.issues).toHaveLength(2);
      expect(criada.issues.every((i) => i.quadroId === null)).toBe(true);
      const q = await ligar(ws.id, false);
      const linhas = banco()
        .select()
        .from(tarefasIssues)
        .where(and(eq(tarefasIssues.tarefaId, criada.id)))
        .all();
      expect(linhas).toHaveLength(2);
      for (const l of linhas)
        expect(l).toMatchObject({
          quadroId: q.id,
          issueId: expect.stringContaining('I_') as string,
        });
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

async function workspace(tmp: string): Promise<WorkspaceDeTeste> {
  const ws = await montarWorkspace(http, amb, tmp);
  git(ws.api, 'config', 'bayeux.github', BACK);
  git(ws.web, 'config', 'bayeux.github', FRONT);
  return ws;
}
