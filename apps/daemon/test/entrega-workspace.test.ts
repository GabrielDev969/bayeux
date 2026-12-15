import { GitDaTarefa, PreviaDaTarefa, TarefaDetalhe, type Evento, type Pergunta } from '@bayeux/core';
import { FakeProvider, type PassoRoteiro, type Roteiros } from '@bayeux/providers';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BANCO, type Banco } from '../src/banco/banco';
import { tarefasIssues } from '../src/banco/schema';
import { EventosService } from '../src/eventos/eventos.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { GithubFalso } from './github-falso';
import { criarTarefa, git, montarWorkspace } from './workspace-ajudantes';

/**
 * Entrega de uma tarefa de workspace (v0.12): aprovar abre um PR em cada repositório que mudou, os PRs citam
 * uns aos outros, o CI é lido por repositório e os worktrees saem quando todos os PRs fecham.
 */

const github = new GithubFalso();
const ambientes: Ambiente[] = [];

beforeAll(async () => {
  await github.iniciar();
  process.env.BAYEUX_GITHUB_API = github.url;
  process.env.BAYEUX_TELEGRAM_API = github.url;
  process.env.BAYEUX_CI_INTERVALO_MS = '0';
});
afterAll(async () => {
  await github.parar();
  for (const k of ['BAYEUX_GITHUB_API', 'BAYEUX_TELEGRAM_API', 'BAYEUX_CI_INTERVALO_MS']) delete process.env[k];
});
afterEach(async () => {
  while (ambientes.length) await ambientes.pop()!.fechar();
  github.prs = [];
  github.checks.clear();
  github.pedidos = [];
  github.falharPatchDePr = 0;
});

const BACKEND = 'wave-backend-next';
const FRONT = 'wave-front';
const REPOS: Record<string, string> = { [BACKEND]: 'dono/wave-backend', [FRONT]: 'dono/wave-front' };

/** O agente (cwd = worktree do backend) muda os repositórios pedidos e entrega. */
function roteiro(repos: string[], extra: PassoRoteiro[] = []): Roteiros {
  return {
    inicial: [
      { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'trabalhando' } },
      ...repos.map(
        (r): PassoRoteiro => ({
          tipo: 'escrever',
          naRaiz: true,
          arquivo: r === BACKEND ? 'src/bayeux-teste.txt' : `../${r}/src/bayeux-teste.txt`,
          texto: `Escrito no ${r}.\n`,
        }),
      ),
      ...extra,
      { tipo: 'escrever', arquivo: 'execucao.md', texto: '# Execução\n\nMudei o que a tarefa pedia.\n' },
      { tipo: 'bayeux', nome: 'entregar_para_revisao', args: { resumo: 'A tarefa atravessa os repositórios.' } },
    ],
    seguinte: [],
  };
}

async function esperar<T>(achar: () => T | undefined | false | Promise<T | undefined | false>, ms = 8000): Promise<T> {
  const inicio = Date.now();
  for (;;) {
    const r = await achar();
    if (r) return r;
    if (Date.now() - inicio > ms) throw new Error('tempo esgotado');
    await new Promise((ok) => setTimeout(ok, 20));
  }
}

/** Workspace com os dois repositórios ligados a remotos bare (o `origin` do GitHub) e o GitHub conectado. */
async function montar(r: Roteiros) {
  const fake = new FakeProvider(r);
  const amb = await criarAmbiente({ provedor: fake });
  ambientes.push(amb);
  const http = request(amb.app.getHttpServer());
  const eventos: Evento[] = [];
  amb.app.get(EventosService).ouvir((e) => eventos.push(e));
  const ws = await montarWorkspace(http, amb, amb.dirProjetos);

  const bares: Record<string, string> = {};
  await mkdir(join(amb.dirProjetos, 'Remotos GitHub'), { recursive: true });
  for (const [id, pasta] of [
    [BACKEND, ws.api],
    [FRONT, ws.web],
  ] as const) {
    const bare = join(amb.dirProjetos, 'Remotos GitHub', `${id}.git`);
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
    git(pasta, 'remote', 'add', 'origin', bare);
    git(pasta, 'push', '-q', 'origin', 'main');
    git(pasta, 'remote', 'set-head', 'origin', 'main');
    git(pasta, 'config', 'bayeux.github', REPOS[id]!);
    bares[REPOS[id]!] = bare;
  }
  github.shaDaBranch = (branch, repo) => git(bares[repo ?? '']!, 'rev-parse', `refs/heads/${branch}`).trim();
  await http.post('/github/token').set(amb.auth).send({ token: github.token }).expect(200);

  const tarefa = await criarTarefa(http, amb, ws.id);
  expect(tarefa.repositorios).toEqual([BACKEND, FRONT]);
  const rota = `/projetos/${ws.id}/tarefas/${tarefa.id}`;
  return { amb, http, fake, eventos, ws, tarefa, rota, bares };
}

