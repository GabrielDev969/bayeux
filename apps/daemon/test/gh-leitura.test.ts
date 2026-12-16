import { RespostaGhAgente, TarefaDetalhe } from '@bayeux/core';
import { FakeProvider, MSG_GH_SO_LEITURA, type OpcoesSessao } from '@bayeux/providers';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { GithubFalso } from './github-falso';

/**
 * `gh` só de leitura para o agente (v0.15, Task 3): a sessão não recebe credencial do GitHub; o `gh` do PATH dela
 * repassa o argv ao daemon, que só roda leitura, com a conexão do Bayeux, e nunca com o repositório do cwd.
 */

const GH_FALSO = join(__dirname, 'gh-falso.sh');
const REPO = 'org/app';
const github = new GithubFalso();
const ambientes: Ambiente[] = [];

beforeAll(async () => {
  await github.iniciar();
  process.env.BAYEUX_GITHUB_API = github.url;
  process.env.BAYEUX_CI_INTERVALO_MS = '0';
  process.env.BAYEUX_GH_REAL = GH_FALSO;
  // Credenciais do usuário no ambiente do daemon: nunca chegam ao gh real nem à sessão.
  process.env.GH_TOKEN = 'ghp_do_usuario';
  process.env.GITHUB_TOKEN = 'ghp_do_usuario_2';
  process.env.GH_REPO = 'outra/coisa';
});
afterAll(async () => {
  await github.parar();
  for (const k of ['BAYEUX_GITHUB_API', 'BAYEUX_CI_INTERVALO_MS', 'BAYEUX_GH_REAL', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_REPO']) delete process.env[k];
});
afterEach(async () => {
  while (ambientes.length) await ambientes.pop()!.fechar();
});

async function esperar<T>(achar: () => T | undefined | false | null, ms = 10000): Promise<T> {
  const inicio = Date.now();
  for (;;) {
    const r = achar();
    if (r) return r;
    if (Date.now() - inicio > ms) throw new Error('tempo esgotado');
    await new Promise((ok) => setTimeout(ok, 20));
  }
}

interface Registro {
  argv: string[];
  cwd: string;
  GH_CONFIG_DIR: string | null;
  GH_TOKEN: 'definido' | 'vazio';
  variaveis: string[];
  tokenNoHosts: boolean;
  modoHosts: string | null;
  modoPasta: string | null;
}

/** Projeto git ligado a `org/app`, GitHub (falso) conectado e o agente parado no meio da vez (sessão viva). */
async function montar(opcoes: { conectar?: boolean } = {}) {
  const fake = new FakeProvider({ inicial: [{ tipo: 'travar' }], seguinte: [{ tipo: 'travar' }] });
  const amb = await criarAmbiente({ provedor: fake, escutar: true });
  ambientes.push(amb);
  const http = request(amb.app.getHttpServer());
  const remoto = join(amb.dirProjetos, 'remoto.git');
  const pasta = join(amb.dirProjetos, 'app');
  await mkdir(join(pasta, '.bayeux', 'grafo'), { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remoto]);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: pasta, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  await writeFile(join(pasta, 'AGENTS.md'), '# App\n');
  await writeFile(join(pasta, '.bayeux', 'grafo', 'indice.md'), '# Grafo\n');
  git('add', '-A');
  git('commit', '-qm', 'inicial');
  git('remote', 'add', 'origin', remoto);
  git('push', '-q', 'origin', 'main');
  git('remote', 'set-head', 'origin', 'main');
  git('config', 'bayeux.github', REPO);
  const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: pasta }).expect(200);
  const projetoId = body.projeto.id as string;
  if (opcoes.conectar !== false) await http.post('/github/token').set(amb.auth).send({ token: github.token }).expect(200);
  const form = { titulo: 'Ler o PR', locais: [], complexidade: 'media', detalhes: { tipo: 'bug', atual: 'x', esperado: 'y' } };
  const previa = (await http.post(`/projetos/${projetoId}/tarefas/prompt`).set(amb.auth).send(form).expect(200)).body;
  const tarefaId = TarefaDetalhe.parse((await http.post(`/projetos/${projetoId}/tarefas`).set(amb.auth).send({ ...form, prompt: previa.prompt }).expect(201)).body).tarefa.id;
  const rota = `/projetos/${projetoId}/tarefas/${tarefaId}`;
  await http.post(`${rota}/iniciar`).set(amb.auth).send({ equipe: 'agente-unico' }).expect(201);
  const opts = await esperar(() => fake.opcoesRecebidas.at(-1));
  const gh = opts.ghLeitura!;
  const registro = join(gh.configDoDaemon!, 'gh-falso.jsonl');
  const chamar = (argv: string[], cwd = opts.cwd, token = gh.token) =>
    http.post('/agente/gh').set({ Authorization: `Bearer ${token}` }).send({ argv, cwd });
  const resposta = async (argv: string[], cwd?: string) => RespostaGhAgente.parse((await chamar(argv, cwd).expect(200)).body);
  return { amb, http, fake, opts: opts as OpcoesSessao, gh, registro, rota, chamar, resposta };
}

