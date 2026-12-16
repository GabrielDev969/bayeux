import { ConversaBay, ProjetoDetalhe, type AcaoBay } from '@bayeux/core';
import { FakeProvider } from '@bayeux/providers';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { EventosService } from '../src/eventos/eventos.service';
import { WorkspacesService } from '../src/workspaces/workspaces.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { git } from './workspace-ajudantes';

/** Ações de workspace e projeto do Bay (v0.15): criar workspace (com clone), adicionar repositório e abrir projeto. */

/**
 * Sem rede: `https://github.com/org/<nome>` clona do remoto bare local `<remotos>/<nome>.git` (como os de
 * `clone.test.ts`); sem ele, o clone falha como o do GitHub para um repositório que não existe.
 */
const falso = vi.hoisted(() => ({ remotos: '' }));
vi.mock('../src/git/repositorio', async (original) => {
  const m = await original<typeof import('../src/git/repositorio')>();
  return {
    ...m,
    clonar: (url: string, destino: string, env: NodeJS.ProcessEnv, p: never) => {
      const nome = /^https:\/\/github\.com\/org\/([^/]+?)(?:\.git)?$/.exec(url)?.[1];
      const remoto = nome ? join(falso.remotos, `${nome}.git`) : null;
      if (!remoto || !existsSync(remoto)) return Promise.reject(new m.ErroGit('Repositório não encontrado no GitHub.'));
      return m.clonar(remoto, destino, env, p);
    },
  };
});

let amb: Ambiente;
let fake: FakeProvider;
let http: ReturnType<typeof request>;
let tmp: string;
/** Estado de cada evento `bay.acao`, na hora em que saiu. */
let estados: AcaoBay['estado'][];

const link = (nome: string) => `https://github.com/org/${nome}`;
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Remoto bare com um commit (o "GitHub" do teste). */
async function remoto(nome: string): Promise<void> {
  const destino = join(falso.remotos, `${nome}.git`);
  const trabalho = join(tmp, `trab-${nome}`);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', destino]);
  await mkdir(trabalho, { recursive: true });
  git(trabalho, 'init', '-q', '-b', 'main');
  await writeFile(join(trabalho, 'app.ts'), 'export const a = 1;\n');
  git(trabalho, 'add', '-A');
  git(trabalho, 'commit', '-qm', 'inicial');
  git(trabalho, 'push', '-q', destino, 'main');
}

beforeEach(async () => {
  fake = new FakeProvider();
  amb = await criarAmbiente({ provedor: fake });
  http = request(amb.app.getHttpServer());
  tmp = await realpath(await mkdtemp(join(tmpdir(), 'bayeux bay ws ')));
  falso.remotos = join(tmp, 'github');
  await mkdir(falso.remotos);
  estados = [];
  amb.app.get(EventosService).ouvir((e) => {
    if (e.tipo === 'bay.acao') estados.push(e.acao.estado);
  });
});
afterEach(async () => {
  await amb.fechar();
  await rm(tmp, { recursive: true, force: true });
});

/** O Bay responde sempre com este bloco de ação. */
const responder = (tipo: string, dados: Record<string, unknown>, texto = 'Preparei.') => {
  fake.respostaResumo = () => `${texto}\n\n<acao tipo="${tipo}">${JSON.stringify(dados)}</acao>`;
};

async function conversar() {
  const conversa = ConversaBay.parse((await http.post('/bay/conversas').set(amb.auth).send({}).expect(201)).body);
  const base = `/bay/conversas/${conversa.id}`;
  const falar = async (texto: string) => ConversaBay.parse((await http.post(`${base}/mensagens`).set(amb.auth).send({ texto, porVoz: false }).expect(200)).body);
  const confirmar = (n: number) => http.post(`${base}/acoes/${n}/confirmar`).set(amb.auth);
  return { falar, confirmar };
}

const projetos = async () => (await http.get('/projetos').set(amb.auth).expect(200)).body as { id: string; nome: string; tipo: string; caminho: string }[];
const repositorios = async (id: string) => ProjetoDetalhe.parse((await http.get(`/projetos/${id}`).set(amb.auth).expect(200)).body).repositorios ?? [];

