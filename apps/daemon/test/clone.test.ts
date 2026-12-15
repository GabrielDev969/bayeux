import {
  ProjetoDetalhe,
  RepositorioDoWorkspace,
  RepositorioGithub,
  type Evento,
} from '@bayeux/core';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventosService } from '../src/eventos/eventos.service';
import { WorkspacesService } from '../src/workspaces/workspaces.service';
import { GrafoService } from '../src/grafo/grafo.service';
import { git as gitSeguro } from '../src/comum/git';
import {
  clonar,
  mensagemDeHostDesconhecido,
  mensagemDeLoginNoClone,
  urlDeCloneValida,
  ErroGit,
} from '../src/git/repositorio';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { GithubFalso } from './github-falso';

/** Chamadas ao `clonar` (para ver o ambiente passado ao git); link https nunca sai para a rede nos testes. */
const chamadas = vi.hoisted(() => ({ lista: [] as { url: string; env: NodeJS.ProcessEnv }[] }));
vi.mock('../src/git/repositorio', async (original) => {
  const m = await original<typeof import('../src/git/repositorio')>();
  return {
    ...m,
    clonar: (url: string, destino: string, env: NodeJS.ProcessEnv, p: never) => {
      chamadas.lista.push({ url, env });
      if (url.startsWith('https://')) return Promise.reject(new m.ErroGit('sem rede nos testes'));
      return m.clonar(url, destino, env, p);
    },
  };
});

const github = new GithubFalso();
let amb: Ambiente;
let http: ReturnType<typeof request>;
let tmp: string;
let eventos: Evento[];

function git(pasta: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
    cwd: pasta,
    encoding: 'utf8',
  });
}

/** Remoto bare com um commit (como o `origin` do GitHub). */
async function bare(nome = 'api.git'): Promise<string> {
  const remoto = join(tmp, nome);
  const trabalho = join(tmp, `trab ${nome}`);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remoto]);
  await mkdir(trabalho, { recursive: true });
  git(trabalho, 'init', '-q', '-b', 'main');
  await writeFile(join(trabalho, 'app.ts'), 'export const a = 1;\n');
  git(trabalho, 'add', '-A');
  git(trabalho, 'commit', '-qm', 'inicial');
  git(trabalho, 'push', '-q', remoto, 'main');
  return remoto;
}

async function workspace(): Promise<{ raiz: string; id: string }> {
  const raiz = join(tmp, 'Painel Wave');
  const { body } = await http
    .post('/workspaces')
    .set(amb.auth)
    .send({ pasta: raiz, nome: 'Painel Wave' })
    .expect(201);
  return { raiz: await realpath(raiz), id: body.projeto.id };
}

function terminal(workspaceId: string): Promise<Extract<Evento, { tipo: 'workspace.clone' }>> {
  return new Promise((ok, falha) => {
    const parar = amb.app.get(EventosService).ouvir((e) => {
      if (
        e.tipo === 'workspace.clone' &&
        e.workspaceId === workspaceId &&
        e.estado !== 'clonando'
      ) {
        parar();
        clearTimeout(t);
        ok(e);
      }
    });
    const t = setTimeout(() => {
      parar();
      falha(new Error('tempo esgotado esperando o clone'));
    }, 20_000);
  });
}

async function repositorios(id: string): Promise<RepositorioDoWorkspace[]> {
  const { body } = await http.get(`/projetos/${id}`).set(amb.auth).expect(200);
  return ProjetoDetalhe.parse(body).repositorios ?? [];
}

beforeAll(async () => {
  await github.iniciar();
  process.env.BAYEUX_GITHUB_API = github.url;
});
afterAll(async () => {
  delete process.env.BAYEUX_GITHUB_API;
  await github.parar();
});
beforeEach(async () => {
  amb = await criarAmbiente();
  http = request(amb.app.getHttpServer());
  tmp = await mkdtemp(join(tmpdir(), 'bayeux ws '));
  eventos = [];
  chamadas.lista = [];
  amb.app.get(EventosService).ouvir((e) => eventos.push(e));
});
afterEach(async () => {
  await amb.fechar();
  await rm(tmp, { recursive: true, force: true });
});

