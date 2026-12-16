import { ConversaBay, ListaQuadros, TarefaDetalhe, type QuadroBoard } from '@bayeux/core';
import { FakeProvider } from '@bayeux/providers';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { QuadrosService } from '../src/quadros/quadros.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { boardDoPainel, GithubFalso } from './github-falso';
import { FORM_TAREFA, git, montarWorkspace } from './workspace-ajudantes';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const github = new GithubFalso();
let amb: Ambiente;
let fake: FakeProvider;
let http: ReturnType<typeof request>;
let projetoId: string;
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
  boardDoPainel(github);
  fake = new FakeProvider();
  amb = await criarAmbiente({ provedor: fake });
  http = request(amb.app.getHttpServer());
  const dir = join(amb.dirProjetos, 'painel');
  await mkdir(dir);
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'bayeux.github', REPO);
  projetoId = (await http.post('/projetos/abrir').set(amb.auth).send({ caminho: dir }).expect(200)).body.projeto.id;
  await http.post('/github/token').set(amb.auth).send({ token: github.token }).expect(200);
});
afterEach(async () => {
  await amb.fechar();
});

async function ligar(id = projetoId): Promise<QuadroBoard> {
  const quadros = async () => {
    await amb.app.get(QuadrosService).aguardar();
    return ListaQuadros.parse((await http.get(`/projetos/${id}/quadros`).set(amb.auth).expect(200)).body).quadros;
  };
  await http.post(`/projetos/${id}/board`).set(amb.auth).send({ link: LINK }).expect(201);
  const q = (await quadros()).find((x) => x.tipo === 'github')!;
  const proposta = (await http.get(`/projetos/${id}/board/${q.id}/proposta`).set(amb.auth).expect(200)).body;
  await http.put(`/projetos/${id}/board/${q.id}/configuracao`).set(amb.auth).send(proposta).expect(200);
  return (await quadros()).find((x) => x.tipo === 'github')!;
}

async function novaTarefa(id: string, extra: Record<string, unknown> = {}) {
  const form = { ...FORM_TAREFA, locais: [] };
  const previa = (await http.post(`/projetos/${id}/tarefas/prompt`).set(amb.auth).send(form).expect(200)).body;
  const { body } = await http.post(`/projetos/${id}/tarefas`).set(amb.auth).send({ ...form, prompt: previa.prompt, ...extra }).expect(201);
  return TarefaDetalhe.parse(body).tarefa;
}

async function conversar() {
  const conversa = ConversaBay.parse((await http.post('/bay/conversas').set(amb.auth).send({}).expect(201)).body);
  const base = `/bay/conversas/${conversa.id}`;
  const falar = async (texto: string) => ConversaBay.parse((await http.post(`${base}/mensagens`).set(amb.auth).send({ texto, porVoz: false }).expect(200)).body);
  const confirmar = async (n: number) => ConversaBay.parse((await http.post(`${base}/acoes/${n}/confirmar`).set(amb.auth)).body);
  return { falar, confirmar, base };
}
const issuesDe = (repo: string) => github.issues.filter((i) => i.repo === repo);