describe('Bay cria workspace', () => {
  it('o cartão lista a pasta e os repositórios; com o sim, cria e clona um por um, uma vez', async () => {
    for (const n of ['api', 'web', 'infra']) await remoto(n);
    const pasta = join(tmp, 'Painel Wave');
    responder('criar_workspace', { nome: 'Painel Wave', pasta, repositorios: [link('api'), `${link('web')}.git`, link('infra')] }, 'Monto o workspace.');
    const { falar, confirmar } = await conversar();

    const r = await falar('cria o workspace Painel Wave com api, web e infra');
    const acao = r.acoes[0]!;
    expect(acao).toMatchObject({ tipo: 'criar_workspace', estado: 'pendente', erros: [] });
    const texto = acao.detalhes.join('\n');
    expect(texto).toContain(pasta);
    for (const n of ['org/api', 'org/web', 'org/infra']) expect(texto).toContain(n);
    expect(r.mensagens.at(-1)!.texto).toMatch(new RegExp(`Crio o workspace Painel Wave em ${esc(pasta)} com 3 repositórios\\?$`));
    // Nada antes do sim.
    expect(existsSync(pasta)).toBe(false);

    const c = ConversaBay.parse((await confirmar(0).expect(200)).body);
    expect(c.acoes[0]).toMatchObject({ estado: 'feita', resultado: 'Workspace Painel Wave criado com 3 repositórios.' });
    expect(estados).toEqual(['rodando', 'feita']);
    const ws = (await projetos()).filter((p) => p.tipo === 'workspace');
    expect(ws).toHaveLength(1);
    expect(c.acoes[0]!.projetoId).toBe(ws[0]!.id);
    expect((await repositorios(ws[0]!.id)).map((x) => x.id).sort()).toEqual(['api', 'infra', 'web']);

    await confirmar(0).expect(409);
    expect((await projetos()).filter((p) => p.tipo === 'workspace')).toHaveLength(1);
  });

  it('um link que falha no clone não desfaz os outros: o cartão fica feito com o que falhou', async () => {
    for (const n of ['api', 'web']) await remoto(n);
    responder('criar_workspace', { nome: 'Painel Wave', pasta: join(tmp, 'Painel Wave'), repositorios: [link('api'), link('web'), link('infra')] });
    const { falar, confirmar } = await conversar();
    await falar('cria o workspace');

    const c = ConversaBay.parse((await confirmar(0).expect(200)).body);
    expect(c.acoes[0]!.estado).toBe('feita');
    expect(c.acoes[0]!.resultado).toMatch(/^Workspace Painel Wave criado; 2 de 3 clonados; org\/infra falhou: Repositório não encontrado no GitHub\.$/);
    const ws = (await projetos()).filter((p) => p.tipo === 'workspace');
    expect((await repositorios(ws[0]!.id)).map((x) => x.id).sort()).toEqual(['api', 'web']);

    await confirmar(0).expect(409);
    expect((await projetos()).filter((p) => p.tipo === 'workspace')).toHaveLength(1);
  });

  it('recusa no cartão a pasta dentro de um repositório git, com a mensagem da tela', async () => {
    const repo = join(tmp, 'repo');
    await mkdir(repo);
    git(repo, 'init', '-q', '-b', 'main');
    const pasta = join(repo, 'ws');
    responder('criar_workspace', { nome: 'X', pasta, repositorios: [] });
    const { falar, confirmar } = await conversar();
    const r = await falar('cria o workspace');
    expect(r.acoes[0]!.erros).toEqual([
      'A raiz do workspace não pode ficar dentro de um repositório git. Escolha uma pasta vazia ou nova fora dele.',
    ]);
    await confirmar(0).expect(400);
    expect(existsSync(pasta)).toBe(false);
  });

  it('recusa link fora do GitHub e pasta que já tem arquivos; sem links, cria o workspace vazio', async () => {
    const cheia = join(tmp, 'cheia');
    await mkdir(cheia);
    await writeFile(join(cheia, 'a.txt'), 'a');
    responder('criar_workspace', { nome: 'X', pasta: cheia, repositorios: ['https://gitlab.com/org/api'] });
    const { falar, confirmar } = await conversar();
    const r = await falar('cria o workspace');
    expect(r.acoes[0]!.erros.join(' ')).toMatch(/gitlab\.com\/org\/api.*GitHub/);
    expect(r.acoes[0]!.erros.join(' ')).toMatch(/não está vazia/);

    // Pasta só com o que o sistema põe sozinho conta como vazia.
    const vazio = join(tmp, 'vazio');
    await mkdir(vazio);
    await writeFile(join(vazio, '.DS_Store'), '');
    await writeFile(join(vazio, 'Thumbs.db'), '');
    responder('criar_workspace', { nome: 'Vazio', pasta: vazio, repositorios: [] });
    const v = await falar('cria o workspace vazio');
    expect(v.acoes[1]!.erros).toEqual([]);
    expect(v.mensagens.at(-1)!.texto).toMatch(new RegExp(`Crio o workspace Vazio em ${esc(vazio)} sem repositórios\\?$`));
    const c = ConversaBay.parse((await confirmar(1).expect(200)).body);
    expect(c.acoes[1]).toMatchObject({ estado: 'feita', resultado: 'Workspace Vazio criado, ainda sem repositórios.' });
  });
});