describe('clonar pelo link (v0.12)', () => {
  it('clona de um bare local e registra o repositório', async () => {
    const remoto = await bare();
    const { raiz, id } = await workspace();
    const fim = terminal(id);
    const r = await http
      .post(`/workspaces/${id}/repositorios`)
      .set(amb.auth)
      .send({ url: remoto, repo: 'dono/api' })
      .expect(202);
    expect(r.body).toEqual({ repoId: 'api' });
    const final = await fim;
    expect(final).toMatchObject({ estado: 'concluido', repoId: 'api' });
    const clones = eventos.filter((e) => e.tipo === 'workspace.clone');
    expect(clones[0]).toMatchObject({ estado: 'clonando', repoId: 'api' });
    expect(clones.at(-1)).toMatchObject({ estado: 'concluido' });

    const lista = await repositorios(id);
    expect(lista.map((x) => x.id)).toEqual(['api']);
    expect(lista[0]!.caminho).toBe('./api');
    const destino = join(raiz, 'api');
    expect(git(destino, 'status', '--porcelain')).toBe('');
    expect(git(destino, 'config', '--get', 'bayeux.github').trim()).toBe('dono/api');
    // O clone não recebe nada do Bayeux.
    expect(existsSync(join(destino, '.bayeux'))).toBe(false);
    expect(await readdir(destino)).not.toContain('CLAUDE.md');
  });

  it('URL com protocolo não permitido é recusada', async () => {
    const { raiz, id } = await workspace();
    for (const url of [
      'ext::sh -c touch /tmp/x',
      'fd::17',
      '--upload-pack=touch /tmp/y',
      'ftp://x/y.git',
      'git://x/y.git',
    ])
      await http.post(`/workspaces/${id}/repositorios`).set(amb.auth).send({ url }).expect(400);
    expect(await readdir(raiz)).not.toContain('x');
    expect(
      (await readdir(raiz)).filter((n) => !n.startsWith('.') && n !== 'bayeux-workspace.json'),
    ).toEqual([]);
    expect(await repositorios(id)).toEqual([]);
  });

  it('aceita https, ssh, scp (inclusive org-123@github.com:Org/repo.git) e caminho local', () => {
    for (const url of [
      'https://github.com/Org/repo.git',
      'ssh://git@github.com/Org/repo.git',
      'git@github.com:Org/repo.git',
      'org-263959564@github.com:Org/repo.git',
      'ssh://git@github.com:22/Org/repo.git',
      'git@[::1]:Org/repo.git',
      '/tmp/algum repo.git',
      'file:///tmp/algum.git',
    ])
      expect(urlDeCloneValida(url), url).toBe(true);
    for (const url of [
      'ext::sh -c x',
      'fd::1',
      '-oProxyCommand=x',
      '',
      'git://h/r.git',
      'http://h/r.git',
      'https://h/r\n.git',
      'ssh://-oProxyCommand=touch%20x/x',
      'ssh://user@-oX/x',
      'ssh://-oX@host/x',
      'ssh://-x@h/r',
      'ssh://u@-h/r',
      'x@-oProxyCommand=y:repo',
      '-oX@host:x',
      '-u@h:p',
      'ssh://u@h:porta/r',
      'ssh://a$(curl x)@github.com/o/r.git',
      'a$(curl x|sh)@github.com:o/r.git',
      ';rm -rf ~;@h:x',
      'u@h`id`:x',
      'u@h;x:y',
    ])
      expect(urlDeCloneValida(url), url).toBe(false);
  });

  it('clonar recusa URL inválida com ErroGit', async () => {
    await expect(clonar('ext::sh -c x', join(tmp, 'd'), {}, () => {})).rejects.toBeInstanceOf(
      ErroGit,
    );
  });

  it('clone que falha não deixa repositório registrado nem pasta criada pelo Bayeux', async () => {
    const { raiz, id } = await workspace();
    const fim = terminal(id);
    await http
      .post(`/workspaces/${id}/repositorios`)
      .set(amb.auth)
      .send({ url: join(tmp, 'nao-existe.git') })
      .expect(202);
    const final = await fim;
    expect(final.estado).toBe('erro');
    expect(final.mensagem).toBeTruthy();
    expect(existsSync(join(raiz, 'nao-existe'))).toBe(false);
    expect(await repositorios(id)).toEqual([]);
  });

  it('pasta de destino que já existe não é apagada', async () => {
    const remoto = await bare();
    const { raiz, id } = await workspace();
    await mkdir(join(raiz, 'api'));
    await writeFile(join(raiz, 'api', 'arquivo.txt'), 'meu\n');
    const r = await http
      .post(`/workspaces/${id}/repositorios`)
      .set(amb.auth)
      .send({ url: remoto })
      .expect(409);
    expect(JSON.stringify(r.body)).toContain('api');
    // A mensagem diz que pode ser um clone incompleto de antes e o que fazer.
    expect(r.body.mensagem).toContain(join(raiz, 'api'));
    expect(r.body.mensagem).toContain('clone incompleto de uma tentativa anterior');
    expect(r.body.mensagem).toContain('apague a pasta e tente de novo');
    expect(existsSync(join(raiz, 'api', 'arquivo.txt'))).toBe(true);
    expect(await repositorios(id)).toEqual([]);
  });
});