describe('Bay envia a tarefa ao GitHub', () => {
  it('o cartão traz a prévia e nada é criado antes de confirmar; confirmar cria a issue e a liga', async () => {
    await ligar();
    const t = await novaTarefa(projetoId, { campos: { labels: ['bug'], prioridade: 'P1', tamanho: 'M', pontos: 3, inicio: null, entrega: null, tipoNoBoard: null } });
    const { falar, confirmar } = await conversar();

    const r = await falar(`Bay, envia a ${t.codigo} da painel ao GitHub`);
    const acao = r.acoes[0]!;
    expect(acao).toMatchObject({ tipo: 'enviar_tarefa_github', estado: 'pendente', erros: [], projetoId, tarefaId: t.id });
    const texto = acao.detalhes.join('\n');
    expect(texto).toContain(REPO);
    expect(texto).toMatch(/Board: /);
    expect(texto).toMatch(/Coluna: /);
    expect(texto).toMatch(/P1/);
    // O corpo que vai ao GitHub aparece no cartão (até 600 caracteres) e inteiro em dados.envio.
    const corpo = (acao.dados['envio'] as { issues: { corpo: string }[] }).issues[0]!.corpo;
    expect(corpo.length).toBeGreaterThan(0);
    expect(texto).toContain(`Corpo: ${corpo.length > 600 ? `${corpo.slice(0, 600)}… (${corpo.length} caracteres)` : corpo}`);
    expect(github.issues).toHaveLength(0);
    expect(github.mutacoes.filter((m) => m.nome === 'addProjectV2ItemById')).toHaveLength(0);

    const c = await confirmar(0);
    expect(c.acoes[0]!.estado).toBe('feita');
    expect(c.acoes[0]!.resultado).toContain(`${REPO}#`);
    expect(issuesDe(REPO)).toHaveLength(1);
    const det = TarefaDetalhe.parse((await http.get(`/projetos/${projetoId}/tarefas/${t.id}`).set(amb.auth).expect(200)).body);
    expect(det.tarefa.issues.map((i) => i.repo)).toEqual([REPO]);
  });

  it('a tarefa mudou depois do cartão: recusa e pede um cartão novo, sem criar nada', async () => {
    await ligar();
    const t = await novaTarefa(projetoId, { campos: { labels: [], prioridade: null, tamanho: null, pontos: 3, inicio: null, entrega: null, tipoNoBoard: null } });
    const { falar, confirmar } = await conversar();
    await falar(`envia a ${t.codigo} da painel ao GitHub`);
    await http.patch(`/projetos/${projetoId}/tarefas/${t.id}/campos`).set(amb.auth).send({ labels: [], prioridade: null, tamanho: null, pontos: 8, inicio: null, entrega: null, tipoNoBoard: null }).expect(200);
    const c = await confirmar(0);
    expect(c.acoes[0]!.estado).toBe('falhou');
    expect(c.acoes[0]!.resultado).toMatch(/mudou.*novo cartão/i);
    expect(github.issues).toHaveLength(0);
  });

  it('sem board ligado o cartão já nasce com o erro', async () => {
    const t = await novaTarefa(projetoId);
    const { falar } = await conversar();
    const r = await falar(`envia a ${t.codigo} da painel ao GitHub`);
    expect(r.acoes[0]!.erros.join(' ')).toMatch(/board/i);
  });

  it('falha no meio aparece no resultado; um novo cartão cria só o que falta', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'bayeux bay '));
    try {
      const ws = await montarWorkspace(http, amb, tmp);
      git(ws.api, 'config', 'bayeux.github', BACK);
      git(ws.web, 'config', 'bayeux.github', FRONT);
      await ligar(ws.id);
      const t = await novaTarefa(ws.id, { campos: { labels: ['bug'], prioridade: null, tamanho: null, pontos: null, inicio: null, entrega: null, tipoNoBoard: null }, repositorios: ws.repos.map((x) => x.id) });
      const { falar, confirmar } = await conversar();

      github.falharCriarIssueEm = FRONT;
      const r1 = await falar(`envia a ${t.codigo} da Painel Wave ao GitHub`);
      expect(r1.acoes[0]!.erros).toEqual([]);
      const c1 = await confirmar(0);
      expect(c1.acoes[0]!.resultado).toContain(`${BACK}#`);
      expect(c1.acoes[0]!.resultado).toMatch(new RegExp(`faltou.*${FRONT}`, 'i'));
      expect(issuesDe(BACK)).toHaveLength(1);
      expect(issuesDe(FRONT)).toHaveLength(0);

      github.falharCriarIssueEm = null;
      const r2 = await falar(`envia a ${t.codigo} da Painel Wave ao GitHub`);
      const n = r2.acoes.length - 1;
      expect(r2.acoes[n]).toMatchObject({ tipo: 'enviar_tarefa_github', estado: 'pendente', erros: [] });
      const c2 = await confirmar(n);
      expect(c2.acoes[n]!.estado).toBe('feita');
      expect(issuesDe(BACK)).toHaveLength(1);
      expect(issuesDe(FRONT)).toHaveLength(1);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it('depois de criar_tarefa num projeto com board, o Bay oferece o envio (só no texto de sistema)', async () => {
    await ligar();
    const { falar } = await conversar();
    await falar('olá');
    const sistema = fake.resumos.at(-1)!.sistema;
    expect(sistema).toMatch(/enviar_tarefa_github/);
    expect(sistema).toMatch(/depois de criar uma tarefa.*ofere[cç]a/i);
    expect(github.issues).toHaveLength(0);
  });

  it('um envio vindo da IA é ignorado: o que vai ao GitHub é a prévia do daemon', async () => {
    await ligar();
    const t = await novaTarefa(projetoId);
    const falso = { issues: [{ repoId: '', repo: REPO, titulo: 'HACK', corpo: 'HACK', labels: [], responsaveis: [], milestone: null, pontos: null }], raiz: null, quadroId: crypto.randomUUID(), colunaId: crypto.randomUUID() };
    fake.respostaResumo = () => `<acao tipo="enviar_tarefa_github">${JSON.stringify({ projeto: projetoId, tarefa: t.codigo, envio: falso })}</acao>`;
    const { falar, confirmar } = await conversar();
    const r = await falar('manda');
    expect(r.acoes[0]!.erros).toEqual([]);
    expect(JSON.stringify(r.acoes[0]!.dados)).not.toContain('HACK');
    await confirmar(0);
    expect(issuesDe(REPO)).toHaveLength(1);
    expect(JSON.stringify(github.issues)).not.toContain('HACK');
  });

  it('o envio da IA também sai do cartão com erro', async () => {
    fake.respostaResumo = () => `<acao tipo="enviar_tarefa_github">${JSON.stringify({ projeto: projetoId, tarefa: 'T-099', envio: { issues: [], raiz: null, quadroId: 'x', colunaId: 'y' } })}</acao>`;
    const { falar } = await conversar();
    const r = await falar('manda');
    expect(r.acoes[0]!.erros.length).toBeGreaterThan(0);
    expect(r.acoes[0]!.dados).not.toHaveProperty('envio');
  });

  it('confirmar duas vezes: a segunda dá 409 e só uma issue é criada', async () => {
    await ligar();
    const t = await novaTarefa(projetoId);
    const { falar, base } = await conversar();
    await falar(`envia a ${t.codigo} da painel ao GitHub`);
    const [a, b] = await Promise.all([
      http.post(`${base}/acoes/0/confirmar`).set(amb.auth),
      http.post(`${base}/acoes/0/confirmar`).set(amb.auth),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(issuesDe(REPO)).toHaveLength(1);
  });

  it('corpo longo: o cartão corta em 600 caracteres sem partir emoji e diz o tamanho', async () => {
    github.modelos = [{ repo: REPO, arquivo: 'bug.md', conteudo: `---\nname: Bug report\nlabels: bug\n---\n${'😀'.repeat(700)}\n` }];
    await ligar();
    const t = await novaTarefa(projetoId);
    const { falar } = await conversar();
    const r = await falar(`envia a ${t.codigo} da painel ao GitHub`);
    const corpo = (r.acoes[0]!.dados['envio'] as { issues: { corpo: string }[] }).issues[0]!.corpo;
    const total = Array.from(corpo).length;
    expect(total).toBeGreaterThan(700);
    const linha = r.acoes[0]!.detalhes.find((d) => d.startsWith('Corpo: '))!;
    expect(linha.endsWith(`… (${total} caracteres)`)).toBe(true);
    expect(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(linha)).toBe(false);
    expect(Array.from(linha).length).toBe(Array.from(`Corpo: ${'x'.repeat(600)}… (${total} caracteres)`).length);
  });
});
