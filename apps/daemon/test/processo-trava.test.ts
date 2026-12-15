import { AndamentoProcesso, SessaoDetalhe, TarefaDetalhe, type Pergunta } from '@bayeux/core';
import { FakeProvider, MSG_GITHUB_NEGADO, ROTEIRO_PADRAO, type PassoRoteiro, type Roteiros } from '@bayeux/providers';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../src/banco/banco';
import { tarefasProcesso } from '../src/banco/schema';
import { GitService } from '../src/git/git.service';
import { IssuesService } from '../src/git/issues.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { GithubFalso } from './github-falso';

/**
 * Trava de aprovação e porta única (v0.14, Task 5): com a trava ligada nada chega ao GitHub sem o sim do
 * usuário; o agente nunca faz push nem muda o GitHub por `gh`; o PR pode sair em rascunho.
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
  github.mutacoes = [];
  github.pedidos = [];
});

const REPO = 'dono/loja';

const ENTREGAR: PassoRoteiro[] = [
  { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'trabalhando' } },
  { tipo: 'escrever', naRaiz: true, arquivo: 'src/cupom.ts', texto: "export const MENSAGEM = 'Cupom vencido';\n" },
  { tipo: 'bayeux', nome: 'entregar_para_revisao', args: { resumo: 'O checkout mostra a mensagem de cupom vencido.' } },
];
const roteiro = (inicial: PassoRoteiro[]): Roteiros => ({ inicial, seguinte: ROTEIRO_PADRAO.seguinte });

const PROCESSO_RASCUNHO = `nome: Rascunho
passos:
  - codigo: { quem: equipe }
  - aprovacao: { quem: usuario, acao: aprovar-entrega }
  - publicar: { quem: bayeux, acao: publicar, rascunho: true }
`;

const PROCESSO_CONFERIR_DEPOIS = `nome: Confere depois de aprovar
passos:
  - codigo: { quem: equipe }
  - aprovacao: { quem: usuario, acao: aprovar-entrega }
  - conferir: { quem: usuario, acao: confirmar, texto: "Confira o checkout antes do PR." }
  - publicar: { quem: bayeux, acao: publicar }
`;

const processoComTrava = (trava: boolean, campos: string[] = []) => `nome: Trava ${trava ? 'ligada' : 'desligada'}
passos:
  - codigo: { quem: equipe${trava ? '' : ', trava: false'}${campos.length ? `, campos: [${campos.join(', ')}]` : ''} }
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

/** Projeto git com remoto bare e GitHub (falso) conectado; a tarefa vem do formulário ou de uma issue. */
async function montar(r: Roteiros, opcoes: { processo?: string; daIssue?: boolean } = {}) {
  const fake = new FakeProvider(r);
  const amb = await criarAmbiente({ provedor: fake });
  ambientes.push(amb);
  const http = request(amb.app.getHttpServer());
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
  if (opcoes.processo) await writeFile(join(pasta, '.bayeux', 'processo.yaml'), opcoes.processo);
  const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: pasta }).expect(200);
  const projetoId = body.projeto.id as string;
  await http.post('/github/token').set(amb.auth).send({ token: github.token }).expect(200);
  let tarefaId: string;
  if (opcoes.daIssue) {
    github.issues.push({ repo: REPO, number: 7, title: 'Cupom vencido sem mensagem', body: 'Nada acontece.', autor: 'gabriel', associacao: 'OWNER', labels: ['bug'] });
    await http.patch(`/projetos/${projetoId}/git`).set(amb.auth).send({ statusNaIssue: 'comentario' }).expect(200);
    const criadas = (await http.post(`/projetos/${projetoId}/github/issues/importar`).set(amb.auth).send({ issues: [{ repo: REPO, numero: 7 }] }).expect(201)).body as TarefaDetalhe[];
    tarefaId = criadas[0]!.tarefa.id;
  } else {
    const form = { titulo: 'Cupom vencido sem mensagem', locais: [], complexidade: 'media', detalhes: { tipo: 'bug', atual: 'Nada acontece', esperado: 'Mostra uma mensagem' } };
    const previa = (await http.post(`/projetos/${projetoId}/tarefas/prompt`).set(amb.auth).send(form).expect(200)).body;
    tarefaId = TarefaDetalhe.parse((await http.post(`/projetos/${projetoId}/tarefas`).set(amb.auth).send({ ...form, prompt: previa.prompt }).expect(201)).body).tarefa.id;
  }
  const rota = `/projetos/${projetoId}/tarefas/${tarefaId}`;
  return { amb, http, fake, pasta, remoto, projetoId, tarefaId, rota };
}

