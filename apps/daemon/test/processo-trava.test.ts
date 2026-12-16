import { AndamentoProcesso, SessaoDetalhe, TarefaDetalhe, type Pergunta } from '@bayeux/core';
import { FakeProvider, MSG_GITHUB_NEGADO, ROTEIRO_PADRAO, type PassoRoteiro, type Roteiros } from '@bayeux/providers';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../src/banco/banco';
import { perguntas, tarefasProcesso } from '../src/banco/schema';
import { GitService } from '../src/git/git.service';
import { IssuesService } from '../src/git/issues.service';
import { PortaGithubService } from '../src/processo/porta-github.service';
import { ExecucaoService } from '../src/processo/execucao.service';
import { ProcessoService } from '../src/processo/processo.service';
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

  it('processo padrão (trava ligada, sem campos): vira a pergunta github e nada chega ao GitHub antes do sim', async () => {
    const c = await montar(
      roteiro([
        { tipo: 'bayeux', nome: 'atualizar_campos_issue', args: { campos: { pontos: 3, responsavel: 'gabriel' } } },
        { tipo: 'texto', texto: 'Campos pedidos.' },
      ]),
      { daIssue: true },
    );
    github.pedidos = [];
    await iniciar(c);
    const pergunta = await esperar(() => perguntaPendente(c, 'github'));
    expect(pergunta.conteudo).toMatchObject({ tipo: 'github', acao: 'campos', alvo: `${REPO}#7` });
    expect(pergunta.conteudo.tipo === 'github' && pergunta.conteudo.previa).toMatch(/pontos.*responsavel/);
    const [pedido] = c.fake.resultados.filter((r) => r.nome === 'atualizar_campos_issue');
    expect(pedido!.texto).toMatch(/aprovação do usuário/);
    expect((await tarefa(c)).campos.pontos).toBeNull();
    expect(github.pedidos.filter((p) => p.includes('/assignees'))).toEqual([]);
    expect(github.issues[0]!.responsaveis ?? []).toEqual([]);
    await aprovar(c, pergunta);
    expect((await tarefa(c)).campos.pontos).toBe(3);
    expect(github.issues[0]!.responsaveis).toEqual(['gabriel']);
  });

  it('modo plano: a ferramenta é negada e nada muda', async () => {
    const c = await montar(
      roteiro([
        { tipo: 'bayeux', nome: 'atualizar_campos_issue', args: { campos: { pontos: 3 } } },
        { tipo: 'texto', texto: 'Plano pronto.' },
      ]),
    );
    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({ equipe: 'agente-unico', modo: 'plano' }).expect(201);
    await esperar(async () => JSON.stringify((await sessao(c)).mensagens).includes('Plano pronto.'));
    const s = await sessao(c);
    expect(JSON.stringify(s.mensagens)).toContain('negada no modo plano');
    expect(s.perguntas.filter((p) => p.conteudo.tipo === 'github')).toEqual([]);
    expect(c.fake.resultados.filter((r) => r.nome === 'atualizar_campos_issue')).toEqual([]);
    expect((await tarefa(c)).campos.pontos).toBeNull();
  });
});

