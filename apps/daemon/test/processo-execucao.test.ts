import { AndamentoProcesso, SessaoDetalhe, TarefaDetalhe, type Evento, type Pergunta } from '@bayeux/core';
import { FakeProvider, ROTEIRO_EQUIPE, ROTEIRO_PADRAO, type PassoRoteiro, type Roteiros } from '@bayeux/providers';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EventosService } from '../src/eventos/eventos.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { GithubFalso } from './github-falso';

/**
 * Execução do processo de entrega (v0.14, Task 4): o passo `equipe` roda o orquestrador de hoje, o
 * `aprovar-entrega` é a pergunta de hoje e o `publicar` é o PR de hoje. O processo padrão é o fluxo da v0.13.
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
const status = async (c: Cenario) => TarefaDetalhe.parse((await c.http.get(c.rota).set(c.amb.auth).expect(200)).body).tarefa.status;
const sessao = async (c: Cenario) => SessaoDetalhe.parse((await c.http.get(`${c.rota}/sessao`).set(c.amb.auth).expect(200)).body);
const estados = (a: AndamentoProcesso) => a.passos.map((p) => `${p.id}:${p.estado}`);
const orquestracao = async (c: Cenario) => (await c.http.get(`${c.rota}/orquestracao`).set(c.amb.auth).expect(200)).body as { estado: string; rodadas: unknown[] };

async function perguntaPendente(c: Cenario, tipo: Pergunta['conteudo']['tipo']): Promise<Pergunta | undefined> {
  return (await sessao(c)).perguntas.find((p) => p.conteudo.tipo === tipo && p.estado === 'pendente');
}

const responder = (c: Cenario, perguntaId: string, corpo: Record<string, unknown>) =>
  c.http.post(`${c.rota}/sessao/perguntas/${perguntaId}`).set(c.amb.auth).send(corpo).expect(200);

/** Conteúdo do arquivo na branch do PR, no remoto (o que o PR leva). */
const noPr = (c: Cenario, branch: string, arquivo: string) => execFileSync('git', ['show', `${branch}:${arquivo}`], { cwd: c.remoto, encoding: 'utf8' });