describe('clone: robustez e segurança', () => {
  it('falha depois do registro não apaga a pasta do repositório registrado', async () => {
    const remoto = await bare();
    const { raiz, id } = await workspace();
    vi.spyOn(amb.app.get(GrafoService), 'indexar').mockImplementation(() => {
      throw new Error('falha depois do registro');
    });
    const fim = terminal(id);
    await http
      .post(`/workspaces/${id}/repositorios`)
      .set(amb.auth)
      .send({ url: remoto })
      .expect(202);
    expect((await fim).estado).toBe('erro');
    expect(existsSync(join(raiz, 'api', 'app.ts'))).toBe(true);
    expect((await repositorios(id)).map((r) => r.id)).toEqual(['api']);
  });

  it('GIT_ALLOW_PROTOCOL herdado não libera ext::', async () => {
    const marca = join(await mkdtemp(join(tmpdir(), 'bayeux-marca-')), 'rodou');
    process.env.GIT_ALLOW_PROTOCOL = 'ext';
    try {
      const r = await gitSeguro(tmp, ['ls-remote', `ext::touch ${marca}`]);
      expect(r.codigo).not.toBe(0);
      expect(existsSync(marca)).toBe(false);
    } finally {
      delete process.env.GIT_ALLOW_PROTOCOL;
    }
  });

  it('clone local com o GitHub conectado não deixa o token no .git/config nem no remoto', async () => {
    await http.post('/github/token').set(amb.auth).send({ token: github.token }).expect(200);
    const remoto = await bare();
    const { raiz, id } = await workspace();
    const fim = terminal(id);
    await http
      .post(`/workspaces/${id}/repositorios`)
      .set(amb.auth)
      .send({ url: remoto })
      .expect(202);
    expect((await fim).estado).toBe('concluido');
    const configuracao = await readFile(join(raiz, 'api', '.git', 'config'), 'utf8');
    expect(configuracao).not.toContain(github.token);
    expect(git(join(raiz, 'api'), 'remote', 'get-url', 'origin').trim()).toBe(remoto);
  });

  it('o token só vai no ambiente do clone https do host do GitHub', async () => {
    await http.post('/github/token').set(amb.auth).send({ token: github.token }).expect(200);
    const { id } = await workspace();
    const hostGithub = new URL(github.url).host;
    for (const url of [`https://${hostGithub}/dono/x.git`, 'https://example.com/dono/y.git']) {
      const fim = terminal(id);
      await http.post(`/workspaces/${id}/repositorios`).set(amb.auth).send({ url }).expect(202);
      await fim;
    }
    const doGithub = chamadas.lista.find((c) => c.url.includes(hostGithub))!;
    const deOutro = chamadas.lista.find((c) => c.url.includes('example.com'))!;
    // O cabeçalho leva o token em base64 (`x-access-token:<token>`).
    const codificado = Buffer.from(`x-access-token:${github.token}`).toString('base64');
    expect(JSON.stringify(doGithub.env)).toContain(codificado);
    expect(JSON.stringify(deOutro.env)).not.toContain(codificado);
    expect(JSON.stringify(deOutro.env)).not.toContain(github.token);
    expect(Object.keys(deOutro.env).filter((k) => k.startsWith('GIT_CONFIG'))).toEqual([]);
  });

  it('o id do 202 e dos eventos é o id final, mesmo com nomes que normalizam igual', async () => {
    const um = await bare('api.git');
    const dois = await bare('api-.git');
    const { id } = await workspace();
    const fim = new Promise<void>((ok) => {
      let n = 0;
      const parar = amb.app.get(EventosService).ouvir((e) => {
        if (e.tipo === 'workspace.clone' && e.estado === 'concluido' && ++n === 2) {
          parar();
          ok();
        }
      });
    });
    const r1 = await http
      .post(`/workspaces/${id}/repositorios`)
      .set(amb.auth)
      .send({ url: um })
      .expect(202);
    const r2 = await http
      .post(`/workspaces/${id}/repositorios`)
      .set(amb.auth)
      .send({ url: dois })
      .expect(202);
    expect([r1.body.repoId, r2.body.repoId]).toEqual(['api', 'api-2']);
    await fim;
    expect((await repositorios(id)).map((r) => r.id).sort()).toEqual(['api', 'api-2']);
    const clones = eventos.filter((e) => e.tipo === 'workspace.clone');
    for (const e of clones)
      if (e.estado !== 'concluido') expect(['api', 'api-2']).toContain(e.repoId);
    const ids = clones.filter((e) => e.estado === 'concluido').map((e) => e.repoId);
    expect(ids.sort()).toEqual(['api', 'api-2']);
  });

  it('servidor ssh desconhecido: a mensagem diz como confirmar o host', async () => {
    const bin = await mkdtemp(join(tmpdir(), 'bayeux-ssh-'));
    await writeFile(
      join(bin, 'ssh'),
      '#!/bin/sh\necho "Host key verification failed." >&2\nexit 255\n',
      {
        mode: 0o755,
      },
    );
    const caminho = process.env.PATH;
    process.env.PATH = `${bin}:${caminho}`;
    try {
      const { id } = await workspace();
      const fim = terminal(id);
      await http
        .post(`/workspaces/${id}/repositorios`)
        .set(amb.auth)
        .send({ url: 'git@github.com:Org/repo.git' })
        .expect(202);
      const final = await fim;
      expect(final.estado).toBe('erro');
      expect(final.mensagem).toContain(
        'Abra o Terminal e rode `ssh -T git@github.com` uma vez para confirmar o servidor; depois tente de novo.',
      );
    } finally {
      process.env.PATH = caminho;
    }
  });

  it('repositório chamado tarefas: a pasta e o id ganham sufixo (a pasta das tarefas é do Bayeux)', async () => {
    const remoto = await bare('tarefas.git');
    const { raiz, id } = await workspace();
    const fim = terminal(id);
    const r = await http.post(`/workspaces/${id}/repositorios`).set(amb.auth).send({ url: remoto }).expect(202);
    expect(r.body).toEqual({ repoId: 'tarefas-2' });
    expect(await fim).toMatchObject({ estado: 'concluido', repoId: 'tarefas-2' });
    expect(existsSync(join(raiz, 'tarefas'))).toBe(false);
    expect(git(join(raiz, 'tarefas-2'), 'status', '--porcelain')).toBe('');
    expect((await repositorios(id)).map((x) => [x.id, x.caminho])).toEqual([
      ['tarefas-2', './tarefas-2'],
    ]);
  });
});