describe('Bay adiciona repositório', () => {
  async function workspace(): Promise<{ id: string; raiz: string }> {
    const raiz = join(tmp, 'Painel Wave');
    const { body } = await http.post('/workspaces').set(amb.auth).send({ pasta: raiz, nome: 'Painel Wave' }).expect(201);
    return { id: ProjetoDetalhe.parse(body).projeto.id, raiz };
  }

  it('por link: cartão, sim, clone; o mesmo repositório de novo é recusado no cartão', async () => {
    await remoto('api');
    const ws = await workspace();
    responder('adicionar_repositorio', { projeto: ws.id, link: link('api') });
    const { falar, confirmar } = await conversar();
    const r = await falar('adiciona o api');
    expect(r.acoes[0]).toMatchObject({ estado: 'pendente', erros: [], projetoId: ws.id });
    expect(r.mensagens.at(-1)!.texto).toMatch(/Adiciono org\/api ao workspace Painel Wave\?$/);
    expect(await repositorios(ws.id)).toEqual([]);

    const c = ConversaBay.parse((await confirmar(0).expect(200)).body);
    expect(c.acoes[0]).toMatchObject({ estado: 'feita', resultado: 'Adicionei org/api ao workspace Painel Wave.' });
    expect(estados).toEqual(['rodando', 'feita']);
    expect((await repositorios(ws.id)).map((x) => x.id)).toEqual(['api']);

    const de_novo = await falar('adiciona o api de novo');
    expect(de_novo.acoes[1]!.erros.join(' ')).toMatch(/já/);
  });

  it('por pasta local, e recusa id que não é workspace', async () => {
    const ws = await workspace();
    const local = join(tmp, 'Wave Front');
    await mkdir(local);
    git(local, 'init', '-q', '-b', 'main');
    responder('adicionar_repositorio', { projeto: ws.id, caminho: local, papel: 'frontend' });
    const { falar, confirmar } = await conversar();
    const r = await falar('adiciona a pasta');
    expect(r.acoes[0]!.erros).toEqual([]);
    const c = ConversaBay.parse((await confirmar(0).expect(200)).body);
    expect(c.acoes[0]!.estado).toBe('feita');
    const repos = await repositorios(ws.id);
    expect(repos.map((x) => [x.id, x.papel])).toEqual([['wave-front', 'frontend']]);

    const outro = join(amb.dirProjetos, 'solto');
    await mkdir(outro);
    const p = (await http.post('/projetos/abrir').set(amb.auth).send({ caminho: outro }).expect(200)).body.projeto.id as string;
    responder('adicionar_repositorio', { projeto: p, link: link('api') });
    const x = await falar('adiciona no solto');
    expect(x.acoes[1]!.erros.join(' ')).toMatch(/não é um workspace/);
  });
});

