import {
  ARQUIVO_WORKSPACE,
  ManifestoWorkspace,
  ProjetoDetalhe,
  RepositorioDoWorkspace,
  type Projeto,
} from '@bayeux/core';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GrafoService } from '../src/grafo/grafo.service';
import { criarAmbiente, type Ambiente } from './ajudantes';

const EXEMPLOS = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos');

let amb: Ambiente;
let http: ReturnType<typeof request>;
/** Pasta temporária com espaço no nome, como `/Volumes/Volume 1TB/...`. */
let tmp: string;

function git(pasta: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
    cwd: pasta,
    encoding: 'utf8',
  });
}

/** Cópia de um exemplo do indexador como repositório git com um commit. */
async function repositorio(destino: string, exemplo: string): Promise<string> {
  await cp(join(EXEMPLOS, exemplo), destino, { recursive: true });
  git(destino, 'init', '-q', '-b', 'main');
  git(destino, 'add', '-A');
  git(destino, 'commit', '-qm', 'inicial');
  return realpath(destino);
}

async function criarWorkspace(nome = 'Painel Wave'): Promise<{ raiz: string; id: string }> {
  const raiz = join(tmp, nome);
  const { body } = await http
    .post('/workspaces')
    .set(amb.auth)
    .send({ pasta: raiz, nome })
    .expect(201);
  return { raiz: await realpath(raiz), id: ProjetoDetalhe.parse(body).projeto.id };
}

async function adicionar(id: string, caminho: string): Promise<RepositorioDoWorkspace> {
  const { body } = await http
    .post(`/workspaces/${id}/repositorios`)
    .set(amb.auth)
    .send({ caminho })
    .expect(201);
  return RepositorioDoWorkspace.parse(body);
}

async function detalhe(id: string): Promise<ProjetoDetalhe> {
  const { body } = await http.get(`/projetos/${id}`).set(amb.auth).expect(200);
  return ProjetoDetalhe.parse(body);
}

beforeEach(async () => {
  amb = await criarAmbiente();
  http = request(amb.app.getHttpServer());
  tmp = await mkdtemp(join(tmpdir(), 'bayeux ws '));
});
afterEach(async () => {
  await amb.fechar();
  await rm(tmp, { recursive: true, force: true });
});