describe('mensagem de servidor ssh desconhecido', () => {
  it('sugere o comando só com usuário e host seguros', () => {
    expect(mensagemDeHostDesconhecido('org-1@github.com:Org/r.git')).toContain(
      '`ssh -T org-1@github.com`',
    );
    expect(mensagemDeHostDesconhecido('ssh://h.example/r')).toContain('`ssh -T git@h.example`');
    for (const url of [
      'a$(curl x|sh)@github.com:o/r.git',
      ';rm -rf ~;@h:x',
      'u@h`id`:x',
      'ssh://-x@h/r',
    ]) {
      const m = mensagemDeHostDesconhecido(url);
      expect(m).not.toContain('ssh -T');
      expect(m).toContain('conecte-se uma vez ao servidor por SSH');
    }
  });

  it('adicionar local não toma o id reservado por um clone em andamento', async () => {
    const { id } = await workspace();
    const servico = amb.app.get(WorkspacesService) as unknown as {
      clonando: Map<string, Set<string>>;
    };
    servico.clonando.set(id, new Set(['api']));
    const pasta = join(tmp, 'api');
    await mkdir(pasta);
    git(pasta, 'init', '-q', '-b', 'main');
    await writeFile(join(pasta, 'a.txt'), 'x\n');
    git(pasta, 'add', '-A');
    git(pasta, 'commit', '-qm', 'i');
    const { body } = await http
      .post(`/workspaces/${id}/repositorios`)
      .set(amb.auth)
      .send({ caminho: pasta })
      .expect(201);
    expect(body.id).toBe('api-2');
  });
});

