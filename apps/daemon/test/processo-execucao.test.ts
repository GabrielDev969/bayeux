import { AndamentoProcesso, SessaoDetalhe, TarefaDetalhe, type Evento, type Pergunta } from '@bayeux/core';
import { FakeProvider, ROTEIRO_EQUIPE, ROTEIRO_PADRAO, type PassoRoteiro, type Roteiros } from '@bayeux/providers';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../src/banco/banco';
import { perguntas, tarefasProcesso } from '../src/banco/schema';
import { EventosService } from '../src/eventos/eventos.service';
import { ExecucaoService } from '../src/processo/execucao.service';
import { ProcessoService } from '../src/processo/processo.service';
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

  it('(fix 1) entrega de novo com o processo no confirmar só troca a entrega gravada; aprovar fora do passo dá 409', async () => {
    const c = await montar(
      { ...ROTEIRO_DIRETO, seguinte: [{ tipo: 'bayeux', nome: 'entregar_para_revisao', args: { resumo: 'Segunda entrega, depois da conversa.' } }] },
      PROCESSO_COM_CONFIRMAR,
    );
    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({}).expect(201);
    const confirmar = await esperar(() => perguntaPendente(c, 'ajuda'));
    await c.http.post(`${c.rota}/sessao/mensagens`).set(c.amb.auth).send({ texto: 'Mude o texto e entregue de novo.' }).expect(200);
    await esperar(() => c.fake.resultados.filter((r) => r.nome === 'entregar_para_revisao').length === 2);
    await esperar(async () => (await sessao(c)).sessao.estado !== 'rodando');
    expect(c.fake.resultados.filter((r) => r.nome === 'entregar_para_revisao')[1]!.texto).toBe('Entrega gravada; o processo segue para o passo aprovacao.');
    expect(await perguntaPendente(c, 'entrega')).toBeUndefined();
    expect(await status(c)).toBe('aguardando');
    expect(estados(await andamento(c))).toEqual(['codigo:concluido', 'confirmar:aguardando-usuario', 'aprovacao:pendente', 'publicar:pendente']);
    // A pergunta do passo não expira com a vez do agente.
    expect((await perguntaPendente(c, 'ajuda'))?.id).toBe(confirmar.id);
    // Aprovar com o processo no confirmar: 409, sem PR.
    const erro = await c.amb.app.get(ExecucaoService).aprovado(c.tarefaId).catch((e: { getStatus(): number; getResponse(): { mensagem: string } }) => e);
    expect((erro as { getStatus(): number }).getStatus()).toBe(409);
    expect((erro as { getResponse(): { mensagem: string } }).getResponse().mensagem).toBe('O processo está no passo confirmar: a entrega não pode ser aprovada agora.');
    expect(github.prs).toHaveLength(0);

    await responder(c, confirmar.id, { tipo: 'ajuda', texto: 'Feito' });
    const entrega = await esperar(() => perguntaPendente(c, 'entrega'));
    expect(entrega.conteudo.tipo === 'entrega' && entrega.conteudo.resumo).toBe('Segunda entrega, depois da conversa.');
    await responder(c, entrega.id, { tipo: 'permissao', decisao: 'permitir', motivo: '' });
    expect(github.prs).toHaveLength(1);
  });

  it('(fix 2) depois de reiniciar, a equipe que entregou sem pergunta termina o passo e o processo segue', async () => {
    const roteiro: Roteiros = {
      inicial: [
        { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'trabalhando' } },
        { tipo: 'escrever', naRaiz: true, arquivo: 'src/cupom.ts', texto: "export const MENSAGEM = 'Cupom vencido';\n" },
        { tipo: 'bayeux', nome: 'entregar_para_revisao', args: { resumo: 'O checkout mostra a mensagem.' } },
      ],
      seguinte: ROTEIRO_PADRAO.seguinte,
    };
    const c = await montar(roteiro, PROCESSO_COM_CONFIRMAR);
    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({ equipe: 'agente-unico' }).expect(201);
    const confirmar = await esperar(() => perguntaPendente(c, 'ajuda'));
    // Estado de um app que fechou entre a entrega e o fim da vez: equipe rodando, marca no banco, sem pergunta.
    const banco = c.amb.app.get<Banco>(BANCO);
    const servico = c.amb.app.get(ProcessoService);
    banco.delete(perguntas).where(and(eq(perguntas.id, confirmar.id))).run();
    servico.marcar(c.tarefaId, 'confirmar', { estado: 'pendente', rodadas: 0, iniciadoEm: null });
    servico.marcar(c.tarefaId, 'codigo', { estado: 'rodando', terminadoEm: null });
    servico.marcarEntregaGravada(c.tarefaId, true);
    await c.amb.fecharApp();

    const amb2 = await criarAmbiente({ provedor: new FakeProvider(roteiro), anterior: c.amb, cofre: c.amb.cofre });
    ambientes.push(amb2);
    const c2 = { ...c, amb: amb2, http: request(amb2.app.getHttpServer()) };
    const nova = await esperar(() => perguntaPendente(c2, 'ajuda'));
    expect(nova.conteudo.tipo === 'ajuda' && nova.conteudo.passo).toBe('confirmar');
    expect(estados(await andamento(c2))).toEqual(['codigo:concluido', 'confirmar:aguardando-usuario', 'aprovacao:pendente', 'publicar:pendente']);
    expect(amb2.app.get<Banco>(BANCO).select().from(tarefasProcesso).where(eq(tarefasProcesso.tarefaId, c.tarefaId)).get()?.entregaGravadaEm).toBeNull();
  });

  it('processo que começa por confirmar: Iniciar dá 201, o passo espera o "Feito" do andamento e depois segue', async () => {
    const roteiro: Roteiros = {
      inicial: [
        { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'trabalhando' } },
        { tipo: 'escrever', naRaiz: true, arquivo: 'src/cupom.ts', texto: "export const MENSAGEM = 'Cupom vencido';\n" },
        { tipo: 'bayeux', nome: 'entregar_para_revisao', args: { resumo: 'O checkout mostra a mensagem.' } },
      ],
      seguinte: ROTEIRO_PADRAO.seguinte,
    };
    const c = await montar(
      roteiro,
      `nome: Confere antes
passos:
  - conferir: { quem: usuario, acao: confirmar, texto: "A issue segue o modelo?" }
  - codigo: { quem: equipe }
  - aprovacao: { quem: usuario, acao: aprovar-entrega }
  - publicar: { quem: bayeux, acao: publicar }
`,
    );
    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({ equipe: 'agente-unico' }).expect(201);
    expect(estados(await andamento(c))).toEqual(['conferir:aguardando-usuario', 'codigo:pendente', 'aprovacao:pendente', 'publicar:pendente']);
    expect(await status(c)).toBe('aguardando');
    // Sem conversa ainda: nenhuma pergunta; o "Feito" do andamento conclui o passo e a equipe começa.
    await c.http.get(`${c.rota}/sessao`).set(c.amb.auth).expect(404);
    await c.http.post(`${c.rota}/processo/passos/conferir/feito`).set(c.amb.auth).expect(201);
    const entrega = await esperar(() => perguntaPendente(c, 'entrega'));
    expect(estados(await andamento(c))).toEqual(['conferir:concluido', 'codigo:concluido', 'aprovacao:aguardando-usuario', 'publicar:pendente']);
    await responder(c, entrega.id, { tipo: 'permissao', decisao: 'permitir', motivo: '' });
    expect(github.prs).toHaveLength(1);
  });

  it('(fix 3) a pergunta da aprovação sai da entrega do banco e do git, nunca do entrega.json da pasta da tarefa', async () => {
    const c = await montar(ROTEIRO_DIRETO, PROCESSO_COM_CONFIRMAR);
    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({}).expect(201);
    const confirmar = await esperar(() => perguntaPendente(c, 'ajuda'));
    const pasta = TarefaDetalhe.parse((await c.http.get(c.rota).set(c.amb.auth).expect(200)).body).tarefa.pasta;
    const worktree = join(c.amb.dirBase, 'worktrees', c.projetoId, pasta.split('/').pop()!);
    // O agente pode escrever na pasta da tarefa: um entrega.json adulterado esconde os arquivos.
    await writeFile(join(worktree, pasta, 'entrega.json'), JSON.stringify({ resumo: 'Nada mudou.', arquivos: [], semGit: false }));
    await responder(c, confirmar.id, { tipo: 'ajuda', texto: 'Feito' });
    const entrega = await esperar(() => perguntaPendente(c, 'entrega'));
    expect(entrega.conteudo.tipo === 'entrega' && entrega.conteudo.resumo).toMatch(/Este cupom venceu/);
    expect(entrega.conteudo.tipo === 'entrega' && entrega.conteudo.arquivos.map((a) => a.caminho)).toContain('src/cupom-vencido.ts');
  });
});
