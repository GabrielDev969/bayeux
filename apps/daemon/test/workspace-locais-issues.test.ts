import { ArvoreLocalWorkspace, ListaPreviaIssues, TarefaDetalhe, type NoResumoWorkspace } from '@bayeux/core';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GrafoService } from '../src/grafo/grafo.service';
import { IssuesService } from '../src/git/issues.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { GithubFalso } from './github-falso';
import { criarTarefa, git, montarWorkspace, type WorkspaceDeTeste } from './workspace-ajudantes';

/** "Onde" e issues no workspace (v0.12): os nós e as issues de todos os repositórios. */

const github = new GithubFalso();
let amb: Ambiente;
let http: ReturnType<typeof request>;
/** Pasta temporária com espaço no nome, como `/Volumes/Volume 1TB/...`. */
let tmp: string;
let ws: WorkspaceDeTeste;

const BACKEND = 'wave-backend-next';
const FRONT = 'wave-front';

beforeAll(async () => {
  await github.iniciar();
  process.env.BAYEUX_GITHUB_API = github.url;
});
afterAll(async () => {
  await github.parar();
  delete process.env.BAYEUX_GITHUB_API;
});
beforeEach(async () => {
  amb = await criarAmbiente();
  http = request(amb.app.getHttpServer());
  tmp = await mkdtemp(join(tmpdir(), 'bayeux wli '));
  ws = await montarWorkspace(http, amb, tmp);
  for (const r of ws.repos) await amb.app.get(GrafoService).aguardar(r.projetoId);
});
afterEach(async () => {
  await amb.fechar();
  await rm(tmp, { recursive: true, force: true });
  github.issues = [];
  github.labels.clear();
  github.comentarios = [];
  github.falharIssuesDe.clear();
});

async function arvore() {
  return ArvoreLocalWorkspace.parse((await http.get(`/projetos/${ws.id}/grafo/arvore-local`).set(amb.auth).expect(200)).body);
}

async function buscar(q: string): Promise<NoResumoWorkspace[]> {
  const { body } = await http.get(`/projetos/${ws.id}/grafo/busca`).query({ q }).set(amb.auth).expect(200);
  return body;
}

describe('"Onde" do workspace', () => {
  it('árvore do workspace agrupa os nós por repositório', async () => {
    const { repositorios } = await arvore();
    expect(repositorios.map((r) => [r.repoId, r.papel, r.disponivel])).toEqual([
      [BACKEND, 'backend', true],
      [FRONT, 'frontend', true],
    ]);
    expect(repositorios.map((r) => r.projetoId)).toEqual(ws.repos.map((r) => r.projetoId));
    // O backend de exemplo não tem telas; o frontend tem, com os componentes e as rotas de API alcançadas.
    expect(repositorios[0]!.arvore).toEqual([]);
    const telas = repositorios[1]!.arvore;
    expect(telas.length).toBeGreaterThan(0);
    expect(telas[0]!.tela.id).toBeTruthy();

    // Projeto de um repositório: o mesmo formato de antes (lista de ramos).
    const { body } = await http.get(`/projetos/${ws.repos[1]!.projetoId}/grafo/arvore-local`).set(amb.auth).expect(200);
    expect(body).toEqual(telas);
    // O grafo do workspace continua sendo o de cada repositório.
    await http.post(`/projetos/${ws.id}/grafo/indexar`).set(amb.auth).send({}).expect(400);
  });

  it('busca acha nós do backend e do frontend com o repositório de cada um', async () => {
    const grafo = amb.app.get(GrafoService);
    const doBack = grafo.obterGrafo(ws.repos[0]!.projetoId).nos.find((n) => n.tipo === 'rota-api')!;
    const doFront = grafo.obterGrafo(ws.repos[1]!.projetoId).nos.find((n) => n.tipo === 'tela')!;
    const back = (await buscar(doBack.nome)).find((n) => n.id === doBack.id);
    const front = (await buscar(doFront.nome)).find((n) => n.id === doFront.id);
    expect(back).toMatchObject({ projetoId: ws.repos[0]!.projetoId, repoId: BACKEND });
    expect(front).toMatchObject({ projetoId: ws.repos[1]!.projetoId, repoId: FRONT });
    expect((await buscar(doFront.nome)).every((n) => n.repoId && n.projetoId)).toBe(true);
  });

  it('travas por área usam o nó do repositório certo', async () => {
    const grafo = amb.app.get(GrafoService);
    const noDe = (i: number) => {
      const n = grafo.obterGrafo(ws.repos[i]!.projetoId).nos.find((x) => x.tipo === 'tela' || x.tipo === 'modulo')!;
      return { noId: n.id, tipo: n.tipo, nome: n.nome, projetoId: ws.repos[i]!.projetoId };
    };
    const noFront = noDe(1);
    const t = await criarTarefa(http, amb, ws.id, { locais: [noFront] });
    const { body } = await http.get(`/projetos/${ws.id}/quadro`).set(amb.auth).expect(200);
    const linha = body.tarefas.find((l: { tarefaId: string }) => l.tarefaId === t.id);
    // Nenhum lugar sem arquivo (`no:`): o nó foi achado no grafo do frontend, e a área leva o repositório.
    expect(linha.areas.length).toBeGreaterThan(0);
    expect(linha.areas.every((a: string) => a.startsWith(`${FRONT}:`) && !a.startsWith('no:'))).toBe(true);
  });
});