type Cenario = Awaited<ReturnType<typeof montar>>;

const andamento = async (c: Cenario) => AndamentoProcesso.parse((await c.http.get(`${c.rota}/processo`).set(c.amb.auth).expect(200)).body);
const sessao = async (c: Cenario) => SessaoDetalhe.parse((await c.http.get(`${c.rota}/sessao`).set(c.amb.auth).expect(200)).body);
const tarefa = async (c: Cenario) => TarefaDetalhe.parse((await c.http.get(c.rota).set(c.amb.auth).expect(200)).body).tarefa;
const estados = (a: AndamentoProcesso) => a.passos.map((p) => `${p.id}:${p.estado}`);
const iniciar = (c: Cenario) => c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({ equipe: 'agente-unico' }).expect(201);
const aprovacaoNoBanco = (c: Cenario) => c.amb.app.get<Banco>(BANCO).select().from(tarefasProcesso).where(eq(tarefasProcesso.tarefaId, c.tarefaId)).get()?.aprovacao ?? null;
const branchesNoRemoto = (c: Cenario) => execFileSync('git', ['for-each-ref', '--format=%(refname:short)', 'refs/heads'], { cwd: c.remoto, encoding: 'utf8' }).trim().split('\n');

async function perguntaPendente(c: Cenario, tipo: Pergunta['conteudo']['tipo']): Promise<Pergunta | undefined> {
  return (await sessao(c)).perguntas.find((p) => p.conteudo.tipo === tipo && p.estado === 'pendente');
}

const responder = (c: Cenario, perguntaId: string, corpo: Record<string, unknown>, status = 200) =>
  c.http.post(`${c.rota}/sessao/perguntas/${perguntaId}`).set(c.amb.auth).send(corpo).expect(status);
const aprovar = (c: Cenario, p: Pergunta, status = 200) => responder(c, p.id, { tipo: 'permissao', decisao: 'permitir', motivo: '' }, status);

describe('agente sem push nem gh que escreve (Foco 3)', () => {
  it('git push e gh api graphql com mutation dão aviso de negado, sem pergunta de permissão, e nada chega ao GitHub', async () => {
    const c = await montar(
      roteiro([
        { tipo: 'permissao', comando: 'git push origin HEAD' },
        { tipo: 'permissao', comando: "gh api graphql -f query='mutation{markPullRequestReadyForReview(input:{pullRequestId:\"x\"}){clientMutationId}}'" },
        ...ENTREGAR,
      ]),
    );
    github.pedidos = [];
    await iniciar(c);
    await esperar(() => perguntaPendente(c, 'entrega'));
    const s = await sessao(c);
    expect(s.perguntas.filter((p) => p.conteudo.tipo === 'permissao')).toEqual([]);
    const negadas = s.mensagens.filter((m) => m.conteudo.papel === 'ferramenta' && m.conteudo.erro && m.conteudo.saida === MSG_GITHUB_NEGADO);
    expect(negadas).toHaveLength(2);
    expect(github.pedidos.filter((p) => !p.startsWith('GET '))).toEqual([]);
    expect(github.prs).toEqual([]);
    // Processo padrão: push e gh negados sempre; commit e branch, só com processo.
    expect(c.fake.opcoesRecebidas.at(-1)?.negarGithub).toEqual({ comProcesso: false });
  });
});

describe('PR em rascunho só depois de aprovar', () => {
  it('o publicar com rascunho cria um PR draft no GitHub só depois do sim, e a aprovação é consumida', async () => {
    const c = await montar(roteiro(ENTREGAR), { processo: PROCESSO_RASCUNHO });
    await iniciar(c);
    expect(c.fake.opcoesRecebidas.at(-1)?.negarGithub).toEqual({ comProcesso: true });
    const entrega = await esperar(() => perguntaPendente(c, 'entrega'));
    expect(github.prs).toEqual([]);
    expect(branchesNoRemoto(c)).toEqual(['main']);
    await aprovar(c, entrega);
    expect(github.prs).toHaveLength(1);
    expect(github.prs[0]).toMatchObject({ draft: true, state: 'open' });
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'aprovacao:concluido', 'publicar:concluido']);
    expect(aprovacaoNoBanco(c)).toBeNull();
    // Com a aprovação usada, "Tentar de novo" não publica de novo sem outra aprovação.
    const pedidos = github.pedidos.length;
    const r = await c.http.post(`${c.rota}/git/publicar`).set(c.amb.auth).expect(409);
    expect(r.body.mensagem).toMatch(/aprovada antes de publicar/);
    expect(github.pedidos.slice(pedidos).filter((p) => !p.startsWith('GET '))).toEqual([]);
  });
});