describe('passo do Bayeux interrompido pelo fechamento do app', () => {
  it('o publicar que ficou rodando volta como falhou com o aviso, e "Continuar" publica pela trava', async () => {
    const c = await montar(roteiro(ENTREGAR), { processo: PROCESSO_CONFERIR_DEPOIS });
    await iniciar(c);
    await aprovar(c, await esperar(() => perguntaPendente(c, 'entrega')));
    const conferir = await esperar(() => perguntaPendente(c, 'ajuda'));
    // Estado de um app que fechou no meio do push: conferir concluído, publicar rodando, nada no GitHub.
    const banco = c.amb.app.get<Banco>(BANCO);
    banco.delete(perguntas).where(eq(perguntas.id, conferir.id)).run();
    const servico = c.amb.app.get(ProcessoService);
    servico.marcar(c.tarefaId, 'conferir', { estado: 'concluido', terminadoEm: new Date().toISOString() });
    servico.marcar(c.tarefaId, 'publicar', { estado: 'rodando', rodadas: 1, iniciadoEm: new Date().toISOString(), terminadoEm: null });
    await c.amb.fecharApp();

    const amb2 = await criarAmbiente({ provedor: new FakeProvider(roteiro(ENTREGAR)), anterior: c.amb, cofre: c.amb.cofre });
    ambientes.push(amb2);
    const c2 = { ...c, amb: amb2, http: request(amb2.app.getHttpServer()) };
    const depois = await andamento(c2);
    expect(estados(depois)).toEqual(['codigo:concluido', 'aprovacao:concluido', 'conferir:concluido', 'publicar:falhou']);
    expect(depois.passos.find((p) => p.id === 'publicar')!.aviso).toBe('O Bayeux foi fechado no meio deste passo. Use Continuar.');
    expect(github.prs).toEqual([]);
    // A aprovação continua guardada: "Continuar" passa pela trava (que a confere) e publica.
    expect(aprovacaoNoBanco(c2)).not.toBeNull();
    await c2.http.post(`${c2.rota}/processo/passos/publicar/continuar`).set(amb2.auth).expect(201);
    expect(github.prs).toHaveLength(1);
    expect(estados(await andamento(c2))).toEqual(['codigo:concluido', 'aprovacao:concluido', 'conferir:concluido', 'publicar:concluido']);
    expect(aprovacaoNoBanco(c2)).toBeNull();
  });

  it('sem aprovação guardada, "Continuar" do publicar interrompido não publica', async () => {
    const c = await montar(roteiro(ENTREGAR), { processo: PROCESSO_CONFERIR_DEPOIS });
    await iniciar(c);
    await aprovar(c, await esperar(() => perguntaPendente(c, 'entrega')));
    const conferir = await esperar(() => perguntaPendente(c, 'ajuda'));
    const banco = c.amb.app.get<Banco>(BANCO);
    banco.delete(perguntas).where(eq(perguntas.id, conferir.id)).run();
    banco.update(tarefasProcesso).set({ aprovacao: null }).where(eq(tarefasProcesso.tarefaId, c.tarefaId)).run();
    const servico = c.amb.app.get(ProcessoService);
    servico.marcar(c.tarefaId, 'conferir', { estado: 'concluido', terminadoEm: new Date().toISOString() });
    servico.marcar(c.tarefaId, 'publicar', { estado: 'rodando', rodadas: 1, iniciadoEm: new Date().toISOString(), terminadoEm: null });
    await c.amb.fecharApp();

    const amb2 = await criarAmbiente({ provedor: new FakeProvider(roteiro(ENTREGAR)), anterior: c.amb, cofre: c.amb.cofre });
    ambientes.push(amb2);
    const c2 = { ...c, amb: amb2, http: request(amb2.app.getHttpServer()) };
    expect(estados(await andamento(c2)).at(-1)).toBe('publicar:falhou');
    await c2.http.post(`${c2.rota}/processo/passos/publicar/continuar`).set(amb2.auth).expect(409);
    expect(github.prs).toEqual([]);
    expect(branchesNoRemoto(c2)).toEqual(['main']);
  });
});