describe('repositórios da conta do GitHub', () => {
  it('lista os repositórios da conta do GitHub', async () => {
    github.repositoriosDaConta = [
      { repo: 'Org/api', privado: true },
      { repo: 'gabriel/site', privado: false },
    ];
    await http.get('/github/repositorios').set(amb.auth).expect(400);
    await http.post('/github/token').set(amb.auth).send({ token: github.token }).expect(200);
    const { body } = await http.get('/github/repositorios').set(amb.auth).expect(200);
    expect((body as unknown[]).map((x) => RepositorioGithub.parse(x))).toEqual([
      { repo: 'Org/api', url: 'https://github.com/Org/api.git', privado: true },
      { repo: 'gabriel/site', url: 'https://github.com/gabriel/site.git', privado: false },
    ]);
  });
});

describe('clone por https que pede login', () => {
  const pedido =
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled";

  it('sem GitHub conectado: manda conectar em Configurações', () => {
    const m = mensagemDeLoginNoClone('https://github.com/Org/repo.git', pedido, false);
    expect(m).toContain('Configurações → GitHub');
    expect(m).not.toContain('terminal prompts');
  });

  it('com GitHub conectado: fala de acesso e SSO', () => {
    expect(
      mensagemDeLoginNoClone(
        'https://github.com/Org/repo.git',
        'remote: Repository not found.',
        true,
      ),
    ).toContain('SSO');
  });

  it('ssh, caminho local ou outro erro: mantém a mensagem do git', () => {
    expect(mensagemDeLoginNoClone('git@github.com:Org/repo.git', pedido, false)).toBeNull();
    expect(mensagemDeLoginNoClone('/tmp/x', pedido, false)).toBeNull();
    expect(
      mensagemDeLoginNoClone(
        'https://github.com/Org/repo.git',
        'fatal: unable to access: timeout',
        false,
      ),
    ).toBeNull();
  });
});
