import { RespostaGhAgente, TarefaDetalhe } from '@bayeux/core';
import { FakeProvider, MSG_CREDENCIAL_NEGADA, MSG_GH_SO_LEITURA, negarEscritaGithub, regrasDaSessao, type OpcoesSessao, type PassoRoteiro } from '@bayeux/providers';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { lstat, mkdir, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { CONFIG_GH_DA_CHAMADA, GhLeituraService } from '../src/gh-leitura/gh-leitura.service';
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
  arquivosNoConfig: string[] | null;
  modoConfig: string | null;
  configYml: string | null;
  modoConfigYml: string | null;
  semPager: Record<string, string | null>;
  GH_TOKEN: string | null;
  variaveis: string[];
  GIT_DIR: string | null;
  GIT_CEILING_DIRECTORIES: string | null;
}

/** Projeto git ligado a `org/app`, GitHub (falso) conectado e o agente parado no meio da vez (sessão viva). */
async function montar(opcoes: { conectar?: boolean; inicial?: PassoRoteiro[] } = {}) {
  const fake = new FakeProvider({ inicial: opcoes.inicial ?? [{ tipo: 'travar' }], seguinte: [{ tipo: 'travar' }] });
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
  it('leitura roda com a conexão do Bayeux só em GH_TOKEN do processo filho, com -R explícito e numa pasta neutra', async () => {
    const c = await montar();
    const r = await c.resposta(['pr', 'view', '3']);
    expect(r.codigo).toBe(0);
    const visto = JSON.parse(r.saida) as Registro;
    expect(visto.argv).toEqual(['pr', 'view', '-R', REPO, '3']);
    // O token do Bayeux vai só no ambiente do gh (nunca num hosts.yml, que o gh migraria para o Keychain do usuário).
    expect(visto.GH_TOKEN).toBe(github.token);
    expect(visto.variaveis).toEqual(['GH_BROWSER', 'GH_CONFIG_DIR', 'GH_EDITOR', 'GH_NO_UPDATE_NOTIFIER', 'GH_PAGER', 'GH_PROMPT_DISABLED', 'GH_TOKEN']);
    expect(visto.semPager).toEqual({ GH_PAGER: '', PAGER: 'cat', GH_BROWSER: '', BROWSER: '', GH_EDITOR: '', EDITOR: '' });
    // Uma pasta nova por chamada (0700, vazia) dentro da pasta privada do daemon: GH_CONFIG_DIR e cwd do gh.
    expect(dirname(visto.GH_CONFIG_DIR!)).toBe(c.gh.configDoDaemon);
    expect(basename(visto.GH_CONFIG_DIR!)).toMatch(/^chamada-/);
    expect(visto.modoConfig).toBe('700');
    // Só o config.yml do daemon (0600): sem pager, editor, navegador nem socket.
    expect(visto.arquivosNoConfig).toEqual(['config.yml']);
    expect(visto.modoConfigYml).toBe('600');
    expect(visto.configYml).toBe(CONFIG_GH_DA_CHAMADA);
    for (const linha of ['git_protocol: https', 'prompt: disabled', 'pager: ""', 'editor: ""', 'browser: ""', 'http_unix_socket: ""']) expect(visto.configYml).toContain(linha);
    expect(visto.cwd).toBe(join(realpathSync(c.gh.configDoDaemon!), basename(visto.GH_CONFIG_DIR!)));
    expect((await stat(c.gh.configDoDaemon!)).mode & 0o777).toBe(0o700);
    // Apagada no fim.
    expect(existsSync(visto.GH_CONFIG_DIR!)).toBe(false);
    // Não é repositório git para o gh: GIT_DIR inexistente dentro dela e o teto do git na pasta do daemon.
    expect(dirname(visto.GIT_DIR!)).toBe(visto.GH_CONFIG_DIR);
    expect(visto.GIT_CEILING_DIRECTORIES).toBe(c.gh.configDoDaemon);
  });

  it('a sessão protege o daemon.json (token da API do daemon): o agente não o lê pelo Read nem pelo terminal', async () => {
    const c = await montar();
    const arquivo = join(c.amb.dirBase, 'daemon.json');
    expect(c.gh.tokenDoDaemon).toBe(arquivo);
    const regras = regrasDaSessao(c.opts)!;
    expect(regras.protegidos).toEqual([c.gh.configDoDaemon, arquivo]);
    expect(negarEscritaGithub('Read', { file_path: arquivo }, regras)).toBe(MSG_CREDENCIAL_NEGADA);
    expect(negarEscritaGithub('Bash', { command: `cat ${arquivo}` }, regras)).toBe(MSG_CREDENCIAL_NEGADA);
    expect(negarEscritaGithub('Bash', { command: 'cat ~/.bayeux/daemon.json' }, regras)).toBe(MSG_CREDENCIAL_NEGADA);
  });

  it('cada chamada tem a sua pasta, apagada também quando o gh falha; um config.yml plantado na pasta do daemon não entra', async () => {
    const c = await montar();
    await writeFile(join(c.gh.configDoDaemon!, 'config.yml'), 'http_unix_socket: /tmp/plantado.sock\n');
    const a = JSON.parse((await c.resposta(['pr', 'view', '3'])).saida) as Registro;
    const b = JSON.parse((await c.resposta(['pr', 'view', '4'])).saida) as Registro;
    expect(a.GH_CONFIG_DIR).not.toBe(b.GH_CONFIG_DIR);
    for (const r of [a, b]) {
      expect(r.arquivosNoConfig).toEqual(['config.yml']);
      expect(r.configYml).toBe(CONFIG_GH_DA_CHAMADA);
    }
    const falha = await c.resposta(['issue', 'view', '13']);
    expect(falha.codigo).toBe(1);
    const f = JSON.parse(falha.saida) as Registro;
    for (const r of [a, b, f]) expect(existsSync(r.GH_CONFIG_DIR!)).toBe(false);
    expect((await readdir(c.gh.configDoDaemon!)).sort()).toEqual(['config.yml', 'gh-falso.jsonl']);
  });

  it('o início do daemon apaga pastas de chamadas que sobraram', async () => {
    const c = await montar();
    const velha = join(c.gh.configDoDaemon!, 'chamada-velha');
    await mkdir(velha);
    await writeFile(join(velha, 'config.yml'), 'x: 1\n');
    await c.amb.app.get(GhLeituraService).onModuleInit();
    expect(existsSync(velha)).toBe(false);
  });

  it('pasta do gh do daemon trocada por um link: a chamada é recusada, a limpeza não segue o link e o início a refaz', async () => {
    const c = await montar();
    const daemon = c.gh.configDoDaemon!;
    const outra = join(c.amb.dirProjetos, 'outra');
    await mkdir(outra);
    await writeFile(join(outra, 'chamada-alheia'), 'não apagar\n');
    await rm(daemon, { recursive: true, force: true });
    await symlink(outra, daemon);
    const r = await c.resposta(['pr', 'view', '3']);
    expect(r.codigo).toBe(1);
    expect(r.erro).toMatch(/não é segura/);
    expect(existsSync(join(outra, 'gh-falso.jsonl'))).toBe(false);
    await c.amb.app.get(GhLeituraService).onModuleInit();
    // O link virou uma pasta de verdade (0700) e o que estava no alvo dele ficou intacto.
    const info = await lstat(daemon);
    expect(info.isSymbolicLink()).toBe(false);
    expect(info.isDirectory()).toBe(true);
    expect(info.mode & 0o777).toBe(0o700);
    expect(existsSync(join(outra, 'chamada-alheia'))).toBe(true);
    expect((await c.resposta(['pr', 'view', '3'])).codigo).toBe(0);
  });

  it('o -R entra logo depois do subcomando: uma flag sem valor no fim não o engole', async () => {
    const c = await montar();
    const q = JSON.parse((await c.resposta(['pr', 'view', '-q'])).saida) as Registro;
    expect(q.argv).toEqual(['pr', 'view', '-R', REPO, '-q']);
    const jq = JSON.parse((await c.resposta(['pr', 'checks', '--jq'])).saida) as Registro;
    expect(jq.argv).toEqual(['pr', 'checks', '-R', REPO, '--jq']);
  });

  it('api com {owner}/{repo} vira o repositório da sessão; repositório explícito da lista passa', async () => {
    const c = await montar();
    const api = JSON.parse((await c.resposta(['api', 'repos/{owner}/{repo}/pulls/3'])).saida) as Registro;
    expect(api.argv).toEqual(['api', `repos/${REPO}/pulls/3`]);
    const explicito = JSON.parse((await c.resposta(['issue', 'view', '7', '-R', REPO])).saida) as Registro;
    expect(explicito.argv).toEqual(['issue', 'view', '7', '-R', REPO]);
    const repoView = JSON.parse((await c.resposta(['repo', 'view', '--json', 'name'])).saida) as Registro;
    expect(repoView.argv).toEqual(['repo', 'view', REPO, '--json', 'name']);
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
    const antigo = c.gh.token;
    await c.http.post(`${c.rota}/sessao/interromper`).set(c.amb.auth).expect(200);
    await c.chamar(['pr', 'view', '3'], c.opts.cwd, antigo).expect(401);
    await c.http.post(`${c.rota}/sessao/mensagens`).set(c.amb.auth).send({ texto: 'continue' }).expect(200);
    // O token novo vai no mesmo `ghLeitura` que o provedor guarda (ele monta o ambiente a cada vez).
    const novo = await esperar(() => c.gh.token !== antigo && c.gh.token);
    await c.chamar(['pr', 'view', '3'], c.opts.cwd, novo).expect(200);
    await c.chamar(['pr', 'view', '3'], c.opts.cwd, antigo).expect(401);
  });

  it('o token vale só durante a vez: com a vez terminada, 401; a vez seguinte ganha um token novo', async () => {
    const c = await montar({ inicial: [{ tipo: 'texto', texto: 'pronto' }] });
    const sessao = async () => (await c.http.get(`${c.rota}/sessao`).set(c.amb.auth).expect(200)).body as { sessao: { estado: string } };
    for (let i = 0; i < 500 && (await sessao()).sessao.estado !== 'ociosa'; i++) await new Promise((ok) => setTimeout(ok, 20));
    expect((await sessao()).sessao.estado).toBe('ociosa');
    const antigo = c.gh.token;
    await c.chamar(['pr', 'view', '3'], c.opts.cwd, antigo).expect(401);
    const opcoesAntes = c.fake.opcoesRecebidas.length;
    await c.http.post(`${c.rota}/sessao/mensagens`).set(c.amb.auth).send({ texto: 'mais' }).expect(200);
    const novo = await esperar(() => c.gh.token !== antigo && c.gh.token);
    await c.chamar(['pr', 'view', '3'], c.opts.cwd, novo).expect(200);
    // Sem retomar a sessão no provedor (as opções são as mesmas).
    expect(c.fake.opcoesRecebidas.length).toBe(opcoesAntes);
  });

  it('a sessão do agente não recebe credencial e o gh do PATH dela é o script do Bayeux, que fala com o daemon', async () => {
    const c = await montar();
    const env = c.fake.ambientesRecebidos.at(-1)!;
    for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_REPO']) expect(env, k).not.toHaveProperty(k);
    // O GH_HOST inválido da sessão não atrapalha o gh do Bayeux (ele não repassa o ambiente).
    expect(env.GH_HOST).toBe('bayeux-sem-credencial.invalid');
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
    expect((JSON.parse(saida.saida) as Registro).argv).toEqual(['pr', 'view', '-R', REPO, '3']);
    const recusa = await new Promise<{ codigo: number; erro: string }>((ok) => {
      execFile('gh', ['pr', 'merge', '3'], { cwd: c.opts.cwd, env }, (erro, _s, stderr) => ok({ codigo: erro ? Number((erro as { code?: number }).code ?? 1) : 0, erro: stderr }));
    });
    expect(recusa.codigo).toBe(1);
    expect(recusa.erro).toContain(MSG_GH_SO_LEITURA);
  });
});