describe('gh só de leitura pelo daemon', () => {
  it('leitura roda com a conexão do Bayeux, sem GH_TOKEN no ambiente, com -R explícito e numa pasta neutra', async () => {
    const c = await montar();
    const r = await c.resposta(['pr', 'view', '3']);
    expect(r.codigo).toBe(0);
    const visto = JSON.parse(r.saida) as Registro;
    expect(visto.argv).toEqual(['pr', 'view', '3', '-R', REPO]);
    // O token vai num hosts.yml privado do daemon, nunca no ambiente (o jq do gh lê o ambiente).
    expect(visto.GH_TOKEN).toBe('vazio');
    expect(visto.tokenNoHosts).toBe(true);
    expect(visto.variaveis).toEqual(['GH_CONFIG_DIR', 'GH_NO_UPDATE_NOTIFIER', 'GH_PROMPT_DISABLED']);
    // Um GH_CONFIG_DIR privado por chamada (0700, hosts.yml 0600), dentro da pasta do gh do daemon, apagado no fim.
    expect(visto.GH_CONFIG_DIR!.startsWith(c.gh.configDoDaemon! + sep)).toBe(true);
    expect(visto.modoHosts).toBe('600');
    expect(visto.modoPasta).toBe('700');
    expect(existsSync(visto.GH_CONFIG_DIR!)).toBe(false);
    expect((await stat(c.gh.configDoDaemon!)).mode & 0o777).toBe(0o700);
    expect(await readdir(c.gh.configDoDaemon!)).toEqual(['gh-falso.jsonl']);
    // O gh nunca deduz o repositório do cwd do agente.
    expect(visto.cwd).not.toContain(c.opts.cwd);
  });

  it('api com {owner}/{repo} vira o repositório da sessão; repositório explícito da lista passa', async () => {
    const c = await montar();
    const api = JSON.parse((await c.resposta(['api', 'repos/{owner}/{repo}/pulls/3'])).saida) as Registro;
    expect(api.argv).toEqual(['api', `repos/${REPO}/pulls/3`]);
    const explicito = JSON.parse((await c.resposta(['issue', 'view', '7', '-R', REPO])).saida) as Registro;
    expect(explicito.argv).toEqual(['issue', 'view', '7', '-R', REPO]);
    const repoView = JSON.parse((await c.resposta(['repo', 'view', '--json', 'name'])).saida) as Registro;
    expect(repoView.argv).toEqual(['repo', 'view', '--json', 'name', REPO]);
  });

  it('escrita é recusada sem rodar o gh', async () => {
    const c = await montar();
    const r = await c.resposta(['pr', 'create', '--fill']);
    expect(r.codigo).toBe(1);
    expect(r.erro).toContain(MSG_GH_SO_LEITURA);
    expect(existsSync(c.registro)).toBe(false);
  });

  it('repositório de fora é recusado', async () => {
    const c = await montar();
    const r = await c.resposta(['pr', 'view', '3', '-R', 'outra/coisa']);
    expect(r.codigo).toBe(1);
    expect(r.erro).toMatch(/outra\/coisa/);
    const api = await c.resposta(['api', 'repos/outra/coisa/pulls/3']);
    expect(api.codigo).toBe(1);
    expect(existsSync(c.registro)).toBe(false);
  });

  it('cwd fora das pastas da sessão é recusado', async () => {
    const c = await montar();
    for (const cwd of [c.amb.dirProjetos, join(c.opts.cwd, '..'), '/']) {
      const r = await c.resposta(['pr', 'view', '3'], cwd);
      expect(r.codigo, cwd).toBe(1);
    }
    expect(existsSync(c.registro)).toBe(false);
  });

  it('argv com -- é recusado (o -R do daemon viraria posicional)', async () => {
    const c = await montar();
    expect((await c.resposta(['pr', 'list', '--', 'x'])).codigo).toBe(1);
    expect(existsSync(c.registro)).toBe(false);
  });

  it('sem o GitHub conectado, recusa', async () => {
    const c = await montar({ conectar: false });
    const r = await c.resposta(['pr', 'view', '3']);
    expect(r.codigo).toBe(1);
    expect(existsSync(c.registro)).toBe(false);
  });

  it('token do daemon não vale nesta rota e o token da sessão não vale em outra rota', async () => {
    const c = await montar();
    await c.chamar(['pr', 'view', '3'], c.opts.cwd, c.amb.token).expect(401);
    await c.http.post('/agente/gh').send({ argv: ['pr', 'view', '3'], cwd: c.opts.cwd }).expect(401);
    await c.http.get('/projetos').set({ Authorization: `Bearer ${c.gh.token}` }).expect(401);
    expect(existsSync(c.registro)).toBe(false);
  });

  it('sessão interrompida revoga o token; a mensagem seguinte ganha um token novo', async () => {
    const c = await montar();
    await c.http.post(`${c.rota}/sessao/interromper`).set(c.amb.auth).expect(200);
    await c.chamar(['pr', 'view', '3']).expect(401);
    const antes = c.fake.opcoesRecebidas.length;
    await c.http.post(`${c.rota}/sessao/mensagens`).set(c.amb.auth).send({ texto: 'continue' }).expect(200);
    const novo = await esperar(() => c.fake.opcoesRecebidas.length > antes && c.fake.opcoesRecebidas.at(-1)!.ghLeitura);
    expect(novo.token).not.toBe(c.gh.token);
    await c.chamar(['pr', 'view', '3'], c.opts.cwd, novo.token).expect(200);
  });

  it('a sessão do agente não recebe credencial e o gh do PATH dela é o script do Bayeux, que fala com o daemon', async () => {
    const c = await montar();
    const env = c.fake.ambientesRecebidos.at(-1)!;
    for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_REPO']) expect(env, k).not.toHaveProperty(k);
    expect(env.GH_CONFIG_DIR).toBe(c.gh.configVazia);
    expect(c.gh.bin).toBe(join(c.amb.dirBase, 'bin', 'gh'));
    expect((await stat(c.gh.bin)).mode & 0o111).not.toBe(0);
    // O script roda como o agente rodaria: `gh` achado pelo PATH da sessão, no worktree.
    const saida = await new Promise<{ codigo: number; saida: string; erro: string }>((ok) => {
      execFile('gh', ['pr', 'view', '3'], { cwd: c.opts.cwd, env }, (erro, saida, stderr) =>
        ok({ codigo: erro ? Number((erro as { code?: number }).code ?? 1) : 0, saida, erro: stderr }),
      );
    });
    expect(saida.codigo, saida.erro).toBe(0);
    expect((JSON.parse(saida.saida) as Registro).argv).toEqual(['pr', 'view', '3', '-R', REPO]);
    const recusa = await new Promise<{ codigo: number; erro: string }>((ok) => {
      execFile('gh', ['pr', 'merge', '3'], { cwd: c.opts.cwd, env }, (erro, _s, stderr) => ok({ codigo: erro ? Number((erro as { code?: number }).code ?? 1) : 0, erro: stderr }));
    });
    expect(recusa.codigo).toBe(1);
    expect(recusa.erro).toContain(MSG_GH_SO_LEITURA);
  });
});