describe('execução do processo de entrega (Task 4)', () => {
  it('(a) processo padrão: equipe entrega → aprovar → PR, com todos os passos concluídos', async () => {
    const c = await montar(ROTEIRO_DIRETO);
    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({}).expect(201);
    expect((await andamento(c)).padrao).toBe(true);
    await esperar(async () => (await orquestracao(c)).estado === 'concluida');
    expect(await status(c)).toBe('para-revisar');
    const entrega = await esperar(() => perguntaPendente(c, 'entrega'));
    expect(github.prs).toHaveLength(0);
    await responder(c, entrega.id, { tipo: 'permissao', decisao: 'permitir', motivo: '' });
    expect(github.prs).toHaveLength(1);
    expect(await status(c)).toBe('pronto');
    expect(JSON.stringify((await sessao(c)).mensagens)).toMatch(/Entrega aprovada\. Commit/);
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'aprovacao:concluido', 'publicar:concluido']);
    // Toda entrega deixa a cópia estruturada.
    const pasta = TarefaDetalhe.parse((await c.http.get(c.rota).set(c.amb.auth).expect(200)).body).tarefa.pasta;
    const worktree = join(c.amb.dirBase, 'worktrees', c.projetoId, pasta.split('/').pop()!);
    const json = JSON.parse(await readFile(join(worktree, pasta, 'entrega.json'), 'utf8')) as { resumo: string; arquivos: unknown[] };
    expect(json.resumo).toMatch(/Este cupom venceu/);
    expect(Array.isArray(json.arquivos)).toBe(true);
  });

  it('(b) codigo → confirmar → aprovacao → publicar: a entrega não vira pergunta antes do confirmar, e não há PR antes de aprovar', async () => {
    const c = await montar(ROTEIRO_DIRETO, PROCESSO_COM_CONFIRMAR);
    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({}).expect(201);
    const confirmar = await esperar(() => perguntaPendente(c, 'ajuda'));
    expect(confirmar.conteudo.tipo === 'ajuda' && confirmar.conteudo.texto).toMatch(/Abra o app e confira o checkout/);
    expect(confirmar.conteudo.tipo === 'ajuda' && confirmar.conteudo.opcoes.map((o) => o.rotulo)).toEqual(['Feito', 'Voltar ao passo codigo']);
    expect(await perguntaPendente(c, 'entrega')).toBeUndefined();
    expect(await status(c)).toBe('aguardando');
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'confirmar:aguardando-usuario', 'aprovacao:pendente', 'publicar:pendente']);
    // A ferramenta respondeu ao agente que a entrega ficou gravada.
    expect(c.fake.resultados.find((r) => r.nome === 'entregar_para_revisao')?.texto).toBe('Entrega gravada; o processo segue para o passo confirmar.');
    expect(github.prs).toHaveLength(0);

    await responder(c, confirmar.id, { tipo: 'ajuda', texto: 'Feito' });
    const entrega = await esperar(() => perguntaPendente(c, 'entrega'));
    expect(await status(c)).toBe('para-revisar');
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'confirmar:concluido', 'aprovacao:aguardando-usuario', 'publicar:pendente']);
    expect(github.prs).toHaveLength(0);

    await responder(c, entrega.id, { tipo: 'permissao', decisao: 'permitir', motivo: '' });
    expect(github.prs).toHaveLength(1);
    expect(await status(c)).toBe('pronto');
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'confirmar:concluido', 'aprovacao:concluido', 'publicar:concluido']);
  });

  it('(c) pedir ajustes em (b) volta ao codigo, e o PR só sai depois da 2ª aprovação, com a 2ª entrega', async () => {
    const c = await montar(ROTEIRO_DIRETO, PROCESSO_COM_CONFIRMAR);
    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({}).expect(201);
    const confirmar1 = await esperar(() => perguntaPendente(c, 'ajuda'));
    await responder(c, confirmar1.id, { tipo: 'ajuda', texto: 'Feito' });
    const entrega1 = await esperar(() => perguntaPendente(c, 'entrega'));
    await responder(c, entrega1.id, { tipo: 'permissao', decisao: 'negar', motivo: 'Use a frase completa.' });
    expect(github.prs).toHaveLength(0);
    const a = await andamento(c);
    expect(estados(a)).toEqual(['codigo:rodando', 'confirmar:pendente', 'aprovacao:pendente', 'publicar:pendente']);
    expect(a.passos[0]!.rodadas).toBe(2);

    // A equipe refaz (rodada 2 da execução) e o processo volta a pedir a confirmação.
    const confirmar2 = await esperar(async () => {
      const p = await perguntaPendente(c, 'ajuda');
      return p && p.id !== confirmar1.id ? p : undefined;
    }, 15000);
    expect(github.prs).toHaveLength(0);
    await responder(c, confirmar2.id, { tipo: 'ajuda', texto: 'Feito' });
    const entrega2 = await esperar(async () => {
      const p = await perguntaPendente(c, 'entrega');
      return p && p.id !== entrega1.id ? p : undefined;
    });
    expect(github.prs).toHaveLength(0);
    await responder(c, entrega2.id, { tipo: 'permissao', decisao: 'permitir', motivo: '' });
    expect(github.prs).toHaveLength(1);
    expect(noPr(c, github.prs[0]!.head, 'src/cupom-vencido.ts')).toContain('Este cupom venceu.');
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'confirmar:concluido', 'aprovacao:concluido', 'publicar:concluido']);
  });

  it('(d) agente único segue o processo padrão igual a hoje', async () => {
    const roteiro: Roteiros = {
      inicial: [
        { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'trabalhando' } },
        { tipo: 'escrever', naRaiz: true, arquivo: 'src/cupom.ts', texto: "export const MENSAGEM = 'Cupom vencido';\n" },
        { tipo: 'bayeux', nome: 'entregar_para_revisao', args: { resumo: 'O checkout mostra a mensagem de cupom vencido.' } },
      ],
      seguinte: ROTEIRO_PADRAO.seguinte,
    };
    const c = await montar(roteiro);
    const r = (await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({ equipe: 'agente-unico' }).expect(201)).body as { orquestracao: unknown };
    expect(r.orquestracao).toBeNull();
    const entrega = await esperar(() => perguntaPendente(c, 'entrega'));
    expect(await status(c)).toBe('para-revisar');
    await responder(c, entrega.id, { tipo: 'permissao', decisao: 'permitir', motivo: '' });
    expect(github.prs).toHaveLength(1);
    expect(await status(c)).toBe('pronto');
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'aprovacao:concluido', 'publicar:concluido']);
  });
});