type Montado = Awaited<ReturnType<typeof montar>>;

async function entregar(c: Montado): Promise<Pergunta> {
  await c.http.post(`${c.rota}/sessao`).set(c.amb.auth).send({}).expect(201);
  return esperar(() => {
    for (const e of c.eventos) if (e.tipo === 'sessao.pergunta' && e.pergunta.conteudo.tipo === 'entrega') return e.pergunta;
    return undefined;
  });
}

async function aprovar(c: Montado, entrega: Pergunta): Promise<void> {
  await c.http
    .post(`${c.rota}/sessao/perguntas/${entrega.id}`)
    .set(c.amb.auth)
    .send({ tipo: 'permissao', decisao: 'permitir', motivo: '' })
    .expect(200);
}

async function gitDaTarefa(c: Montado) {
  return GitDaTarefa.parse((await c.http.get(`${c.rota}/git`).set(c.amb.auth).expect(200)).body);
}

async function verificarCi(c: Montado) {
  return GitDaTarefa.parse((await c.http.post(`${c.rota}/git/ci`).set(c.amb.auth).expect(200)).body);
}

async function status(c: Montado) {
  return TarefaDetalhe.parse((await c.http.get(c.rota).set(c.amb.auth).expect(200)).body);
}

const branchDaTarefa = 'bayeux/T-001-total-errado-no-carrinho';

/** Arquivos que a branch da tarefa leva em relação à `main`, lidos no remoto bare. */
function arquivosDoPr(bare: string): string[] {
  return git(bare, 'diff', '--name-only', `main..${branchDaTarefa}`).trim().split('\n').filter(Boolean);
}