describe('trava desligada no publicar', () => {
  it('publica sem pergunta e registra no histórico da tarefa e na conversa', async () => {
    const c = await montar(roteiro(ENTREGAR), {
      processo: `nome: Publica direto
passos:
  - codigo: { quem: equipe }
  - publicar: { quem: bayeux, acao: publicar, trava: false }
`,
    });
    await iniciar(c);
    await esperar(() => github.prs.length === 1);
    await esperar(async () => estados(await andamento(c)).join() === 'codigo:concluido,publicar:concluido');
    const s = await sessao(c);
    expect(s.perguntas.filter((p) => p.conteudo.tipo === 'entrega' || p.conteudo.tipo === 'github')).toEqual([]);
    const texto = 'Publicado sem aprovação (trava desligada no passo publicar).';
    expect(JSON.stringify(s.mensagens)).toContain(texto);
    expect((await c.http.get(c.rota).set(c.amb.auth).expect(200)).body.historico.map((h: { motivo?: string }) => h.motivo)).toContain(texto);
  });
});

describe('a aprovação vale para o que estava na prévia (Foco 1)', () => {
  it('arquivo escrito no worktree depois de aprovar → 409, nenhum push, e a pergunta da entrega volta', async () => {
    const c = await montar(roteiro(ENTREGAR), { processo: PROCESSO_CONFERIR_DEPOIS });
    await iniciar(c);
    const entrega = await esperar(() => perguntaPendente(c, 'entrega'));
    await aprovar(c, entrega);
    const aprovacao = JSON.parse(aprovacaoNoBanco(c)!) as { em: string; assinatura: string };
    expect(aprovacao.assinatura).toMatch(/\S/);
    const conferir = await esperar(() => perguntaPendente(c, 'ajuda'));
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'aprovacao:concluido', 'conferir:aguardando-usuario', 'publicar:pendente']);

    // Algo muda no worktree depois do sim.
    const pasta = (await tarefa(c)).pasta;
    const worktree = join(c.amb.dirBase, 'worktrees', c.projetoId, pasta.split('/').pop()!);
    const assinatura = async () => c.amb.app.get(GitService).assinaturaDoWorktree(await tarefa(c));
    expect(await assinatura()).toBe(aprovacao.assinatura);
    // Arquivo rastreado mudado (diff) e conteúdo de arquivo novo mudado mudam a assinatura; a pasta da tarefa não.
    await writeFile(join(worktree, pasta, 'nota.md'), 'Fora do commit.\n');
    expect(await assinatura()).toBe(aprovacao.assinatura);
    await writeFile(join(worktree, 'src', 'app.ts'), 'export const a = 2;\n');
    expect(await assinatura()).not.toBe(aprovacao.assinatura);
    await writeFile(join(worktree, 'src', 'app.ts'), 'export const a = 1;\n');
    expect(await assinatura()).toBe(aprovacao.assinatura);
    await writeFile(join(worktree, 'src', 'cupom.ts'), "export const MENSAGEM = 'Outra';\n");
    expect(await assinatura()).not.toBe(aprovacao.assinatura);
    await writeFile(join(worktree, 'src', 'cupom.ts'), "export const MENSAGEM = 'Cupom vencido';\n");
    await writeFile(join(worktree, 'src', 'depois.ts'), 'export const escondido = true;\n');
    const r = await responder(c, conferir.id, { tipo: 'ajuda', texto: 'Feito' }, 409);
    expect(r.body.mensagem).toBe('A entrega mudou depois da aprovação.');
    expect(github.prs).toEqual([]);
    expect(branchesNoRemoto(c)).toEqual(['main']);
    const devolta = await esperar(() => perguntaPendente(c, 'entrega'));
    expect(devolta.id).not.toBe(entrega.id);
    expect(devolta.conteudo.tipo === 'entrega' && devolta.conteudo.arquivos.map((a) => a.caminho)).toContain('src/depois.ts');
    expect((await tarefa(c)).status).toBe('para-revisar');
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'aprovacao:aguardando-usuario', 'conferir:pendente', 'publicar:pendente']);

    // Aprovar de novo vale para o worktree de agora: o PR sai.
    await aprovar(c, devolta);
    const conferir2 = await esperar(async () => {
      const p = await perguntaPendente(c, 'ajuda');
      return p && p.id !== conferir.id ? p : undefined;
    });
    await responder(c, conferir2.id, { tipo: 'ajuda', texto: 'Feito' });
    expect(github.prs).toHaveLength(1);
    expect(github.prs[0]!.draft).toBe(false);
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'aprovacao:concluido', 'conferir:concluido', 'publicar:concluido']);
  });
});

