import { AndamentoProcesso, SessaoDetalhe, TarefaDetalhe, type Evento, type Pergunta } from '@bayeux/core';
import { FakeProvider, ROTEIRO_EQUIPE, type PassoRoteiro, type Roteiros } from '@bayeux/providers';
import { execFileSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EventosService } from '../src/eventos/eventos.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { GithubFalso } from './github-falso';

/**
 * Ações do usuário sobre os passos (v0.14, Task 9): Feito, Pular e Continuar, também sem a pergunta viva.
 */

const github = new GithubFalso();
const ambientes: Ambiente[] = [];

beforeAll(async () => {
  await github.iniciar();
  process.env.BAYEUX_GITHUB_API = github.url;
  process.env.BAYEUX_TELEGRAM_API = github.url;
  process.env.BAYEUX_GITHUB_INTERVALO_MS = '20';
  process.env.BAYEUX_CI_INTERVALO_MS = '0';
});
afterAll(async () => {
  await github.parar();
  for (const k of ['BAYEUX_GITHUB_API', 'BAYEUX_TELEGRAM_API', 'BAYEUX_GITHUB_INTERVALO_MS', 'BAYEUX_CI_INTERVALO_MS']) delete process.env[k];
});
afterEach(async () => {
  while (ambientes.length) await ambientes.pop()!.fechar();
  github.prs = [];
  github.issues = [];
  github.comentarios = [];
});

const REPO = 'dono/loja';

const etapaLeitura = (status: string, arquivo: string, extra: Record<string, unknown> = {}): PassoRoteiro[] => [
  { tipo: 'bayeux', nome: 'atualizar_status', args: { status } },
  { tipo: 'bayeux', nome: 'concluir_etapa', args: { arquivo, conteudo: `# ${arquivo}\n`, ...extra } },
];

/** Equipe padrão em que a revisão aprova de primeira; a 2ª rodada da execução escreve "Este cupom venceu." (Foco 2). */
const ROTEIRO_DIRETO: Roteiros = {
  ...ROTEIRO_EQUIPE,
  porEtapa: { ...ROTEIRO_EQUIPE.porEtapa, revisao: [etapaLeitura('revisando', 'revisao.md', { resultado: 'aprovado' })] },
};

const PROCESSO_COM_CONFIRMAR = `nome: Com confirmação
passos:
  - codigo: { quem: equipe }
  - confirmar: { quem: usuario, acao: confirmar, texto: "Abra o app e confira o checkout." }
  - aprovacao: { quem: usuario, acao: aprovar-entrega }
  - publicar: { quem: bayeux, acao: publicar }
`;

async function esperar<T>(achar: () => T | undefined | false | Promise<T | undefined | false>, ms = 10000): Promise<T> {
  const inicio = Date.now();
  for (;;) {
    const r = await achar();
    if (r) return r;
    if (Date.now() - inicio > ms) throw new Error('tempo esgotado');
    await new Promise((ok) => setTimeout(ok, 20));
  }
}

const gitEm =
  (pasta: string) =>
  (...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: pasta, stdio: 'pipe', encoding: 'utf8' });

/** Projeto git com remoto bare, GitHub (falso) conectado e, se vier, o `processo.yaml`. */
async function montar(roteiro: Roteiros, processo?: string) {
  const fake = new FakeProvider(roteiro);
  const amb = await criarAmbiente({ provedor: fake });
  return montarEm(amb, fake, processo);
}

async function montarEm(amb: Ambiente, fake: FakeProvider, processo?: string) {
  ambientes.push(amb);
  const http = request(amb.app.getHttpServer());
  const eventos: Evento[] = [];
  amb.app.get(EventosService).ouvir((e) => eventos.push(e));
  const remoto = join(amb.dirProjetos, 'remoto.git');
  const pasta = join(amb.dirProjetos, 'loja');
  await mkdir(join(pasta, 'src'), { recursive: true });
  await mkdir(join(pasta, '.bayeux', 'grafo'), { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remoto]);
  const git = gitEm(pasta);
  git('init', '-q', '-b', 'main');
  await writeFile(join(pasta, 'AGENTS.md'), '# Loja\n');
  await writeFile(join(pasta, '.bayeux', 'grafo', 'indice.md'), '# Grafo\n');
  await writeFile(join(pasta, 'src', 'app.ts'), 'export const a = 1;\n');
  git('add', '-A');
  git('commit', '-qm', 'inicial');
  git('remote', 'add', 'origin', remoto);
  git('push', '-q', 'origin', 'main');
  git('remote', 'set-head', 'origin', 'main');
  git('config', 'bayeux.github', REPO);
  github.shaDaBranch = (branch) => execFileSync('git', ['rev-parse', `refs/heads/${branch}`], { cwd: remoto, encoding: 'utf8' }).trim();
  if (processo) await writeFile(join(pasta, '.bayeux', 'processo.yaml'), processo);
  const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: pasta }).expect(200);
  const projetoId = body.projeto.id as string;
  await http.post('/github/token').set(amb.auth).send({ token: github.token }).expect(200);
  const form = { titulo: 'Cupom vencido sem mensagem', locais: [], complexidade: 'media', detalhes: { tipo: 'bug', atual: 'Nada acontece', esperado: 'Mostra uma mensagem' } };
  const previa = (await http.post(`/projetos/${projetoId}/tarefas/prompt`).set(amb.auth).send(form).expect(200)).body;
  const t = TarefaDetalhe.parse((await http.post(`/projetos/${projetoId}/tarefas`).set(amb.auth).send({ ...form, prompt: previa.prompt }).expect(201)).body);
  const rota = `/projetos/${projetoId}/tarefas/${t.tarefa.id}`;
  return { amb, http, eventos, fake, pasta, remoto, projetoId, tarefaId: t.tarefa.id, rota };
}