describe('Bay abre projeto', () => {
  it('abre uma pasta existente; de novo, diz que já está aberto sem duplicar', async () => {
    const pasta = join(amb.dirProjetos, 'loja');
    await mkdir(pasta);
    responder('abrir_projeto', { caminho: pasta });
    const { falar, confirmar } = await conversar();
    const r = await falar('abre a loja');
    // A pergunta mostra a pasta real, a mesma que a execução usa.
    expect(r.mensagens.at(-1)!.texto).toMatch(new RegExp(`Abro a pasta ${esc(await realpath(pasta))}\\?$`));
    expect(await projetos()).toHaveLength(0);
    const c = ConversaBay.parse((await confirmar(0).expect(200)).body);
    expect(c.acoes[0]).toMatchObject({ estado: 'feita', resultado: 'Abri o projeto loja.' });
    expect(await projetos()).toHaveLength(1);
    expect(c.acoes[0]!.projetoId).toBe((await projetos())[0]!.id);

    const de_novo = await falar('abre a loja');
    const c2 = ConversaBay.parse((await confirmar(1).expect(200)).body);
    expect(c2.acoes[1]).toMatchObject({ estado: 'feita', resultado: 'O projeto loja já está aberto no Bayeux.' });
    expect(de_novo.acoes[1]!.detalhes.join(' ')).toMatch(/Já está aberto no Bayeux/);
    expect(await projetos()).toHaveLength(1);
  });

  it('com "criar", cria a pasta só depois do sim', async () => {
    responder('abrir_projeto', { caminho: amb.dirProjetos, criar: { nome: 'novo' } });
    const { falar, confirmar } = await conversar();
    const r = await falar('cria o projeto novo');
    expect(r.acoes[0]!.erros).toEqual([]);
    expect(existsSync(join(amb.dirProjetos, 'novo'))).toBe(false);
    const c = ConversaBay.parse((await confirmar(0).expect(200)).body);
    expect(c.acoes[0]).toMatchObject({ estado: 'feita' });
    expect(c.acoes[0]!.resultado).toMatch(/^Criei e abri o projeto novo/);
    expect(existsSync(join(amb.dirProjetos, 'novo', '.bayeux'))).toBe(true);

    // A pasta já existe: o cartão vira "abrir" em vez de criar por cima.
    const de_novo = await falar('cria o projeto novo');
    expect(de_novo.acoes[1]!.erros).toEqual([]);
    expect(de_novo.acoes[1]!.detalhes[0]).toMatch(/já existe; vou abri-la/);
    const c2 = ConversaBay.parse((await confirmar(1).expect(200)).body);
    expect(c2.acoes[1]).toMatchObject({ estado: 'feita', resultado: 'O projeto novo já está aberto no Bayeux.' });
    expect(await projetos()).toHaveLength(1);
  });

  it('pelo campo: sem a pasta, o Bay pede no seletor; com a pasta escolhida, o cartão', async () => {
    const pasta = join(amb.dirProjetos, 'loja');
    await mkdir(pasta);
    const conversa = ConversaBay.parse((await http.post('/bay/conversas').set(amb.auth).send({}).expect(201)).body);
    const base = `/bay/conversas/${conversa.id}/mensagens`;
    const r = ConversaBay.parse((await http.post(base).set(amb.auth).send({ texto: 'abre a pasta', porVoz: false }).expect(200)).body);
    expect(r.mensagens.at(-1)!.campo).toEqual({ tipo: 'pasta', para: 'abrir_projeto', rotulo: 'Pasta do projeto' });
    const c = ConversaBay.parse(
      (await http.post(base).set(amb.auth).send({ texto: 'abre a pasta', porVoz: false, anexo: { tipo: 'pasta', valor: pasta } }).expect(200)).body,
    );
    expect(c.acoes[0]).toMatchObject({ tipo: 'abrir_projeto', estado: 'pendente', erros: [] });
    expect(await projetos()).toHaveLength(0);
  });

  it('pasta que não existe: erro no cartão e o campo de pasta', async () => {
    responder('abrir_projeto', { caminho: join(tmp, 'nao-existe') });
    const { falar } = await conversar();
    const r = await falar('abre o projeto');
    expect(r.acoes[0]!.erros.join(' ')).toMatch(/falta a pasta/);
    expect(r.mensagens.at(-1)!.campo).toEqual({ tipo: 'pasta', para: 'abrir_projeto', rotulo: 'Pasta do projeto' });
  });
});