describe('comentário do status na issue pela porta', () => {
  const REVISANDO = 'Bayeux · T-001: **Revisando**';
  const revisar: PassoRoteiro[] = [{ tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'revisando' } }, { tipo: 'texto', texto: 'Revisando.' }];

  it('trava desligada no passo: o comentário sai sem pergunta e fica no histórico', async () => {
    const c = await montar(roteiro(revisar), { processo: processoComTrava(false), daIssue: true });
    await iniciar(c);
    await esperar(() => github.comentarios.some((x) => x.texto === REVISANDO));
    await c.amb.app.get(IssuesService).aguardar();
    const s = await sessao(c);
    expect(s.perguntas.filter((p) => p.conteudo.tipo === 'github')).toEqual([]);
    expect(JSON.stringify(s.mensagens)).toContain('sem aprovação (trava desligada no passo codigo)');
  });

  it('trava ligada: vira a pergunta github e o comentário só chega depois do sim', async () => {
    const c = await montar(roteiro(revisar), { processo: processoComTrava(true), daIssue: true });
    await iniciar(c);
    const pergunta = await esperar(async () => {
      const p = await perguntaPendente(c, 'github');
      return p?.conteudo.tipo === 'github' && p.conteudo.previa.includes('Revisando') ? p : undefined;
    });
    await c.amb.app.get(IssuesService).aguardar();
    expect(pergunta.conteudo).toMatchObject({ tipo: 'github', acao: 'comentario', alvo: `${REPO}#7` });
    expect(github.comentarios.some((x) => x.texto === REVISANDO)).toBe(false);
    // A pergunta do GitHub se responde como permissão (não pode ser lembrada).
    await responder(c, pergunta.id, { tipo: 'permissao', decisao: 'permitir-sempre', motivo: '' }, 400);
    await aprovar(c, pergunta);
    expect(github.comentarios.filter((x) => x.texto === REVISANDO)).toHaveLength(1);
  });
});

describe('atualizar_campos_issue', () => {
  it('campo em `campos` do passo passa direto; campo fora vira a pergunta github e só muda com o sim', async () => {
    const c = await montar(
      roteiro([
        { tipo: 'bayeux', nome: 'atualizar_campos_issue', args: { campos: { pontos: 3 } } },
        { tipo: 'bayeux', nome: 'atualizar_campos_issue', args: { campos: { prioridade: 'P1' } } },
        { tipo: 'texto', texto: 'Campos pedidos.' },
      ]),
      { processo: processoComTrava(true, ['pontos']) },
    );
    await iniciar(c);
    const pergunta = await esperar(() => perguntaPendente(c, 'github'));
    expect(pergunta.conteudo).toMatchObject({ tipo: 'github', acao: 'campos' });
    expect(pergunta.conteudo.tipo === 'github' && pergunta.conteudo.previa).toMatch(/prioridade/);
    let t = await tarefa(c);
    expect(t.campos.pontos).toBe(3);
    expect(t.campos.prioridade).toBeNull();
    const [direto, pedido] = c.fake.resultados.filter((r) => r.nome === 'atualizar_campos_issue');
    expect(direto!.erro).toBe(false);
    expect(pedido!.texto).toMatch(/aprovação do usuário/);
    await aprovar(c, pergunta);
    t = await tarefa(c);
    expect(t.campos.prioridade).toBe('P1');
  });
});