type Cenario = Awaited<ReturnType<typeof montar>>;

const andamento = async (c: Cenario) => AndamentoProcesso.parse((await c.http.get(`${c.rota}/processo`).set(c.amb.auth).expect(200)).body);
const sessao = async (c: Cenario) => SessaoDetalhe.parse((await c.http.get(`${c.rota}/sessao`).set(c.amb.auth).expect(200)).body);
const estados = (a: AndamentoProcesso) => a.passos.map((p) => `${p.id}:${p.estado}`);

async function perguntaPendente(c: Cenario, tipo: Pergunta['conteudo']['tipo']): Promise<Pergunta | undefined> {
  return (await sessao(c)).perguntas.find((p) => p.conteudo.tipo === tipo && p.estado === 'pendente');
}


describe('ações dos passos pela tela (Task 9)', () => {
  const passo = (c: Cenario, id: string, acao: string) => c.http.post(`${c.rota}/processo/passos/${id}/${acao}`).set(c.amb.auth);

  it('Feito conclui o confirmar sem passar pela pergunta e fecha a pergunta; repetir é 409', async () => {
    const c = await montar(ROTEIRO_DIRETO, PROCESSO_COM_CONFIRMAR);
    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({}).expect(201);
    const confirmar = await esperar(() => perguntaPendente(c, 'ajuda'));
    await passo(c, 'inexistente', 'feito').expect(404);
    await passo(c, 'codigo', 'feito').expect(409);
    await passo(c, 'confirmar', 'feito').expect(201);
    const depois = (await sessao(c)).perguntas.find((p) => p.id === confirmar.id)!;
    expect(depois.estado).toBe('respondida');
    await esperar(() => perguntaPendente(c, 'entrega'));
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'confirmar:concluido', 'aprovacao:aguardando-usuario', 'publicar:pendente']);
    await passo(c, 'confirmar', 'feito').expect(409);
  });

  it('Pular o confirmar segue o processo; aprovar-entrega nunca se pula; Continuar sem falha é 409', async () => {
    const c = await montar(ROTEIRO_DIRETO, PROCESSO_COM_CONFIRMAR);
    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({}).expect(201);
    await esperar(() => perguntaPendente(c, 'ajuda'));
    await passo(c, 'confirmar', 'continuar').expect(409);
    await passo(c, 'confirmar', 'pular').expect(201);
    await esperar(() => perguntaPendente(c, 'entrega'));
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'confirmar:pulado', 'aprovacao:aguardando-usuario', 'publicar:pendente']);
    await passo(c, 'aprovacao', 'pular').expect(409);
  });

  it('Continuar no publicar que falhou publica pela porta', async () => {
    const c = await montar(ROTEIRO_DIRETO);
    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({}).expect(201);
    const entrega = await esperar(() => perguntaPendente(c, 'entrega'));
    const gancho = join(c.remoto, 'hooks', 'pre-receive');
    await writeFile(gancho, '#!/bin/sh\necho recusado >&2\nexit 1\n', { mode: 0o755 });
    await c.http.post(`${c.rota}/sessao/perguntas/${entrega.id}`).set(c.amb.auth).send({ tipo: 'permissao', decisao: 'permitir', motivo: '' });
    await esperar(async () => (await andamento(c)).passos.find((p) => p.id === 'publicar')?.estado === 'falhou');
    await rm(gancho);
    await passo(c, 'publicar', 'continuar').expect(201);
    expect(github.prs).toHaveLength(1);
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'aprovacao:concluido', 'publicar:concluido']);
  });
});
