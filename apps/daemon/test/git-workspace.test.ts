import { GitDaTarefa, TarefaDetalhe } from '@bayeux/core';
import { FakeProvider, type Roteiros } from '@bayeux/providers';
import { existsSync } from 'node:fs';
import { readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { GitService } from '../src/git/git.service';
import { GrafoService } from '../src/grafo/grafo.service';
import { InstrucoesService } from '../src/instrucoes/instrucoes.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { criarTarefa, git, montarWorkspace } from './workspace-ajudantes';

/** O agente só escreve o estudo na pasta da tarefa (relativa ao `cwd`) e para. */
const ROTEIRO: Roteiros = {
  inicial: [{ tipo: 'escrever', arquivo: 'estudo.md', texto: '# Estudo\n\nPlano.\n' }],
  seguinte: [],
};

const ambientes: Ambiente[] = [];
afterEach(async () => {
  while (ambientes.length) await ambientes.pop()!.fechar();
});

async function ambiente(opcoes: Parameters<typeof criarAmbiente>[0] = {}, roteiro = ROTEIRO) {
  const fake = new FakeProvider(roteiro);
  const amb = await criarAmbiente({ provedor: fake, ...opcoes });
  ambientes.push(amb);
  return { amb, fake, http: request(amb.app.getHttpServer()) };
}

/** Workspace em `<dirProjetos>/Painel Wave` (raiz com espaço) e uma tarefa nos dois repositórios. */
async function montar(roteiro = ROTEIRO) {
  const c = await ambiente({}, roteiro);
  const ws = await montarWorkspace(c.http, c.amb, c.amb.dirProjetos);
  const tarefa = await criarTarefa(c.http, c.amb, ws.id);
  expect(tarefa.repositorios).toEqual(['wave-backend-next', 'wave-front']);
  return { ...c, ws, tarefa };
}

async function gitDaTarefa(c: { http: ReturnType<typeof request>; amb: Ambiente }, projetoId: string, tarefaId: string) {
  return GitDaTarefa.parse((await c.http.get(`/projetos/${projetoId}/tarefas/${tarefaId}/git`).set(c.amb.auth).expect(200)).body);
}

function branchAtual(pasta: string): string {
  return git(pasta, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
}

describe('tarefa de workspace com vários repositórios', () => {
  it('prepara um worktree por repositório dentro da pasta da tarefa, mesma branch', async () => {
    const c = await montar();
    const preparo = await c.amb.app.get(GitService).preparar(c.tarefa);
    const pastaTarefa = join(c.ws.raiz, c.tarefa.pasta);
    expect(preparo.raizes).toEqual({
      'wave-backend-next': join(pastaTarefa, 'wave-backend-next'),
      'wave-front': join(pastaTarefa, 'wave-front'),
    });
    expect(preparo.raiz).toBe(preparo.raizes['wave-backend-next']);

    const { git: unico, repositorios } = await gitDaTarefa(c, c.ws.id, c.tarefa.id);
    expect(unico).toBeNull();
    expect(repositorios.map((r) => r.repoId)).toEqual(['wave-backend-next', 'wave-front']);
    const branch = repositorios[0]!.branch;
    expect(branch).toBe('bayeux/T-001-total-errado-no-carrinho');
    expect(repositorios.map((r) => r.branch)).toEqual([branch, branch]);
    expect(repositorios.map((r) => r.base)).toEqual(['main', 'main']);
    for (const [id, pasta] of Object.entries(preparo.raizes)) {
      expect(repositorios.find((r) => r.repoId === id)?.worktree).toBe(pasta);
      expect(branchAtual(pasta)).toBe(branch);
      expect(existsSync(join(pasta, 'package.json'))).toBe(true);
      // Nada do Bayeux dentro do worktree.
      expect(existsSync(join(pasta, 'tarefas'))).toBe(false);
      expect(existsSync(join(pasta, '.bayeux'))).toBe(false);
      expect(existsSync(join(pasta, '.bayeux-workspace'))).toBe(false);
    }
    // O pedido continua na pasta da tarefa, ao lado dos worktrees.
    expect(await readFile(join(pastaTarefa, 'pedido.md'), 'utf8')).toContain('T-001');
    // Os repositórios principais continuam na main.
    expect(branchAtual(c.ws.api)).toBe('main');
    expect(branchAtual(c.ws.web)).toBe('main');
  });

  it('base do workspace que só existe num repositório: o outro usa a branch padrão dele, com aviso', async () => {
    const c = await montar();
    git(c.ws.api, 'branch', 'develop');
    await c.http.patch(`/projetos/${c.ws.id}/git`).set(c.amb.auth).send({ padroes: { branchBase: 'develop' } }).expect(200);
    const preparo = await c.amb.app.get(GitService).preparar(c.tarefa);
    expect(Object.keys(preparo.raizes)).toEqual(['wave-backend-next', 'wave-front']);
    const { repositorios } = await gitDaTarefa(c, c.ws.id, c.tarefa.id);
    expect(repositorios.map((r) => [r.repoId, r.base])).toEqual([
      ['wave-backend-next', 'develop'],
      ['wave-front', 'main'],
    ]);
    expect(preparo.avisos.join('\n')).toContain('wave-front: a branch base develop do workspace não existe neste repositório; a tarefa usa main');
  });

  it('base do workspace só em origin/<base> e fetch falhando (sem rede): usa a origin/<base>, sem cair na padrão', async () => {
    const c = await montar();
    git(c.ws.api, 'branch', 'develop');
    // O frontend tem a develop só como branch remota (de um fetch antigo); o remoto agora não responde.
    git(c.ws.web, 'commit', '-q', '--allow-empty', '-m', 'só na develop');
    const develop = git(c.ws.web, 'rev-parse', 'HEAD').trim();
    git(c.ws.web, 'update-ref', 'refs/remotes/origin/develop', develop);
    git(c.ws.web, 'reset', '-q', '--hard', 'HEAD~1');
    git(c.ws.web, 'remote', 'add', 'origin', join(c.amb.dirProjetos, 'remoto-que-sumiu.git'));
    await c.http.patch(`/projetos/${c.ws.id}/git`).set(c.amb.auth).send({ padroes: { branchBase: 'develop' } }).expect(200);
    const preparo = await c.amb.app.get(GitService).preparar(c.tarefa);
    const { repositorios } = await gitDaTarefa(c, c.ws.id, c.tarefa.id);
    expect(repositorios.map((r) => [r.repoId, r.base])).toEqual([
      ['wave-backend-next', 'develop'],
      ['wave-front', 'develop'],
    ]);
    expect(git(preparo.raizes['wave-front']!, 'rev-parse', 'HEAD').trim()).toBe(develop);
    expect(preparo.avisos.join('\n')).not.toContain('develop');
  });

  it('base ausente e fetch falhando: cai na padrão e o aviso diz que não deu para confirmar', async () => {
    const c = await montar();
    git(c.ws.api, 'branch', 'develop');
    git(c.ws.web, 'remote', 'add', 'origin', join(c.amb.dirProjetos, 'remoto-que-sumiu.git'));
    await c.http.patch(`/projetos/${c.ws.id}/git`).set(c.amb.auth).send({ padroes: { branchBase: 'develop' } }).expect(200);
    const preparo = await c.amb.app.get(GitService).preparar(c.tarefa);
    const { repositorios } = await gitDaTarefa(c, c.ws.id, c.tarefa.id);
    expect(repositorios.find((r) => r.repoId === 'wave-front')?.base).toBe('main');
    const avisos = preparo.avisos.join('\n');
    expect(avisos).toContain('wave-front: não foi possível buscar a branch base develop no origin');
    expect(avisos).not.toContain('não existe neste repositório');
  });

  it('base do workspace que não existe nem é a padrão de nenhum: falha com o motivo, sem worktree pela metade', async () => {
    const c = await montar();
    await c.http.patch(`/projetos/${c.ws.id}/git`).set(c.amb.auth).send({ padroes: { branchBase: 'release' } }).expect(200);
    git(c.ws.web, 'checkout', '-q', '--detach');
    await expect(c.amb.app.get(GitService).preparar(c.tarefa)).rejects.toMatchObject({ status: 400 });
    expect(existsSync(join(c.ws.raiz, c.tarefa.pasta, 'wave-backend-next'))).toBe(false);
  });

  it('branch já usada só no frontend: escolhe um nome livre nos dois', async () => {
    const c = await montar();
    git(c.ws.web, 'branch', 'bayeux/T-001-total-errado-no-carrinho');
    const preparo = await c.amb.app.get(GitService).preparar(c.tarefa);
    const esperada = 'bayeux/T-001-total-errado-no-carrinho-t-001';
    for (const pasta of Object.values(preparo.raizes)) expect(branchAtual(pasta)).toBe(esperada);
    // A branch que já existia no frontend não foi tocada; no backend, só a nova.
    expect(git(c.ws.api, 'branch', '--list', '--format=%(refname:short)', 'bayeux/*').trim()).toBe(esperada);
  });

  it('preparar de novo depois de reiniciar reaproveita os worktrees', async () => {
    const c = await montar();
    const antes = await c.amb.app.get(GitService).preparar(c.tarefa);
    await writeFile(join(antes.raizes['wave-front']!, 'rascunho.ts'), 'export const rascunho = 1;\n');
    await writeFile(join(antes.raizes['wave-backend-next']!, 'package.json'), '{"name":"mudado"}\n');

    await c.amb.fecharApp();
    const d = await ambiente({ anterior: c.amb });
    const { tarefa } = TarefaDetalhe.parse((await d.http.get(`/projetos/${c.ws.id}/tarefas/${c.tarefa.id}`).set(d.amb.auth).expect(200)).body);
    const servico = d.amb.app.get(GitService);
    const depois = await servico.preparar(tarefa);
    expect(depois).toEqual(antes);
    expect(await servico.preparar(tarefa)).toEqual(antes);
    expect(await readFile(join(depois.raizes['wave-front']!, 'rascunho.ts'), 'utf8')).toBe('export const rascunho = 1;\n');
    expect(await readFile(join(depois.raizes['wave-backend-next']!, 'package.json'), 'utf8')).toBe('{"name":"mudado"}\n');
    expect(git(c.ws.web, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(2);
  });

  it('a sessão recebe os outros worktrees e a pasta da tarefa como diretórios adicionais', async () => {
    const c = await montar();
    const rota = `/projetos/${c.ws.id}/tarefas/${c.tarefa.id}`;
    await c.http.post(`${rota}/sessao`).set(c.amb.auth).send({}).expect(201);
    const pastaTarefa = join(c.ws.raiz, c.tarefa.pasta);
    const opts = c.fake.opcoesRecebidas.at(-1)!;
    expect(opts.cwd).toBe(join(pastaTarefa, 'wave-backend-next'));
    expect(opts.diretoriosAdicionais).toEqual([join(pastaTarefa, 'wave-front'), pastaTarefa, join(c.ws.raiz, '.bayeux-workspace')]);
    expect(opts.pastaTarefa).toBe('..');
    expect(opts.promptSistema).toContain('`../pedido.md`');
    expect(opts.promptSistema).not.toContain(`${c.tarefa.pasta}/`);
    // O agente escreve o entregável pela pasta relativa: cai na pasta da tarefa, fora dos worktrees.
    const estudo = join(pastaTarefa, 'estudo.md');
    for (let i = 0; i < 200 && !(await readFile(estudo, 'utf8')).includes('Plano'); i++) await new Promise((ok) => setTimeout(ok, 20));
    expect(await readFile(estudo, 'utf8')).toContain('Plano');
    expect(existsSync(join(opts.cwd, 'estudo.md'))).toBe(false);
  });

  it('a sessão recebe as skills, os agentes e os hooks da raiz do workspace pelo plugin', async () => {
    const c = await montar();
    await c.http.post(`/projetos/${c.ws.id}/instrucoes/gerar`).set(c.amb.auth).send({}).expect(200);
    expect(existsSync(join(c.ws.raiz, '.claude', 'skills'))).toBe(true);
    await c.http.post(`/projetos/${c.ws.id}/tarefas/${c.tarefa.id}/sessao`).set(c.amb.auth).send({}).expect(201);
    const opts = c.fake.opcoesRecebidas.at(-1)!;
    // O cwd é o worktree: o Claude Code não carregaria o .claude/ da raiz; tudo vem pela sessão.
    expect(Object.keys(opts.agentes ?? {})).toContain('Explore');
    const plugin = opts.plugins?.[0] ?? '';
    expect(plugin.startsWith(c.amb.dirBase)).toBe(true);
    expect(existsSync(join(plugin, 'skills/memoria-do-projeto/SKILL.md'))).toBe(true);
    const config = JSON.stringify(opts.configuracoes);
    expect(config).toContain(join(plugin, 'hooks', 'bayeux-arquivo-alterado.mjs'));
    expect(config).not.toContain('CLAUDE_PROJECT_DIR');
    expect(config).toContain('Read(.env)');
    // A pasta de skills da raiz não vira diretório adicional (o Claude Code não registra skills por ela).
    expect(opts.diretoriosAdicionais).not.toContain(join(c.ws.raiz, '.claude', 'skills'));
  });

  it('preparar o plugin de outra sessão nunca apaga nem reescreve o de uma sessão rodando', async () => {
    const c = await montar();
    await c.http.post(`/projetos/${c.ws.id}/instrucoes/gerar`).set(c.amb.auth).send({}).expect(200);
    const instrucoes = c.amb.app.get(InstrucoesService);
    const arquivosDo = async (plugin: string) => {
      const mapa = new Map<string, string>();
      for (const rel of (await readdir(plugin, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()))
        mapa.set(join(rel.parentPath, rel.name), await readFile(join(rel.parentPath, rel.name), 'utf8'));
      return mapa;
    };
    const a = (await instrucoes.paraSessao(c.ws.id))!;
    const scriptA = join(a.plugin, 'hooks', 'bayeux-arquivo-alterado.mjs');
    expect(JSON.stringify(a.settings)).toContain(scriptA);
    const antes = await arquivosDo(a.plugin);
    expect([...antes.keys()].some((k) => k.endsWith(join('skills', 'memoria-do-projeto', 'SKILL.md')))).toBe(true);
    const inode = (await stat(scriptA)).ino;

    // Mesmo conteúdo: a sessão B usa os mesmos arquivos, sem reescrever.
    const b = (await instrucoes.paraSessao(c.ws.id))!;
    expect(b.plugin).toBe(a.plugin);
    expect((await stat(scriptA)).ino).toBe(inode);

    // Skill mudou entre as sessões: B ganha outra pasta e a de A continua inteira.
    const skill = join(c.ws.raiz, '.bayeux-workspace', 'skills', 'memoria-do-projeto', 'SKILL.md');
    await writeFile(skill, `${await readFile(skill, 'utf8')}\nLinha nova.\n`);
    const juntas = await Promise.all([1, 2, 3].map(async () => (await instrucoes.paraSessao(c.ws.id))!));
    const d = juntas[0]!;
    expect(d.plugin).not.toBe(a.plugin);
    expect(new Set(juntas.map((j) => j.plugin)).size).toBe(1);
    expect(await arquivosDo(a.plugin)).toEqual(antes);
    expect(await readFile(join(d.plugin, 'skills', 'memoria-do-projeto', 'SKILL.md'), 'utf8')).toContain('Linha nova.');
    expect(existsSync(join(d.plugin, 'hooks', 'bayeux-filtrar-saida.mjs'))).toBe(true);
    // Nenhuma pasta temporária sobra.
    expect((await readdir(dirname(a.plugin))).filter((n) => n.startsWith('.'))).toEqual([]);

    // Daemon reiniciado (nenhuma sessão roda): as versões antigas não se acumulam.
    await c.amb.fecharApp();
    await ambiente({ anterior: c.amb });
    expect(existsSync(dirname(a.plugin))).toBe(false);
  });

  it('os arquivos prováveis de cada repositório apontam para o worktree dele, vistos do cwd', async () => {
    const c = await ambiente();
    const ws = await montarWorkspace(c.http, c.amb, c.amb.dirProjetos);
    const grafo = c.amb.app.get(GrafoService);
    for (const r of ws.repos) await grafo.aguardar(r.projetoId);
    const local = async (i: number) => {
      const projetoId = ws.repos[i]!.projetoId;
      for (const n of grafo.obterGrafo(projetoId).nos) {
        const { no } = await grafo.obterNo(projetoId, n.id);
        if (no.arquivos.length === 1) return { noId: n.id, tipo: n.tipo, nome: n.nome, projetoId, arquivo: no.arquivos[0]!.caminho };
      }
      throw new Error('sem nó com arquivo');
    };
    const [back, front] = [await local(0), await local(1)];
    const tarefa = await criarTarefa(c.http, c.amb, ws.id, {
      locais: [back, front].map(({ arquivo: _, ...l }) => l),
    });
    expect(tarefa.prompt).toContain(`${tarefa.pasta}/wave-backend-next/${back.arquivo}`);
    expect(tarefa.prompt).toContain(`${tarefa.pasta}/wave-front/${front.arquivo}`);
    await c.http.post(`/projetos/${ws.id}/tarefas/${tarefa.id}/sessao`).set(c.amb.auth).send({}).expect(201);
    for (let i = 0; i < 200 && !c.fake.chamadas.length; i++) await new Promise((ok) => setTimeout(ok, 20));
    const primeira = c.fake.chamadas[0]!.mensagem;
    // O cwd é o worktree do backend: os dois arquivos ficam em `../<repo>/`, no worktree certo.
    expect(primeira).toContain(`../wave-backend-next/${back.arquivo}`);
    expect(primeira).toContain(`../wave-front/${front.arquivo}`);
    expect(primeira).not.toMatch(new RegExp(`Arquivos prováveis: ${front.arquivo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  });

  it('a primeira mensagem e as respostas das ferramentas usam caminhos relativos ao cwd', async () => {
    const c = await montar({
      inicial: [{ tipo: 'bayeux', nome: 'entregar_para_revisao', args: { resumo: 'Feito.' } }],
      seguinte: [],
    });
    expect(c.tarefa.prompt).toContain('Entregáveis: tarefas/T-001-total-errado-no-carrinho/');
    await c.http.post(`/projetos/${c.ws.id}/tarefas/${c.tarefa.id}/sessao`).set(c.amb.auth).send({}).expect(201);
    for (let i = 0; i < 200 && !c.fake.resultados.length; i++) await new Promise((ok) => setTimeout(ok, 20));
    const primeira = c.fake.chamadas[0]!.mensagem;
    expect(primeira).toContain('Entregáveis: ../ (pedido.md');
    expect(primeira).toContain('../../../.bayeux-workspace/repos/*/grafo/');
    // Nenhum caminho relativo à raiz do workspace: do cwd, ele cairia dentro do worktree.
    const soltos = /(?<![\w./-])(tarefas\/T-|\.bayeux-workspace)/;
    expect(primeira).not.toMatch(soltos);
    expect(c.fake.opcoesRecebidas.at(-1)!.promptSistema).not.toMatch(soltos);
    expect(c.fake.resultados[0]!.texto).toContain('registro em ../entrega.md');
    expect(c.fake.resultados[0]!.texto).not.toMatch(soltos);
    const pastaTarefa = join(c.ws.raiz, c.tarefa.pasta);
    expect(await readFile(join(pastaTarefa, 'entrega.md'), 'utf8')).toContain('Feito.');
    for (const repo of ['wave-backend-next', 'wave-front']) expect(existsSync(join(pastaTarefa, repo, 'entrega.md'))).toBe(false);
  });

  it('daemon caiu depois do worktree add e antes do banco: preparar adota o worktree', async () => {
    const c = await montar();
    const branch = 'bayeux/T-001-total-errado-no-carrinho';
    const pastaTarefa = join(c.ws.raiz, c.tarefa.pasta);
    git(c.ws.api, 'worktree', 'add', '--no-track', '-b', branch, join(pastaTarefa, 'wave-backend-next'), 'main');
    await writeFile(join(pastaTarefa, 'wave-backend-next', 'meio.ts'), 'export const meio = 1;\n');
    const preparo = await c.amb.app.get(GitService).preparar(c.tarefa);
    expect(preparo.raizes).toEqual({
      'wave-backend-next': join(pastaTarefa, 'wave-backend-next'),
      'wave-front': join(pastaTarefa, 'wave-front'),
    });
    for (const pasta of Object.values(preparo.raizes)) expect(branchAtual(pasta)).toBe(branch);
    expect(existsSync(join(pastaTarefa, 'wave-backend-next', 'meio.ts'))).toBe(true);
    const { repositorios } = await gitDaTarefa(c, c.ws.id, c.tarefa.id);
    expect(repositorios.map((r) => [r.repoId, r.branch])).toEqual([
      ['wave-backend-next', branch],
      ['wave-front', branch],
    ]);
  });

  it('git status dos repositórios principais continua vazio', async () => {
    const c = await montar();
    await c.http.post(`/projetos/${c.ws.id}/tarefas/${c.tarefa.id}/sessao`).set(c.amb.auth).send({}).expect(201);
    const { repositorios } = await gitDaTarefa(c, c.ws.id, c.tarefa.id);
    expect(repositorios).toHaveLength(2);
    // Mudança no worktree não aparece no repositório principal.
    await writeFile(join(repositorios[0]!.worktree!, 'novo.ts'), 'export const novo = 1;\n');
    for (const repo of [c.ws.api, c.ws.web]) {
      expect(git(repo, 'status', '--porcelain')).toBe('');
      expect(existsSync(join(repo, '.git', 'info', 'exclude')) ? await readFile(join(repo, '.git', 'info', 'exclude'), 'utf8') : '').not.toContain('tarefas');
    }
  });

  it('repositório fora do disco: 400 com o nome dele e nenhum worktree criado', async () => {
    const c = await montar();
    await rename(c.ws.web, `${c.ws.web} (desligado)`);
    const r = await c.http.post(`/projetos/${c.ws.id}/tarefas/${c.tarefa.id}/sessao`).set(c.amb.auth).send({}).expect(400);
    expect(r.body.mensagem).toContain('wave-front');
    expect(existsSync(join(c.ws.raiz, c.tarefa.pasta, 'wave-backend-next'))).toBe(false);
    expect(git(c.ws.api, 'branch', '--list', '--format=%(refname:short)', 'bayeux/*').trim()).toBe('');
    expect((await gitDaTarefa(c, c.ws.id, c.tarefa.id)).repositorios).toEqual([]);
  });
});