describe('workspaces', () => {
  it('repositório com o nome de uma subpasta da tarefa (provas, prova) ganha sufixo no id', async () => {
    const { id } = await criarWorkspace();
    const provas = await repositorio(join(tmp, 'provas'), 'nest-loja');
    const prova = await repositorio(join(tmp, 'Prova'), 'next-loja');
    expect((await adicionar(id, provas)).id).toBe('provas-2');
    expect((await adicionar(id, prova)).id).toBe('prova-2');
  });

  it('cria o workspace e grava bayeux-workspace.json na raiz', async () => {
    const raiz = join(tmp, 'Painel Wave');
    const { body } = await http
      .post('/workspaces')
      .set(amb.auth)
      .send({ pasta: raiz, nome: 'Painel Wave' })
      .expect(201);
    const d = ProjetoDetalhe.parse(body);
    expect(d.tipo).toBe('workspace');
    expect(d.pastaDados).toBe('.bayeux-workspace');
    expect(d.repositorios).toEqual([]);
    expect(d.projeto.nome).toBe('Painel Wave');
    expect(
      ManifestoWorkspace.parse(JSON.parse(await readFile(join(raiz, ARQUIVO_WORKSPACE), 'utf8'))),
    ).toEqual({ nome: 'Painel Wave', repositorios: [] });
    expect(existsSync(join(raiz, '.bayeux-workspace', 'bayeux.json'))).toBe(true);
    expect(existsSync(join(raiz, '.bayeux'))).toBe(false);
    // De novo na mesma pasta: já é um workspace.
    await http.post('/workspaces').set(amb.auth).send({ pasta: raiz, nome: 'Outro' }).expect(409);
  });

  it('adiciona um repositório local, sugere o papel pela stack e indexa com o grafo fora do repositório', async () => {
    const ws = await criarWorkspace();
    const api = await repositorio(join(ws.raiz, 'wave-backend-next'), 'nest-loja');
    const web = await repositorio(join(tmp, 'Wave Front'), 'next-loja');

    const rApi = await adicionar(ws.id, api);
    const rWeb = await adicionar(ws.id, web);
    expect(rApi).toMatchObject({
      id: 'wave-backend-next',
      papel: 'backend',
      caminho: './wave-backend-next',
    });
    expect(rApi.stack.nestjs).toBe('11');
    expect(rWeb).toMatchObject({ id: 'wave-front', papel: 'frontend', caminho: web });

    const grafo = amb.app.get(GrafoService);
    await grafo.aguardar(rApi.projetoId);
    await grafo.aguardar(rWeb.projetoId);
    for (const r of [rApi, rWeb]) {
      const { body } = await http.get(`/projetos/${r.projetoId}/grafo`).set(amb.auth).expect(200);
      expect(body.nos.length).toBeGreaterThan(0);
      expect(existsSync(join(ws.raiz, '.bayeux-workspace', 'repos', r.id, 'grafo'))).toBe(true);
    }
    // A nota de um nó é lida da pasta do workspace.
    const { body: g } = await http
      .get(`/projetos/${rApi.projetoId}/grafo`)
      .set(amb.auth)
      .expect(200);
    const { body: no } = await http
      .get(`/projetos/${rApi.projetoId}/grafo/nos/${encodeURIComponent(g.nos[0].id)}`)
      .set(amb.auth)
      .expect(200);
    expect(no.nota?.caminho).toMatch(/^\.bayeux-workspace\/repos\/wave-backend-next\/grafo\//);

    // Os repositórios ficam intocados.
    for (const pasta of [api, web]) {
      expect(git(pasta, 'status', '--porcelain')).toBe('');
      expect(existsSync(join(pasta, '.bayeux'))).toBe(false);
    }

    const filho = await detalhe(rApi.projetoId);
    expect(filho.tipo).toBe('repositorio');
    expect(filho.workspace).toEqual({ id: ws.id, nome: 'Painel Wave' });
    expect(filho.pastaDados).toBe('.bayeux-workspace/repos/wave-backend-next');
    expect(filho.avisos ?? []).toEqual([]);

    const pai = await detalhe(ws.id);
    expect(pai.repositorios?.map((r) => [r.id, r.papel])).toEqual([
      ['wave-backend-next', 'backend'],
      ['wave-front', 'frontend'],
    ]);
    const arquivo = ManifestoWorkspace.parse(
      JSON.parse(await readFile(join(ws.raiz, ARQUIVO_WORKSPACE), 'utf8')),
    );
    expect(arquivo.repositorios.map((r) => r.caminho)).toEqual(['./wave-backend-next', web]);

    // Mudar o papel e tirar do workspace (a pasta fica).
    const { body: mudado } = await http
      .patch(`/workspaces/${ws.id}/repositorios/wave-front`)
      .set(amb.auth)
      .send({ papel: 'outro' })
      .expect(200);
    expect(RepositorioDoWorkspace.parse(mudado).papel).toBe('outro');
    await http.delete(`/workspaces/${ws.id}/repositorios/wave-front`).set(amb.auth).expect(204);
    expect(existsSync(join(web, 'package.json'))).toBe(true);
    expect((await detalhe(ws.id)).repositorios?.map((r) => r.id)).toEqual(['wave-backend-next']);
    await http.get(`/projetos/${rWeb.projetoId}`).set(amb.auth).expect(404);
  });

  it('abrir a pasta do workspace reabre com os repositórios do arquivo', async () => {
    const ws = await criarWorkspace();
    const api = await repositorio(join(ws.raiz, 'api'), 'nest-loja');
    const web = await repositorio(join(ws.raiz, 'web'), 'next-loja');
    await adicionar(ws.id, api);
    await adicionar(ws.id, web);
    const grafo = amb.app.get(GrafoService);
    for (const r of (await detalhe(ws.id)).repositorios ?? []) await grafo.aguardar(r.projetoId);

    // Tira da lista e abre a pasta de novo: os repositórios voltam pelo bayeux-workspace.json.
    await http.delete(`/projetos/${ws.id}`).set(amb.auth).expect(204);
    const { body } = await http
      .post('/projetos/abrir')
      .set(amb.auth)
      .send({ caminho: ws.raiz })
      .expect(200);
    const d = ProjetoDetalhe.parse(body);
    expect(d.tipo).toBe('workspace');
    expect(d.projeto.nome).toBe('Painel Wave');
    expect(d.repositorios?.map((r) => [r.id, r.papel, r.caminho])).toEqual([
      ['api', 'backend', './api'],
      ['web', 'frontend', './web'],
    ]);
    for (const r of d.repositorios ?? []) {
      expect((await detalhe(r.projetoId)).workspace?.id).toBe(d.projeto.id);
      await grafo.aguardar(r.projetoId);
    }
    for (const pasta of [api, web]) {
      expect(git(pasta, 'status', '--porcelain')).toBe('');
      expect(existsSync(join(pasta, '.bayeux'))).toBe(false);
    }
  });

  it('lista de projetos mostra o workspace e esconde os repositórios', async () => {
    const ws = await criarWorkspace();
    const r = await adicionar(ws.id, await repositorio(join(ws.raiz, 'api'), 'nest-loja'));
    await amb.app.get(GrafoService).aguardar(r.projetoId);
    const { body } = await http.get('/projetos').set(amb.auth).expect(200);
    const ids = (body as Projeto[]).map((p) => p.id);
    expect(ids).toContain(ws.id);
    expect(ids).not.toContain(r.projetoId);
  });

  it('recusa pasta que não é repositório git', async () => {
    const ws = await criarWorkspace();
    const solta = join(tmp, 'pasta solta');
    await mkdir(solta);
    await writeFile(join(solta, 'package.json'), '{}');
    const { body } = await http
      .post(`/workspaces/${ws.id}/repositorios`)
      .set(amb.auth)
      .send({ caminho: solta })
      .expect(400);
    expect(body.mensagem).toBe('Escolha a pasta de um repositório git.');
    // Subpasta de um repositório também não.
    const api = await repositorio(join(tmp, 'api'), 'nest-loja');
    await http
      .post(`/workspaces/${ws.id}/repositorios`)
      .set(amb.auth)
      .send({ caminho: join(api, 'src') })
      .expect(400);
    expect((await detalhe(ws.id)).repositorios).toEqual([]);
  });

  it('repositório com .bayeux antigo entra com aviso e nada é apagado', async () => {
    const api = await repositorio(join(tmp, 'api'), 'nest-loja');
    // Aberto sozinho antes (v0.11): ganhou .bayeux/ e tem uma tarefa antiga.
    const { body: antigo } = await http
      .post('/projetos/abrir')
      .set(amb.auth)
      .send({ caminho: api })
      .expect(200);
    await mkdir(join(api, '.bayeux', 'tarefas', 'T-001-antiga'), { recursive: true });
    await writeFile(join(api, '.bayeux', 'tarefas', 'T-001-antiga', 'pedido.md'), '# Antiga\n');
    const manifestoAntes = await readFile(join(api, '.bayeux', 'bayeux.json'), 'utf8');

    const ws = await criarWorkspace();
    const r = await adicionar(ws.id, api);
    await amb.app.get(GrafoService).aguardar(r.projetoId);
    const filho = await detalhe(r.projetoId);
    expect(filho.avisos).toEqual([
      'Este repositório tem uma pasta .bayeux de quando foi aberto sozinho; ela fica como está.',
    ]);

    expect(await readFile(join(api, '.bayeux', 'bayeux.json'), 'utf8')).toBe(manifestoAntes);
    expect(
      await readFile(join(api, '.bayeux', 'tarefas', 'T-001-antiga', 'pedido.md'), 'utf8'),
    ).toBe('# Antiga\n');
    // O projeto antigo continua na lista, ao lado do workspace.
    const { body } = await http.get('/projetos').set(amb.auth).expect(200);
    expect((body as Projeto[]).map((p) => p.id)).toEqual(
      expect.arrayContaining([antigo.projeto.id, ws.id]),
    );
    expect((await detalhe(antigo.projeto.id)).tipo).toBe('projeto');
  });
});

/** Arquivos do repositório (sem `.git`), para conferir que nada apareceu. */
async function arquivosDe(pasta: string): Promise<string[]> {
  return (await readdir(pasta, { recursive: true }))
    .map(String)
    .filter((c) => c !== '.git' && !c.startsWith(`.git/`))
    .sort();
}

async function gravarArquivoWs(raiz: string, repositorios: unknown[]): Promise<void> {
  await writeFile(
    join(raiz, ARQUIVO_WORKSPACE),
    JSON.stringify({ nome: 'Painel Wave', repositorios }),
  );
}

describe('workspaces: proteções (revisão)', () => {
  it('rotas que gravam dados do projeto recusam o repositório de um workspace e nada entra nele', async () => {
    const ws = await criarWorkspace();
    const api = await repositorio(join(ws.raiz, 'api'), 'nest-loja');
    const r = await adicionar(ws.id, api);
    await amb.app.get(GrafoService).aguardar(r.projetoId);
    const antes = await arquivosDe(api);
    const MSG = 'Este repositório faz parte de um workspace: use o workspace.';
    const form = {
      titulo: 'Cupom',
      locais: [],
      detalhes: { tipo: 'bug', atual: 'a', esperado: 'b' },
    };
    const pedidos = [
      http.post(`/projetos/${r.projetoId}/tarefas/prompt`).send(form),
      http.post(`/projetos/${r.projetoId}/tarefas`).send({ ...form, prompt: 'Corrija o cupom.' }),
      http.post(`/projetos/${r.projetoId}/equipes`).send({ id: 'minha' }),
      http.post(`/projetos/${r.projetoId}/instrucoes/gerar`).send({}),
      http
        .put(`/projetos/${r.projetoId}/instrucoes/projeto`)
        .send({ oQueE: 'a', objetivo: 'b', publico: 'c' }),
    ];
    for (const pedido of pedidos) {
      const { status, body } = await pedido.set(amb.auth);
      expect(status).toBe(400);
      expect(body.mensagem).toBe(MSG);
    }
    const { body: semRemover } = await http
      .delete(`/projetos/${r.projetoId}`)
      .set(amb.auth)
      .expect(400);
    expect(semRemover.mensagem).toMatch(/tire-o pelo workspace/);
    expect(git(api, 'status', '--porcelain')).toBe('');
    expect(await arquivosDe(api)).toEqual(antes);
    expect(existsSync(join(ws.raiz, 'tarefas'))).toBe(false);
  });

  it('a raiz do workspace nunca é indexada: o grafo é o de cada repositório', async () => {
    const ws = await criarWorkspace();
    const r = await adicionar(ws.id, await repositorio(join(ws.raiz, 'api'), 'nest-loja'));
    const grafo = amb.app.get(GrafoService);
    await grafo.aguardar(r.projetoId);
    const { body } = await http
      .post(`/projetos/${ws.id}/grafo/indexar`)
      .set(amb.auth)
      .send({})
      .expect(400);
    expect(body.mensagem).toBe('O grafo do workspace é o de cada repositório.');
    expect(grafo.estado(ws.id).status).toBe('nunca');
    // Reabrir também não indexa a raiz.
    await http.post('/projetos/abrir').set(amb.auth).send({ caminho: ws.raiz }).expect(200);
    await grafo.aguardar(ws.id);
    expect(grafo.estado(ws.id).status).toBe('nunca');
    expect(existsSync(join(ws.raiz, '.bayeux-workspace', 'grafo'))).toBe(false);
    // O aviso do hook com um arquivo do repositório vai só para o repositório.
    expect(await grafo.arquivosAlterados([join(ws.raiz, 'api', 'src', 'app.module.ts')])).toBe(1);
  });

  it('o bayeux-workspace.json não indexa pastas quaisquer: inválidas e de fora ficam com aviso', async () => {
    const ws = await criarWorkspace();
    await repositorio(join(ws.raiz, 'api'), 'nest-loja');
    const fora = await repositorio(join(tmp, 'fora'), 'next-loja');
    await mkdir(join(ws.raiz, 'solta'));
    await gravarArquivoWs(ws.raiz, [
      { id: 'api', caminho: './api', papel: 'backend' },
      { id: 'fora', caminho: fora, papel: 'frontend' },
      { id: 'raiz', caminho: '.', papel: 'outro' },
      { id: 'acima', caminho: '..', papel: 'outro' },
      { id: 'casa', caminho: '/', papel: 'outro' },
      { id: 'solta', caminho: './solta', papel: 'outro' },
      { id: 'sumiu', caminho: './sumiu', papel: 'outro' },
    ]);
    const { body } = await http
      .post('/projetos/abrir')
      .set(amb.auth)
      .send({ caminho: ws.raiz })
      .expect(200);
    const d = ProjetoDetalhe.parse(body);
    expect(d.repositorios?.map((r) => r.id)).toEqual(['api']);
    expect(d.avisos).toEqual([
      'O repositório fora aponta para fora da pasta do workspace; confirme ao adicioná-lo de novo.',
      ...['raiz', 'acima', 'casa', 'solta', 'sumiu'].map(
        (id) =>
          `O repositório ${id} do bayeux-workspace.json não existe ou não é a pasta de um repositório git; ele ficou de fora.`,
      ),
    ]);
    const { body: lista } = await http.get('/projetos').set(amb.auth).expect(200);
    expect((lista as Projeto[]).length).toBe(1);

    // Confirmar o de fora adicionando-o de novo: entra com o mesmo id, e o arquivo guarda as entradas pendentes.
    const confirmado = await adicionar(ws.id, fora);
    expect(confirmado.id).toBe('fora');
    const arquivo = ManifestoWorkspace.parse(
      JSON.parse(await readFile(join(ws.raiz, ARQUIVO_WORKSPACE), 'utf8')),
    );
    expect(arquivo.repositorios.map((r) => r.id)).toEqual([
      'api',
      'fora',
      'raiz',
      'acima',
      'casa',
      'solta',
      'sumiu',
    ]);
    // Já confirmado, continua ao reabrir.
    const { body: reaberto } = await http
      .post('/projetos/abrir')
      .set(amb.auth)
      .send({ caminho: ws.raiz })
      .expect(200);
    expect(ProjetoDetalhe.parse(reaberto).repositorios?.map((r) => r.id)).toEqual(['api', 'fora']);
    for (const r of ProjetoDetalhe.parse(reaberto).repositorios ?? [])
      await amb.app.get(GrafoService).aguardar(r.projetoId);
  });

  it('id ou caminho repetido no bayeux-workspace.json dá 422', async () => {
    const ws = await criarWorkspace();
    await repositorio(join(ws.raiz, 'api'), 'nest-loja');
    await gravarArquivoWs(ws.raiz, [
      { id: 'api', caminho: './api', papel: 'backend' },
      { id: 'api', caminho: './outra', papel: 'backend' },
    ]);
    const r1 = await http
      .post('/projetos/abrir')
      .set(amb.auth)
      .send({ caminho: ws.raiz })
      .expect(422);
    expect(r1.body.mensagem).toMatch(/dois repositórios com o id "api"/);
    await gravarArquivoWs(ws.raiz, [
      { id: 'api', caminho: './api', papel: 'backend' },
      { id: 'api2', caminho: 'api', papel: 'backend' },
    ]);
    const r2 = await http
      .post('/projetos/abrir')
      .set(amb.auth)
      .send({ caminho: ws.raiz })
      .expect(422);
    expect(r2.body.mensagem).toMatch(/mesma pasta/);
    expect((await detalhe(ws.id)).repositorios).toEqual([]);
  });

  it('a raiz não pode ficar dentro de um repositório git, e a recusa não deixa pasta', async () => {
    const api = await repositorio(join(tmp, 'api'), 'nest-loja');
    const dentro = join(api, 'nova', 'ws');
    const { body } = await http
      .post('/workspaces')
      .set(amb.auth)
      .send({ pasta: dentro, nome: 'X' })
      .expect(400);
    expect(body.mensagem).toMatch(/dentro de um repositório git/);
    expect(existsSync(join(api, 'nova'))).toBe(false);
    await http
      .post('/workspaces')
      .set(amb.auth)
      .send({ pasta: join(api, 'src'), nome: 'X' })
      .expect(400);
    expect(git(api, 'status', '--porcelain')).toBe('');
  });

  it('a pasta tarefas e a .bayeux-workspace da raiz nunca viram repositório; o id tarefas ganha sufixo', async () => {
    const ws = await criarWorkspace();
    for (const nome of ['tarefas', 'Tarefas/sub', '.bayeux-workspace/x']) {
      const pasta = await repositorio(join(ws.raiz, nome), 'nest-loja');
      const r = await http.post(`/workspaces/${ws.id}/repositorios`).set(amb.auth).send({ caminho: pasta }).expect(400);
      expect(r.body.mensagem).toMatch(/é do Bayeux/);
      await rm(pasta, { recursive: true, force: true });
    }
    // Fora da raiz, uma pasta chamada tarefas pode ser repositório, mas o id não é `tarefas`.
    const fora = await repositorio(join(tmp, 'tarefas'), 'nest-loja');
    expect((await adicionar(ws.id, fora)).id).toBe('tarefas-2');
  });
});

describe('workspaces: repositório fora do ar (disco desligado)', () => {
  it('pasta sumida ao abrir mantém o repositório, os nós e avisa; volta quando a pasta volta', async () => {
    const ws = await criarWorkspace();
    const api = await repositorio(join(tmp, 'Disco Externo', 'api'), 'nest-loja');
    const r = await adicionar(ws.id, api);
    const grafo = amb.app.get(GrafoService);
    await grafo.aguardar(r.projetoId);
    const nos = (await http.get(`/projetos/${r.projetoId}/grafo`).set(amb.auth).expect(200)).body
      .nos.length;
    expect(nos).toBeGreaterThan(0);

    // "Desliga o disco".
    await rename(join(tmp, 'Disco Externo'), join(tmp, 'desligado'));
    const { body } = await http
      .post('/projetos/abrir')
      .set(amb.auth)
      .send({ caminho: ws.raiz })
      .expect(200);
    const d = ProjetoDetalhe.parse(body);
    expect(d.repositorios?.map((x) => [x.id, x.projetoId, x.disponivel])).toEqual([
      ['api', r.projetoId, false],
    ]);
    expect(d.avisos).toEqual([
      `O repositório api não foi encontrado em ${api}; ligue o disco ou ajuste o caminho.`,
    ]);
    await grafo.aguardar(r.projetoId);
    expect(
      (await http.get(`/projetos/${r.projetoId}/grafo`).set(amb.auth).expect(200)).body.nos.length,
    ).toBe(nos);
    // Indexar à mão também não apaga nada.
    await http.post(`/projetos/${r.projetoId}/grafo/indexar`).set(amb.auth).send({}).expect(202);
    await grafo.aguardar(r.projetoId);
    expect(grafo.estado(r.projetoId).status).toBe('falhou');
    expect(
      (await http.get(`/projetos/${r.projetoId}/grafo`).set(amb.auth).expect(200)).body.nos.length,
    ).toBe(nos);
    // O arquivo continua com o repositório.
    const arquivo = ManifestoWorkspace.parse(
      JSON.parse(await readFile(join(ws.raiz, ARQUIVO_WORKSPACE), 'utf8')),
    );
    expect(arquivo.repositorios.map((x) => x.id)).toEqual(['api']);

    // "Liga o disco" de novo.
    await rename(join(tmp, 'desligado'), join(tmp, 'Disco Externo'));
    const { body: depois } = await http
      .post('/projetos/abrir')
      .set(amb.auth)
      .send({ caminho: ws.raiz })
      .expect(200);
    const d2 = ProjetoDetalhe.parse(depois);
    expect(d2.repositorios?.map((x) => [x.projetoId, x.disponivel])).toEqual([[r.projetoId, true]]);
    expect(d2.avisos).toBeUndefined();
    await grafo.aguardar(r.projetoId);
    expect(grafo.estado(r.projetoId).status).toBe('pronto');
  });

  it('mudanças no arquivo nunca apagam um repositório registrado: só o DELETE tira', async () => {
    const ws = await criarWorkspace();
    const r = await adicionar(ws.id, await repositorio(join(ws.raiz, 'api'), 'nest-loja'));
    await amb.app.get(GrafoService).aguardar(r.projetoId);

    // Caminho trocado para algo inválido: fica com o caminho antigo e avisa.
    await gravarArquivoWs(ws.raiz, [{ id: 'api', caminho: '/', papel: 'backend' }]);
    let d = ProjetoDetalhe.parse(
      (await http.post('/projetos/abrir').set(amb.auth).send({ caminho: ws.raiz }).expect(200))
        .body,
    );
    expect(d.repositorios?.map((x) => [x.projetoId, x.caminho])).toEqual([[r.projetoId, './api']]);
    expect(d.avisos).toEqual([
      `O caminho do repositório api no bayeux-workspace.json não pôde ser usado; o Bayeux continua com ${join(ws.raiz, 'api')}.`,
    ]);

    // Entrada tirada do arquivo: o repositório fica, com aviso.
    await gravarArquivoWs(ws.raiz, []);
    d = ProjetoDetalhe.parse(
      (await http.post('/projetos/abrir').set(amb.auth).send({ caminho: ws.raiz }).expect(200))
        .body,
    );
    expect(d.repositorios?.map((x) => x.projetoId)).toEqual([r.projetoId]);
    expect(d.avisos).toEqual([
      'O repositório api saiu do bayeux-workspace.json; os dados dele ficam até você tirá-lo do workspace.',
    ]);
    await http.get(`/projetos/${r.projetoId}`).set(amb.auth).expect(200);

    await http.delete(`/workspaces/${ws.id}/repositorios/api`).set(amb.auth).expect(204);
    await http.get(`/projetos/${r.projetoId}`).set(amb.auth).expect(404);
  });
});

describe('workspaces: o que o usuário escreveu no bayeux-workspace.json', () => {
  const lerWs = async (raiz: string) =>
    ManifestoWorkspace.parse(JSON.parse(await readFile(join(raiz, ARQUIVO_WORKSPACE), 'utf8')));
  const abrirWs = async (raiz: string) =>
    ProjetoDetalhe.parse(
      (await http.post('/projetos/abrir').set(amb.auth).send({ caminho: raiz }).expect(200)).body,
    );

  it('caminho que não pôde ser usado e entrada tirada não são regravados com o dado antigo; o aviso fica', async () => {
    const ws = await criarWorkspace();
    const api = await adicionar(ws.id, await repositorio(join(ws.raiz, 'api'), 'nest-loja'));
    const web = await adicionar(ws.id, await repositorio(join(ws.raiz, 'web'), 'next-loja'));
    const grafo = amb.app.get(GrafoService);
    await grafo.aguardar(api.projetoId);
    await grafo.aguardar(web.projetoId);

    // O caminho do api vira inválido e o web vem sem stack (o abrir regrava o arquivo por causa dele).
    await gravarArquivoWs(ws.raiz, [
      { id: 'api', caminho: '/', papel: 'backend' },
      { id: 'web', caminho: './web', papel: 'frontend' },
    ]);
    const avisoCaminho = `O caminho do repositório api no bayeux-workspace.json não pôde ser usado; o Bayeux continua com ${join(ws.raiz, 'api')}.`;
    let d = await abrirWs(ws.raiz);
    expect(d.avisos).toEqual([avisoCaminho]);
    let arquivo = await lerWs(ws.raiz);
    expect(arquivo.repositorios.find((r) => r.id === 'api')?.caminho).toBe('/');
    expect(arquivo.repositorios.find((r) => r.id === 'web')?.stack.next).toBe('16');
    // Outra gravação qualquer (papel do web) também não passa por cima.
    await http
      .patch(`/workspaces/${ws.id}/repositorios/web`)
      .set(amb.auth)
      .send({ papel: 'outro' })
      .expect(200);
    expect((await lerWs(ws.raiz)).repositorios.find((r) => r.id === 'api')?.caminho).toBe('/');
    expect((await detalhe(ws.id)).avisos).toEqual([avisoCaminho]);

    // Tirada do arquivo: continua fora dele depois de regravar.
    await gravarArquivoWs(ws.raiz, [{ id: 'web', caminho: './web', papel: 'frontend' }]);
    d = await abrirWs(ws.raiz);
    const avisoSaiu =
      'O repositório api saiu do bayeux-workspace.json; os dados dele ficam até você tirá-lo do workspace.';
    expect(d.avisos).toEqual([avisoSaiu]);
    await http
      .patch(`/workspaces/${ws.id}/repositorios/web`)
      .set(amb.auth)
      .send({ papel: 'frontend' })
      .expect(200);
    arquivo = await lerWs(ws.raiz);
    expect(arquivo.repositorios.map((r) => r.id)).toEqual(['web']);
    expect((await detalhe(ws.id)).avisos).toEqual([avisoSaiu]);
  });

  it('trocar o id no arquivo não cria um segundo repositório na mesma pasta nem trava o workspace', async () => {
    const ws = await criarWorkspace();
    const api = await adicionar(ws.id, await repositorio(join(ws.raiz, 'api'), 'nest-loja'));
    await amb.app.get(GrafoService).aguardar(api.projetoId);
    await gravarArquivoWs(ws.raiz, [{ id: 'backend', caminho: './api', papel: 'backend' }]);
    const d = await abrirWs(ws.raiz);
    expect(d.repositorios?.map((r) => [r.id, r.projetoId])).toEqual([['api', api.projetoId]]);
    expect(d.avisos).toContain(
      `O repositório em ${join(ws.raiz, 'api')} já está no workspace como api; para trocar o id, remova e adicione de novo.`,
    );
    // Uma gravação depois disso não junta as duas entradas na mesma pasta, e o próximo abrir funciona.
    await http
      .patch(`/workspaces/${ws.id}/repositorios/api`)
      .set(amb.auth)
      .send({ ordem: 3 })
      .expect(200);
    expect((await lerWs(ws.raiz)).repositorios.map((r) => r.id)).toEqual(['backend']);
    expect((await abrirWs(ws.raiz)).repositorios?.map((r) => r.id)).toEqual(['api']);
  });

  it('raiz debaixo de um arquivo dá 400', async () => {
    await writeFile(join(tmp, 'um arquivo'), 'x');
    const { body } = await http
      .post('/workspaces')
      .set(amb.auth)
      .send({ pasta: join(tmp, 'um arquivo', 'ws'), nome: 'X' })
      .expect(400);
    expect(body.mensagem).toMatch(/é um arquivo/);
  });
});