describe('revisão da v0.14: assinatura do conteúdo, prévia e fila do commit', () => {
  it('push que falha depois do commit: "Tentar de novo" publica sem pedir aprovação outra vez', async () => {
    const c = await montar(roteiro(ENTREGAR), { processo: PROCESSO_RASCUNHO });
    await iniciar(c);
    const entrega = await esperar(() => perguntaPendente(c, 'entrega'));
    // O remoto recusa o push (o commit local já foi feito quando o push falha).
    const gancho = join(c.remoto, 'hooks', 'pre-receive');
    await writeFile(gancho, '#!/bin/sh\necho recusado >&2\nexit 1\n', { mode: 0o755 });
    await c.http.post(`${c.rota}/sessao/perguntas/${entrega.id}`).set(c.amb.auth).send({ tipo: 'permissao', decisao: 'permitir', motivo: '' });
    expect(github.prs).toEqual([]);
    await esperar(async () => (await andamento(c)).passos.find((p) => p.id === 'publicar')?.estado === 'falhou');
    expect(aprovacaoNoBanco(c)).not.toBeNull();
    await rm(gancho);
    await c.http.post(`${c.rota}/git/publicar`).set(c.amb.auth).expect(200);
    expect(github.prs).toHaveLength(1);
    expect(await perguntaPendente(c, 'entrega')).toBeUndefined();
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'aprovacao:concluido', 'publicar:concluido']);
    expect(aprovacaoNoBanco(c)).toBeNull();
  });

  it('o worktree muda entre a prévia e o sim: 409 "mudou depois da prévia", sem PR, e a prévia volta com a lista nova', async () => {
    const c = await montar(roteiro(ENTREGAR), { processo: PROCESSO_RASCUNHO });
    await iniciar(c);
    const entrega = await esperar(() => perguntaPendente(c, 'entrega'));
    const pasta = (await tarefa(c)).pasta;
    const worktree = join(c.amb.dirBase, 'worktrees', c.projetoId, pasta.split('/').pop()!);
    await writeFile(join(worktree, 'src', 'depois.ts'), 'export const escondido = true;\n');
    const r = await aprovar(c, entrega, 409);
    expect(r.body.mensagem).toBe('A entrega mudou depois da prévia.');
    expect(github.prs).toEqual([]);
    expect(branchesNoRemoto(c)).toEqual(['main']);
    const devolta = await esperar(() => perguntaPendente(c, 'entrega'));
    expect(devolta.id).not.toBe(entrega.id);
    expect(devolta.conteudo.tipo === 'entrega' && devolta.conteudo.arquivos.map((a) => a.caminho)).toContain('src/depois.ts');
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'aprovacao:aguardando-usuario', 'publicar:pendente']);
    await aprovar(c, devolta);
    expect(github.prs).toHaveLength(1);
  });

  it('a conferência e o consumo da aprovação ficam na vez da fila: duas publicações ao mesmo tempo, um PR só', async () => {
    const c = await montar(roteiro(ENTREGAR), { processo: PROCESSO_CONFERIR_DEPOIS });
    await iniciar(c);
    await aprovar(c, await esperar(() => perguntaPendente(c, 'entrega')));
    await esperar(() => perguntaPendente(c, 'ajuda'));
    const t = await tarefa(c);
    const a = await andamento(c);
    const publicar = a.processo.passos.find((p) => p.acao === 'publicar')!;
    const porta = c.amb.app.get(PortaGithubService);
    const r = await Promise.allSettled([porta.publicar(t, publicar), porta.publicar(t, publicar)]);
    expect(r.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
    const recusa = r.find((x): x is PromiseRejectedResult => x.status === 'rejected')!;
    expect((recusa.reason as { getResponse(): { mensagem: string } }).getResponse().mensagem).toMatch(/aprovada antes de publicar/);
    expect(github.prs).toHaveLength(1);
    expect(github.pedidos.filter((p) => p.startsWith('POST ') && p.includes('/pulls'))).toHaveLength(1);
  });
});