describe('caminhos e links (rodada de correção 1)', () => {
  it('"~" vira a pasta do usuário; caminho relativo é recusado nas três ações', async () => {
    const nome = `bayeux-teste-nao-existe-${Date.now()}`;
    responder('criar_workspace', { nome: 'X', pasta: `~/${nome}`, repositorios: [] });
    const { falar } = await conversar();
    const r = await falar('cria o workspace');
    expect(r.acoes[0]!.detalhes[0]).toBe(`Pasta: ${join(homedir(), nome)} (nova)`);
    expect(r.acoes[0]!.erros.join(' ')).not.toMatch(/caminho completo/);
    expect(existsSync(join(homedir(), nome))).toBe(false);

    for (const [i, [tipo, dados]] of ([
      ['criar_workspace', { nome: 'X', pasta: '.', repositorios: [] }],
      ['criar_workspace', { nome: 'X', pasta: 'rel/x', repositorios: [] }],
      ['abrir_projeto', { caminho: '.' }],
      ['abrir_projeto', { caminho: 'rel/x', criar: { nome: 'y' } }],
    ] as const).entries()) {
      responder(tipo, dados);
      const x = await falar('de novo');
      expect(x.acoes[i + 1]!.erros.join(' ')).toContain('Use o caminho completo da pasta (ex.: /Users/…) ou escolha pelo campo.');
    }
    // No abrir_projeto, o campo de pasta aparece junto.
    expect((await falar('de novo')).mensagens.at(-1)!.campo).toMatchObject({ tipo: 'pasta', para: 'abrir_projeto' });

    const { id } = ProjetoDetalhe.parse((await http.post('/workspaces').set(amb.auth).send({ pasta: join(tmp, 'ws'), nome: 'W' }).expect(201)).body).projeto;
    responder('adicionar_repositorio', { projeto: id, caminho: 'rel/x' });
    const y = await falar('adiciona');
    expect(y.acoes.at(-1)!.erros.join(' ')).toContain('Use o caminho completo da pasta');
  });

  it('só link https do GitHub; a barra no fim é aceita', async () => {
    const { falar } = await conversar();
    const recusados = ['git@github.com:org/x.git', 'https://user:tok@github.com/org/x', 'file:///tmp/x', '/tmp/x'];
    for (const [i, l] of recusados.entries()) {
      responder('criar_workspace', { nome: 'X', pasta: join(tmp, 'ws'), repositorios: [l] });
      const r = await falar('cria');
      expect(r.acoes[i]!.erros).toEqual([`${l} não é um link de repositório do GitHub (https://github.com/dono/repo).`]);
    }
    await remoto('api');
    responder('criar_workspace', { nome: 'X', pasta: join(tmp, 'ws'), repositorios: [`${link('api')}/`] });
    const r = await falar('cria');
    expect(r.acoes[4]!.erros).toEqual([]);
    expect(r.acoes[4]!.dados['repositorios']).toEqual([link('api')]);
  });
});

describe('adicionar repositório: falhas (rodada de correção 1)', () => {
  async function workspace(): Promise<string> {
    const { body } = await http.post('/workspaces').set(amb.auth).send({ pasta: join(tmp, 'Painel Wave'), nome: 'Painel Wave' }).expect(201);
    return ProjetoDetalhe.parse(body).projeto.id;
  }

  it('o clone falha: o cartão fica "falhou" com o motivo', async () => {
    const id = await workspace();
    responder('adicionar_repositorio', { projeto: id, link: link('infra') });
    const { falar, confirmar } = await conversar();
    await falar('adiciona o infra');
    const c = ConversaBay.parse((await confirmar(0).expect(200)).body);
    expect(c.acoes[0]).toMatchObject({ estado: 'falhou', resultado: 'Repositório não encontrado no GitHub.' });
    expect(estados).toEqual(['rodando', 'falhou']);
  });

  it('clonou mas o papel falhou: feito, dizendo que o papel não foi definido', async () => {
    await remoto('api');
    const id = await workspace();
    vi.spyOn(amb.app.get(WorkspacesService), 'mudarRepositorio').mockRejectedValue(new BadRequestException({ mensagem: 'Papel recusado.' }));
    responder('adicionar_repositorio', { projeto: id, link: link('api'), papel: 'backend' });
    const { falar, confirmar } = await conversar();
    await falar('adiciona o api');
    const c = ConversaBay.parse((await confirmar(0).expect(200)).body);
    expect(c.acoes[0]).toMatchObject({ estado: 'feita', resultado: 'org/api adicionado; o papel não foi definido: Papel recusado.' });
    expect((await repositorios(id)).map((x) => x.id)).toEqual(['api']);
  });

  it('o fim do clone chega com outro id: não fica esperando para sempre', async () => {
    const id = await workspace();
    const ws = amb.app.get(WorkspacesService);
    vi.spyOn(ws, 'adicionarPorUrl').mockImplementation((wsId) => {
      setTimeout(() => amb.app.get(EventosService).emitir({ tipo: 'workspace.clone', workspaceId: wsId, repoId: 'api-2', estado: 'concluido' }), 20);
      return Promise.resolve({ repoId: 'api' });
    });
    responder('adicionar_repositorio', { projeto: id, link: link('api') });
    const { falar, confirmar } = await conversar();
    await falar('adiciona o api');
    const c = ConversaBay.parse((await confirmar(0).expect(200)).body);
    expect(c.acoes[0]).toMatchObject({ estado: 'feita', resultado: 'Adicionei org/api ao workspace Painel Wave.' });
  });
});