describe('issues do workspace', () => {
  const REPOS: Record<string, string> = { [BACKEND]: 'dono/wave-backend', [FRONT]: 'dono/wave-front' };

  async function conectar(comRemotos: string[]) {
    for (const id of comRemotos) git(id === BACKEND ? ws.api : ws.web, 'config', 'bayeux.github', REPOS[id]!);
    await http.post('/github/token').set(amb.auth).send({ token: github.token }).expect(200);
  }

  const issue = (repo: string, number: number, title: string, labels: string[] = ['bug']) => ({
    repo,
    number,
    title,
    body: 'Corpo da issue.',
    autor: 'ana',
    associacao: 'MEMBER',
    labels,
  });

  it('issue do backend vira tarefa do workspace no backend', async () => {
    await conectar([BACKEND, FRONT]);
    github.issues = [issue('dono/wave-backend', 7, 'Erro no pedido do backend'), issue('dono/wave-front', 3, 'Tela quebrada', ['enhancement'])];
    const previa = ListaPreviaIssues.parse((await http.get(`/projetos/${ws.id}/github/issues/previa`).set(amb.auth).expect(200)).body);
    expect(previa.issues.map((i) => [i.repo, i.numero, i.repoId]).sort()).toEqual([
      ['dono/wave-backend', 7, BACKEND],
      ['dono/wave-front', 3, FRONT],
    ]);

    const { body } = await http
      .post(`/projetos/${ws.id}/github/issues/importar`)
      .set(amb.auth)
      .send({ issues: [{ repo: 'dono/wave-backend', numero: 7 }] })
      .expect(201);
    const { tarefa } = TarefaDetalhe.parse(body[0]);
    expect(tarefa.projetoId).toBe(ws.id);
    expect(tarefa.repositorios).toEqual([BACKEND]);
    expect(tarefa.origem).toMatchObject({ repo: 'dono/wave-backend', numero: 7 });

    // Já importada: fica de fora da segunda importação e marcada na prévia.
    await http.post(`/projetos/${ws.id}/github/issues/importar`).set(amb.auth).send({ issues: [{ repo: 'dono/wave-backend', numero: 7 }] }).expect(201);
    const lista = await http.get(`/projetos/${ws.id}/tarefas`).set(amb.auth).expect(200);
    expect(lista.body).toHaveLength(1);
    const depois = ListaPreviaIssues.parse((await http.get(`/projetos/${ws.id}/github/issues/previa`).set(amb.auth).expect(200)).body);
    expect(depois.issues.find((i) => i.numero === 7)!.jaImportada).toBe(true);
    await amb.app.get(IssuesService).aguardar();

    // Repositório fora do workspace: 400.
    await http.post(`/projetos/${ws.id}/github/issues/importar`).set(amb.auth).send({ issues: [{ repo: 'dono/outro', numero: 1 }] }).expect(400);
  });

  it('board grande: os filtros vão para o GitHub e todas as páginas são lidas', async () => {
    await conectar([BACKEND, FRONT]);
    github.tamanhoPaginaProject = 2;
    try {
      // Muitas issues de outras pessoas antes das do usuário (o board real tem milhares de itens).
      github.issues = [
        ...Array.from({ length: 7 }, (_, n) => ({ ...issue('dono/wave-backend', 100 + n, `Outra ${n}`), responsaveis: ['ana'] })),
        { ...issue('dono/wave-backend', 7, 'Minha no Ready'), responsaveis: ['GabrielDev969'], statusNoBoard: 'Ready' },
        { ...issue('dono/wave-front', 3, 'Minha em andamento'), responsaveis: ['GabrielDev969'], statusNoBoard: 'In progress' },
        { ...issue('dono/wave-front', 4, 'Também no Ready'), responsaveis: ['GabrielDev969'], statusNoBoard: 'Ready' },
      ];
      const url = 'https://github.com/orgs/dono/projects/1';
      const minhas = ListaPreviaIssues.parse(
        (await http.get(`/projetos/${ws.id}/github/issues/previa`).query({ project: url, responsavel: 'GabrielDev969' }).set(amb.auth).expect(200)).body,
      );
      expect(minhas.issues.map((i) => i.numero).sort()).toEqual([3, 4, 7]);
      expect(github.consultasProject.at(-1)!.q).toBe('is:issue is:open assignee:GabrielDev969');

      const ready = ListaPreviaIssues.parse(
        (
          await http
            .get(`/projetos/${ws.id}/github/issues/previa`)
            .query({ project: url, responsavel: 'GabrielDev969', status: 'Ready' })
            .set(amb.auth)
            .expect(200)
        ).body,
      );
      expect(ready.issues.map((i) => i.numero).sort()).toEqual([4, 7]);

      // Sem filtro, lê as 10 issues em 5 páginas de 2.
      github.consultasProject = [];
      const todas = ListaPreviaIssues.parse((await http.get(`/projetos/${ws.id}/github/issues/previa`).query({ project: url }).set(amb.auth).expect(200)).body);
      expect(todas.issues).toHaveLength(10);
      // Cinco páginas de itens (e a leitura dos campos do Project, que não tem `q`).
      expect(github.consultasProject.filter((c) => 'q' in c)).toHaveLength(5);

      // Status sem o Project não faz sentido.
      await http.get(`/projetos/${ws.id}/github/issues/previa`).query({ status: 'Ready' }).set(amb.auth).expect(400);
    } finally {
      github.tamanhoPaginaProject = 100;
      github.consultasProject = [];
    }
  });

  it('por padrão o workspace não escreve nas issues do time; dá para ligar o label', async () => {
    await conectar([BACKEND]);
    github.issues = [issue('dono/wave-backend', 7, 'Erro no pedido'), issue('dono/wave-backend', 8, 'Outro erro')];
    const git0 = (await http.get(`/projetos/${ws.id}/git`).set(amb.auth).expect(200)).body;
    expect(git0.statusNaIssue).toBe('nenhum');

    await http.post(`/projetos/${ws.id}/github/issues/importar`).set(amb.auth).send({ issues: [{ repo: 'dono/wave-backend', numero: 7 }] }).expect(201);
    await amb.app.get(IssuesService).aguardar();
    expect(github.issues.find((i) => i.number === 7)!.labels).toEqual(['bug']);
    expect(github.comentarios).toHaveLength(0);
    expect(github.labels.size).toBe(0);

    await http.patch(`/projetos/${ws.id}/git`).set(amb.auth).send({ statusNaIssue: 'label' }).expect(200);
    await http.post(`/projetos/${ws.id}/github/issues/importar`).set(amb.auth).send({ issues: [{ repo: 'dono/wave-backend', numero: 8 }] }).expect(201);
    await amb.app.get(IssuesService).aguardar();
    expect(github.issues.find((i) => i.number === 8)!.labels.some((l) => l.startsWith('bayeux:'))).toBe(true);
  });

  it('repositório sem GitHub fica de fora da prévia, com aviso', async () => {
    await conectar([BACKEND]);
    github.issues = [issue('dono/wave-backend', 7, 'Erro no pedido')];
    const previa = ListaPreviaIssues.parse((await http.get(`/projetos/${ws.id}/github/issues/previa`).set(amb.auth).expect(200)).body);
    expect(previa.issues.map((i) => i.numero)).toEqual([7]);
    expect(previa.aviso).toContain(FRONT);
  });
  it('um repositório com erro no GitHub não esvazia a prévia: os outros aparecem, com aviso', async () => {
    await conectar([BACKEND, FRONT]);
    github.issues = [issue('dono/wave-backend', 7, 'Erro no pedido'), issue('dono/wave-front', 3, 'Tela quebrada')];
    github.falharIssuesDe.add('dono/wave-backend');
    const previa = ListaPreviaIssues.parse((await http.get(`/projetos/${ws.id}/github/issues/previa`).set(amb.auth).expect(200)).body);
    expect(previa.issues.map((i) => [i.repoId, i.numero])).toEqual([[FRONT, 3]]);
    expect(previa.aviso).toContain(`${BACKEND}:`);
    // Todos com erro: aí sim falha, com o motivo de cada um.
    github.falharIssuesDe.add('dono/wave-front');
    const { body } = await http.get(`/projetos/${ws.id}/github/issues/previa`).set(amb.auth).expect(400);
    expect(body.mensagem).toContain(BACKEND);
    expect(body.mensagem).toContain(FRONT);
  });

  it('pasta do repositório fora do disco aparece com o motivo real, não "sem remoto"', async () => {
    await conectar([BACKEND, FRONT]);
    github.issues = [issue('dono/wave-backend', 7, 'Erro no pedido')];
    await rename(ws.web, `${ws.web}-desligado`);
    const previa = ListaPreviaIssues.parse((await http.get(`/projetos/${ws.id}/github/issues/previa`).set(amb.auth).expect(200)).body);
    expect(previa.issues.map((i) => i.numero)).toEqual([7]);
    expect(previa.aviso).toContain(`Pasta não encontrada no disco, ficaram de fora: ${FRONT}`);
    expect(previa.aviso ?? '').not.toContain('Sem remoto');
    await rename(`${ws.web}-desligado`, ws.web);
  });

  it('as issues dos repositórios vêm intercaladas pela data: o primeiro não toma a prévia toda', async () => {
    await conectar([BACKEND, FRONT]);
    const dia = (n: number) => `2026-12-${String(n).padStart(2, '0')}T10:00:00Z`;
    github.issues = [
      ...Array.from({ length: 100 }, (_, i) => ({ ...issue('dono/wave-backend', i + 1, `Back ${i + 1}`), em: dia(1) })),
      { ...issue('dono/wave-front', 500, 'Front nova'), em: dia(10) },
    ];
    const previa = ListaPreviaIssues.parse((await http.get(`/projetos/${ws.id}/github/issues/previa`).set(amb.auth).expect(200)).body);
    expect(previa.issues).toHaveLength(100);
    expect(previa.issues[0]).toMatchObject({ repoId: FRONT, numero: 500 });
  });
});