/** Pedidos ao GitHub que mandam algo (PR, descrição, comentário). */
function envios(): string[] {
  return github.pedidos.filter((p) => /^(POST|PATCH|PUT|DELETE) \/repos\//.test(p));
}

describe('entrega da tarefa de workspace', () => {
  it('aprovar abre um PR em cada repositório com mudança e um cita o outro', async () => {
    const c = await montar(roteiro([BACKEND, FRONT]));
    const entrega = await entregar(c);
    // A entrega lista as mudanças dos dois repositórios, com o nome de cada um.
    expect(entrega.conteudo).toMatchObject({
      tipo: 'entrega',
      semGit: false,
      arquivos: [
        { caminho: `${BACKEND}/src/bayeux-teste.txt`, situacao: 'novo' },
        { caminho: `${FRONT}/src/bayeux-teste.txt`, situacao: 'novo' },
      ],
    });
    const diff = (
      await c.http
        .get(`${c.rota}/sessao/entregas/${entrega.id}/diff`)
        .query({ arquivo: `${FRONT}/src/bayeux-teste.txt` })
        .set(c.amb.auth)
        .expect(200)
    ).body as { caminho: string; diff: string };
    expect(diff.caminho).toBe(`${FRONT}/src/bayeux-teste.txt`);
    expect(diff.diff).toContain(`+Escrito no ${FRONT}.`);

    // O agente sabe que está em worktrees e que não faz commit nem push.
    const prompt = c.fake.opcoesRecebidas.at(-1)!.promptSistema!;
    expect(prompt).toContain('## Git');
    expect(prompt).toContain(`\`${BACKEND}\`: \`../${BACKEND}\``);
    expect(prompt).toContain(`\`${FRONT}\`: \`../${FRONT}\``);
    expect(prompt).toContain('Não faça commit, push');

    const { previa, repositorios: previas } = PreviaDaTarefa.parse(
      (await c.http.get(`${c.rota}/git/previa`).set(c.amb.auth).expect(200)).body,
    );
    expect(previa).toBeNull();
    expect(previas.map((p) => [p.repoId, p.repo, p.semMudancas, p.branch])).toEqual([
      [BACKEND, REPOS[BACKEND]!, false, branchDaTarefa],
      [FRONT, REPOS[FRONT]!, false, branchDaTarefa],
    ]);
    expect(previas.flatMap((p) => p.avisos)).toEqual([]);

    await aprovar(c, entrega);
    expect(github.prs).toHaveLength(2);
    const [back, front] = [REPOS[BACKEND]!, REPOS[FRONT]!].map((repo) => github.prs.find((p) => p.repo === repo)!);
    expect(back).toMatchObject({ head: branchDaTarefa, base: 'main', title: 'T-001: Total errado no carrinho' });
    expect(front).toMatchObject({ head: branchDaTarefa, base: 'main' });
    expect(back!.body).toContain('Parte de:');
    expect(back!.body).toContain(`${REPOS[FRONT]!}#${front!.number}`);
    expect(back!.body).not.toContain(`${REPOS[BACKEND]!}#${back!.number}`);
    expect(front!.body).toContain('Parte de:');
    expect(front!.body).toContain(`${REPOS[BACKEND]!}#${back!.number}`);
    expect(github.pedidos).toContain(`PATCH /repos/dono/wave-backend/pulls/${back!.number}`);

    const { git: unico, repositorios } = await gitDaTarefa(c);
    expect(unico).toBeNull();
    expect(repositorios.map((r) => [r.repoId, r.pr?.numero, r.pr?.estado, r.ci?.estado, r.semMudancas])).toEqual([
      [BACKEND, back!.number, 'aberto', 'pendente', false],
      [FRONT, front!.number, 'aberto', 'pendente', false],
    ]);
    for (const r of repositorios) expect(r.sha).toBe(github.shaDaBranch(branchDaTarefa, r.repo!));
    expect((await status(c)).tarefa.status).toBe('pronto');
    // Um evento `tarefa.git` por repositório.
    expect(new Set(c.eventos.flatMap((e) => (e.tipo === 'tarefa.git' ? [e.git.repoId] : [])))).toEqual(new Set([BACKEND, FRONT]));

    // Aprovar de novo (ou "Tentar de novo") não abre PR repetido.
    await c.http.post(`${c.rota}/git/publicar`).set(c.amb.auth).expect(200);
    expect(github.prs).toHaveLength(2);
  });

  it('repositório sem mudança não ganha commit nem PR', async () => {
    const c = await montar(roteiro([BACKEND]));
    const entrega = await entregar(c);
    const { repositorios: previas } = PreviaDaTarefa.parse(
      (await c.http.get(`${c.rota}/git/previa`).set(c.amb.auth).expect(200)).body,
    );
    expect(previas.map((p) => [p.repoId, p.semMudancas])).toEqual([
      [BACKEND, false],
      [FRONT, true],
    ]);
    await aprovar(c, entrega);

    expect(github.prs.map((p) => p.repo)).toEqual([REPOS[BACKEND]!]);
    // Sozinho, o PR não cita ninguém.
    expect(github.prs[0]!.body).not.toContain('Parte de:');
    expect(git(c.bares[REPOS[FRONT]!]!, 'branch', '--list', '--format=%(refname:short)').trim()).toBe('main');
    const worktreeFront = join(c.ws.raiz, c.tarefa.pasta, FRONT);
    expect(git(worktreeFront, 'rev-list', '--count', `main..${branchDaTarefa}`).trim()).toBe('0');
    const { repositorios } = await gitDaTarefa(c);
    expect(repositorios.map((r) => [r.repoId, r.pr?.numero ?? null, r.semMudancas])).toEqual([
      [BACKEND, github.prs[0]!.number, false],
      [FRONT, null, true],
    ]);
    expect((await status(c)).tarefa.status).toBe('pronto');

    // O PR do backend mergeado: os dois worktrees saem (o do frontend ficou sem mudanças).
    github.prs[0]!.state = 'closed';
    github.prs[0]!.merged = true;
    const depois = await verificarCi(c);
    expect(depois.repositorios.map((r) => [r.repoId, r.worktree])).toEqual([
      [BACKEND, null],
      [FRONT, null],
    ]);
    expect(existsSync(worktreeFront)).toBe(false);
  });

  it('os PRs levam só o código: nada de tarefas/ nem .bayeux nos arquivos do commit', async () => {
    const c = await montar(
      roteiro(
        [BACKEND, FRONT],
        [
          { tipo: 'escrever', naRaiz: true, arquivo: '.bayeux/rascunho.md', texto: 'Nota do agente.\n' },
          { tipo: 'escrever', naRaiz: true, arquivo: `../${FRONT}/.bayeux-workspace/nota.md`, texto: 'Nota.\n' },
        ],
      ),
    );
    const entrega = await entregar(c);
    // A prévia de cada repositório avisa que essas mudanças ficam fora do PR.
    const { repositorios: previas } = PreviaDaTarefa.parse(
      (await c.http.get(`${c.rota}/git/previa`).set(c.amb.auth).expect(200)).body,
    );
    expect(previas.map((p) => [p.repoId, p.avisos])).toEqual([
      [BACKEND, ['Mudanças em .bayeux/ não vão para o PR: o Bayeux nunca põe os arquivos dele nos repositórios do time.']],
      [FRONT, ['Mudanças em .bayeux-workspace/ não vão para o PR: o Bayeux nunca põe os arquivos dele nos repositórios do time.']],
    ]);
    await aprovar(c, entrega);
    for (const id of [BACKEND, FRONT]) {
      const bare = c.bares[REPOS[id]!]!;
      expect(arquivosDoPr(bare)).toEqual(['src/bayeux-teste.txt']);
      const commits = git(bare, 'rev-list', `main..${branchDaTarefa}`).trim().split('\n');
      expect(commits).toHaveLength(1);
      const doCommit = git(bare, 'show', '--name-only', '--format=', commits[0]!).trim().split('\n');
      expect(doCommit).toEqual(['src/bayeux-teste.txt']);
      expect(doCommit.some((a) => /^(tarefas|\.bayeux)/.test(a))).toBe(false);
    }
    // A pasta da tarefa (pedido, entrega) continua na raiz do workspace, fora dos repositórios.
    expect(existsSync(join(c.ws.raiz, c.tarefa.pasta, 'entrega.md'))).toBe(true);
    for (const repo of [c.ws.api, c.ws.web]) expect(git(repo, 'status', '--porcelain')).toBe('');
  });

  it('CI falhou em um repositório: a tarefa fica falhou e mostra qual', async () => {
    const c = await montar(roteiro([BACKEND, FRONT]));
    await aprovar(c, await entregar(c));
    const { repositorios } = await gitDaTarefa(c);
    const sha = (id: string) => repositorios.find((r) => r.repoId === id)!.sha!;
    github.checks.set(sha(BACKEND), [{ id: 1, name: 'test', status: 'completed', conclusion: 'success' }]);
    github.checks.set(sha(FRONT), [{ id: 2, name: 'build', status: 'completed', conclusion: 'failure' }]);

    const depois = await verificarCi(c);
    expect(depois.repositorios.map((r) => [r.repoId, r.ci?.estado])).toEqual([
      [BACKEND, 'passou'],
      [FRONT, 'falhou'],
    ]);
    const detalhe = await status(c);
    expect(detalhe.tarefa.status).toBe('falhou');
    expect(detalhe.historico.at(-1)).toMatchObject({ para: 'falhou', origem: 'sistema' });
    expect(detalhe.historico.at(-1)!.motivo).toContain(FRONT);
    expect(detalhe.historico.at(-1)!.motivo).toContain('build');
    expect(detalhe.historico.at(-1)!.motivo).not.toContain(BACKEND);
  });

  it('worktrees saem só quando todos os PRs fecham; a pasta da tarefa fica', async () => {
    const c = await montar(roteiro([BACKEND, FRONT]));
    await aprovar(c, await entregar(c));
    const pastaTarefa = join(c.ws.raiz, c.tarefa.pasta);
    const [back, front] = [REPOS[BACKEND]!, REPOS[FRONT]!].map((repo) => github.prs.find((p) => p.repo === repo)!);

    back!.state = 'closed';
    back!.merged = true;
    let git1 = await verificarCi(c);
    expect(git1.repositorios.map((r) => [r.repoId, r.pr?.estado])).toEqual([
      [BACKEND, 'mergeado'],
      [FRONT, 'aberto'],
    ]);
    // Um PR ainda aberto: nenhum worktree sai.
    for (const id of [BACKEND, FRONT]) expect(existsSync(join(pastaTarefa, id))).toBe(true);
    expect(git1.repositorios.every((r) => r.worktree)).toBe(true);

    front!.state = 'closed';
    git1 = await verificarCi(c);
    expect(git1.repositorios.map((r) => [r.repoId, r.pr?.estado, r.worktree])).toEqual([
      [BACKEND, 'mergeado', null],
      [FRONT, 'fechado', null],
    ]);
    for (const id of [BACKEND, FRONT]) expect(existsSync(join(pastaTarefa, id))).toBe(false);
    // A pasta da tarefa fica, com o pedido e a entrega; as branches também.
    expect(existsSync(join(pastaTarefa, 'pedido.md'))).toBe(true);
    expect(existsSync(join(pastaTarefa, 'entrega.md'))).toBe(true);
    for (const repo of [c.ws.api, c.ws.web]) {
      expect(git(repo, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
      expect(git(repo, 'branch', '--list', '--format=%(refname:short)', branchDaTarefa).trim()).toBe(branchDaTarefa);
    }
  });

  it('worktree com mudança não commitada fica quando os PRs fecham', async () => {
    const c = await montar(roteiro([BACKEND, FRONT]));
    await aprovar(c, await entregar(c));
    const pastaTarefa = join(c.ws.raiz, c.tarefa.pasta);
    await writeFile(join(pastaTarefa, FRONT, 'rascunho.ts'), 'export const rascunho = 1;\n');
    for (const p of github.prs) p.state = 'closed';
    const depois = await verificarCi(c);
    expect(depois.repositorios.map((r) => [r.repoId, r.worktree])).toEqual([
      [BACKEND, null],
      [FRONT, join(pastaTarefa, FRONT)],
    ]);
    expect(existsSync(join(pastaTarefa, FRONT, 'rascunho.ts'))).toBe(true);
  });

  it('falha no "Parte de:" fica na linha do repositório; tentar de novo limpa o erro sem PR repetido', async () => {
    const c = await montar(roteiro([BACKEND, FRONT]));
    github.falharPatchDePr = 1;
    await aprovar(c, await entregar(c));
    expect(github.prs).toHaveLength(2);
    let { repositorios } = await gitDaTarefa(c);
    expect(repositorios.map((r) => [r.repoId, !!r.erroPublicacao])).toEqual([
      [BACKEND, true],
      [FRONT, false],
    ]);
    expect((await status(c)).tarefa.status).toBe('para-revisar');

    await c.http.post(`${c.rota}/git/publicar`).set(c.amb.auth).expect(200);
    ({ repositorios } = await gitDaTarefa(c));
    expect(repositorios.map((r) => r.erroPublicacao)).toEqual([null, null]);
    expect(github.prs).toHaveLength(2);
    for (const p of github.prs) expect(p.body).toContain('Parte de:');
    expect((await status(c)).tarefa.status).toBe('pronto');
  });

  it('worktree sumiu com commits que não foram enviados: a aprovação falha e diz qual repositório', async () => {
    const c = await montar(roteiro([BACKEND, FRONT]));
    const entrega = await entregar(c);
    const worktreeFront = join(c.ws.raiz, c.tarefa.pasta, FRONT);
    git(worktreeFront, 'add', '-A');
    git(worktreeFront, 'commit', '-qm', 'feito à mão');
    git(c.ws.web, 'worktree', 'remove', '--force', worktreeFront);
    await aprovar(c, entrega);
    expect(envios()).toEqual([]);
    const { repositorios } = await gitDaTarefa(c);
    expect(repositorios.find((r) => r.repoId === FRONT)!.erroPublicacao).toContain(`O worktree de ${FRONT} não existe mais`);
    expect((await status(c)).tarefa.status).toBe('para-revisar');
  });

  it('worktree sumiu sem nada novo na branch: o repositório fica sem mudanças', async () => {
    const c = await montar(roteiro([BACKEND]));
    const entrega = await entregar(c);
    git(c.ws.web, 'worktree', 'remove', '--force', join(c.ws.raiz, c.tarefa.pasta, FRONT));
    await aprovar(c, entrega);
    expect(github.prs.map((p) => p.repo)).toEqual([REPOS[BACKEND]!]);
    const { repositorios } = await gitDaTarefa(c);
    expect(repositorios.map((r) => [r.repoId, r.semMudancas, r.erroPublicacao])).toEqual([
      [BACKEND, false, null],
      [FRONT, true, null],
    ]);
  });

  it('PR fechado sem merge: sai do "Parte de:" e não é editado; com commits novos, abre outro PR', async () => {
    const c = await montar(roteiro([BACKEND, FRONT]));
    await aprovar(c, await entregar(c));
    const [back, frontAntigo] = [REPOS[BACKEND]!, REPOS[FRONT]!].map((repo) => github.prs.find((p) => p.repo === repo)!);
    frontAntigo!.state = 'closed';
    const corpoFechado = frontAntigo!.body;

    // Sem nada novo: o PR fechado sai do "Parte de:" do backend e não recebe PATCH.
    github.pedidos = [];
    await c.http.post(`${c.rota}/git/publicar`).set(c.amb.auth).expect(200);
    expect(github.prs).toHaveLength(2);
    expect(github.pedidos).not.toContain(`PATCH /repos/dono/wave-front/pulls/${frontAntigo!.number}`);
    expect(frontAntigo!.body).toBe(corpoFechado);
    expect(back!.body).not.toContain('Parte de:');
    expect((await gitDaTarefa(c)).repositorios.map((r) => [r.repoId, r.pr?.estado])).toEqual([
      [BACKEND, 'aberto'],
      [FRONT, 'fechado'],
    ]);

    // Commits novos no frontend: abre outro PR, como no projeto de um repositório, e o backend passa a citar ele.
    await writeFile(join(c.ws.raiz, c.tarefa.pasta, FRONT, 'src', 'mais.txt'), 'Mais.\n');
    await c.http.post(`${c.rota}/git/publicar`).set(c.amb.auth).expect(200);
    const frontNovo = github.prs.find((p) => p.repo === REPOS[FRONT] && p.state === 'open')!;
    expect(frontNovo.number).not.toBe(frontAntigo!.number);
    expect(back!.body).toContain(`${REPOS[FRONT]}#${frontNovo.number}`);
    expect(back!.body).not.toContain(`${REPOS[FRONT]}#${frontAntigo!.number}`);
    expect(frontNovo.body).toContain(`${REPOS[BACKEND]}#${back!.number}`);
    expect(frontAntigo!.body).toBe(corpoFechado);
  });

  it('sem aprovação nada é enviado', async () => {
    const c = await montar(roteiro([BACKEND, FRONT]));
    const entrega = await entregar(c);
    await c.http.get(`${c.rota}/git/previa`).set(c.amb.auth).expect(200);
    await verificarCi(c);
    // Pedir ajustes também não envia nada.
    await c.http
      .post(`${c.rota}/sessao/perguntas/${entrega.id}`)
      .set(c.amb.auth)
      .send({ tipo: 'permissao', decisao: 'negar', motivo: 'Ajuste o texto.' })
      .expect(200);
    expect(envios()).toEqual([]);
    expect(github.prs).toEqual([]);
    for (const bare of Object.values(c.bares)) expect(git(bare, 'branch', '--list', '--format=%(refname:short)').trim()).toBe('main');
    const { repositorios } = await gitDaTarefa(c);
    expect(repositorios.map((r) => [r.repoId, r.pr, r.semMudancas])).toEqual([
      [BACKEND, null, false],
      [FRONT, null, false],
    ]);
  });

  it('PR de cada repositório fecha a sua issue', async () => {
    const c = await montar(roteiro([BACKEND, FRONT]));
    // Uma issue filha por repositório (e a raiz no backend, que não fecha pelo PR).
    const banco = c.amb.app.get<Banco>(BANCO);
    const ligar = (repoId: string, numero: number, papel: 'filha' | 'raiz') =>
      banco
        .insert(tarefasIssues)
        .values({ tarefaId: c.tarefa.id, projetoId: c.ws.id, repo: REPOS[repoId]!, numero, repoId, url: `https://github.com/${REPOS[repoId]!}/issues/${numero}`, issueId: `I_${numero}`, papel })
        .run();
    ligar(BACKEND, 10, 'filha');
    ligar(FRONT, 11, 'filha');
    ligar(BACKEND, 12, 'raiz');
    await aprovar(c, await entregar(c));
    const [back, front] = [REPOS[BACKEND]!, REPOS[FRONT]!].map((repo) => github.prs.find((p) => p.repo === repo)!);
    expect(back!.body).toContain('Closes #10');
    expect(back!.body).not.toContain('Closes #11');
    expect(back!.body).not.toContain('Closes #12');
    expect(front!.body).toContain('Closes #11');
    expect(front!.body).not.toContain('Closes #10');
  });
});