describe('colunas no processo próprio', () => {
  const nomesDasColunas = async (c: Cenario) => {
    const { quadros } = (await c.http.get(`/projetos/${c.projetoId}/quadros`).set(c.amb.auth).expect(200)).body as { quadros: { tipo: string; colunas: { id: string; nome: string }[] }[] };
    const local = quadros.find((q) => q.tipo === 'local')!;
    return async () => {
      const t = await tarefa(c);
      return t.colunas.map((x) => local.colunas.find((k) => k.id === x.colunaId)?.nome).filter(Boolean);
    };
  };

  it('a mudança de estado não move a coluna pelo papel (no padrão, move)', async () => {
    const proprio = await montar(roteiro(ENTREGAR), { processo: processoComTrava(true) });
    const colunaProprio = await nomesDasColunas(proprio);
    expect(await colunaProprio()).toEqual(['Na fila']);
    await iniciar(proprio);
    await esperar(() => perguntaPendente(proprio, 'entrega'));
    expect((await tarefa(proprio)).status).toBe('para-revisar');
    expect(await colunaProprio()).toEqual(['Na fila']);

    const padrao = await montar(roteiro(ENTREGAR));
    const colunaPadrao = await nomesDasColunas(padrao);
    await iniciar(padrao);
    await esperar(() => perguntaPendente(padrao, 'entrega'));
    await esperar(async () => (await colunaPadrao()).join() === 'Para revisar');
  });

  it('mover_coluna: a coluna do passo da vez segue direto; outra vira a pergunta github e só muda com o sim', async () => {
    const c = await montar(
      roteiro([
        { tipo: 'bayeux', nome: 'mover_coluna', args: { coluna: 'Trabalhando' } },
        { tipo: 'bayeux', nome: 'mover_coluna', args: { coluna: 'Pronto' } },
        { tipo: 'texto', texto: 'Colunas pedidas.' },
      ]),
      {
        processo: `nome: Colunas
passos:
  - codigo: { quem: equipe, coluna: Trabalhando }
  - aprovacao: { quem: usuario, acao: aprovar-entrega }
  - publicar: { quem: bayeux, acao: publicar }
`,
      },
    );
    const coluna = await nomesDasColunas(c);
    await iniciar(c);
    const pergunta = await esperar(() => perguntaPendente(c, 'github'));
    expect(pergunta.conteudo).toMatchObject({ tipo: 'github', acao: 'campos' });
    expect(pergunta.conteudo.tipo === 'github' && pergunta.conteudo.previa).toMatch(/coluna Pronto/);
    const [direto, pedido] = c.fake.resultados.filter((r) => r.nome === 'mover_coluna');
    expect(direto).toMatchObject({ erro: false, texto: 'Tarefa em Trabalhando.' });
    expect(pedido!.texto).toMatch(/aprovação do usuário/);
    expect(await coluna()).toEqual(['Trabalhando']);
    await aprovar(c, pergunta);
    expect(await coluna()).toEqual(['Pronto']);
  });
});

describe('revisão da v0.14: o histórico também conta', () => {
  const worktreeDe = async (c: Cenario) => {
    const pasta = (await tarefa(c)).pasta;
    return join(c.amb.dirBase, 'worktrees', c.projetoId, pasta.split('/').pop()!);
  };

  it('commit feito no worktree depois da prévia (mesmo conteúdo): o sim dá 409 e a prévia volta', async () => {
    const c = await montar(roteiro(ENTREGAR), { processo: PROCESSO_RASCUNHO });
    await iniciar(c);
    const entrega = await esperar(() => perguntaPendente(c, 'entrega'));
    const g = gitEm(await worktreeDe(c));
    g('add', 'src');
    g('commit', '-qm', 'por fora');
    const r = await aprovar(c, entrega, 409);
    expect(r.body.mensagem).toBe('A entrega mudou depois da prévia.');
    expect(github.prs).toEqual([]);
    const devolta = await esperar(() => perguntaPendente(c, 'entrega'));
    expect(devolta.id).not.toBe(entrega.id);
  });

  it('commit feito depois do sim: a publicação dá 409, nada sai e a aprovação volta', async () => {
    const c = await montar(roteiro(ENTREGAR), { processo: PROCESSO_CONFERIR_DEPOIS });
    await iniciar(c);
    await aprovar(c, await esperar(() => perguntaPendente(c, 'entrega')));
    const conferir = await esperar(() => perguntaPendente(c, 'ajuda'));
    const g = gitEm(await worktreeDe(c));
    g('add', 'src');
    g('commit', '-qm', 'por fora');
    const r = await responder(c, conferir.id, { tipo: 'ajuda', texto: 'Feito' }, 409);
    expect(r.body.mensagem).toBe('A entrega mudou depois da aprovação.');
    expect(github.prs).toEqual([]);
    expect(branchesNoRemoto(c)).toEqual(['main']);
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'aprovacao:aguardando-usuario', 'conferir:pendente', 'publicar:pendente']);
  });

  it('a prévia só é gravada se o worktree é o da foto tirada antes de ler a lista', async () => {
    const c = await montar(roteiro(ENTREGAR), { processo: PROCESSO_RASCUNHO });
    await iniciar(c);
    await esperar(() => perguntaPendente(c, 'entrega'));
    const execucao = c.amb.app.get(ExecucaoService);
    const foto = await execucao.fotoDaPrevia(c.tarefaId);
    await writeFile(join(await worktreeDe(c), 'src', 'durante.ts'), 'export const x = 1;\n');
    const erro = (await execucao.registrarPrevia(c.tarefaId, foto).catch((e: unknown) => e)) as { getResponse(): { mensagem: string } };
    expect(erro.getResponse().mensagem).toMatch(/mudou enquanto a entrega era preparada/);
    // A prévia gravada (a da pergunta) continua a de antes.
    expect(JSON.parse(aprovacaoNoBanco(c)!).previa).toMatch(/\S/);
  });
});

describe('revisão 3: o commit leva o que foi conferido; o git do Bayeux não roda código do repositório', () => {
  const worktreeDe = async (c: Cenario) => {
    const pasta = (await tarefa(c)).pasta;
    return join(c.amb.dirBase, 'worktrees', c.projetoId, pasta.split('/').pop()!);
  };

  it('arquivo novo entre a conferência e o commit: o commit é desfeito, nada sai e a aprovação volta', async () => {
    const c = await montar(roteiro(ENTREGAR), { processo: PROCESSO_CONFERIR_DEPOIS });
    await iniciar(c);
    await aprovar(c, await esperar(() => perguntaPendente(c, 'entrega')));
    const conferir = await esperar(() => perguntaPendente(c, 'ajuda'));
    const worktree = await worktreeDe(c);
    const headAntes = gitEm(worktree)('rev-parse', 'HEAD').trim();
    // Logo depois da conferência da trava (dentro da fila), algo escreve no worktree.
    const git = c.amb.app.get(GitService);
    const original = git.estadoDaEntrega.bind(git);
    let uma = true;
    git.estadoDaEntrega = async (t) => {
      const r = await original(t);
      if (uma) {
        uma = false;
        await writeFile(join(worktree, 'src', 'tarde.ts'), 'export const tarde = true;\n');
      }
      return r;
    };
    const r = await responder(c, conferir.id, { tipo: 'ajuda', texto: 'Feito' }, 409);
    expect(r.body.mensagem).toBe('A entrega mudou depois da aprovação.');
    expect(github.prs).toEqual([]);
    expect(branchesNoRemoto(c)).toEqual(['main']);
    expect(gitEm(worktree)('rev-parse', 'HEAD').trim()).toBe(headAntes);
    expect(gitEm(worktree)('status', '--porcelain', '--', 'src')).toMatch(/cupom\.ts[\s\S]*tarde\.ts|tarde\.ts[\s\S]*cupom\.ts/);
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'aprovacao:aguardando-usuario', 'conferir:pendente', 'publicar:pendente']);
  });

  it('ganchos do repositório (pre-commit, post-commit, pre-push) não rodam no commit e no push do Bayeux', async () => {
    const c = await montar(roteiro(ENTREGAR), { processo: PROCESSO_RASCUNHO });
    const marca = join(c.amb.dirProjetos, 'gancho-rodou');
    for (const g of ['pre-commit', 'post-commit', 'pre-push'])
      await writeFile(join(c.pasta, '.git', 'hooks', g), `#!/bin/sh\necho ${g} >> '${marca}'\n`, { mode: 0o755 });
    await iniciar(c);
    await aprovar(c, await esperar(() => perguntaPendente(c, 'entrega')));
    expect(github.prs).toHaveLength(1);
    await expect(readFile(marca, 'utf8')).rejects.toThrow();
  });
});
