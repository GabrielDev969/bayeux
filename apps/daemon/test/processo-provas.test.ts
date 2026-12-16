import { AndamentoProcesso, SessaoDetalhe, TarefaDetalhe, type Pergunta } from '@bayeux/core';
import { FakeProvider, ROTEIRO_PROCESSO, type Roteiros } from '@bayeux/providers';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../src/banco/banco';
import { projetos } from '../src/banco/schema';
import { lerProva, validarProvas } from '../src/agentes/entrega';
import { cortarUtf8, ferramentasQueFaltam } from '../src/processo/provas';
import { ExecucaoService } from '../src/processo/execucao.service';
import { criarAmbiente, type Ambiente } from './ajudantes';

/** Provas por passo e conferência das ferramentas (v0.14, Task 7). */

const ambientes: Ambiente[] = [];
afterEach(async () => {
  while (ambientes.length) await ambientes.pop()!.fechar();
});

const ctx = (extra: Partial<Parameters<typeof ferramentasQueFaltam>[1]> = {}) => ({ mcp: [], temPlaywright: false, verificacaoConfirmada: false, ...extra });

describe('ferramentasQueFaltam', () => {
  it('prints: MCP de navegador ou Playwright no projeto', () => {
    expect(ferramentasQueFaltam(['prints'], ctx())).toMatchObject([{ prova: 'prints' }]);
    expect(ferramentasQueFaltam(['prints'], ctx({ mcp: ['github'] }))).toHaveLength(1);
    for (const m of ['playwright', 'plugin_playwright_playwright', 'chrome-devtools', 'claude-in-chrome']) {
      expect(ferramentasQueFaltam(['prints'], ctx({ mcp: [m] }))).toEqual([]);
    }
    expect(ferramentasQueFaltam(['prints'], ctx({ temPlaywright: true }))).toEqual([]);
  });

  it('video: navegador com gravação, pela ferramenta quando ela é conhecida', () => {
    const falta = ferramentasQueFaltam(['video'], ctx());
    expect(falta).toHaveLength(1);
    expect(falta[0]!.falta).toMatch(/playwright|chrome/i);
    // Só o nome do servidor: as ferramentas não são conhecidas, vale o nome.
    expect(ferramentasQueFaltam(['video'], ctx({ mcp: ['playwright'] }))).toEqual([]);
    expect(ferramentasQueFaltam(['video'], ctx({ mcp: ['chrome-devtools'] }))).toEqual([]);
    expect(ferramentasQueFaltam(['video'], ctx({ mcp: ['claude-in-chrome'] }))).toEqual([]);
    // Com as ferramentas conhecidas, precisa da de gravação.
    expect(ferramentasQueFaltam(['video'], ctx({ mcp: ['playwright:browser_click'] }))).toHaveLength(1);
    expect(ferramentasQueFaltam(['video'], ctx({ mcp: ['playwright:browser_start_video'] }))).toEqual([]);
    expect(ferramentasQueFaltam(['video'], ctx({ mcp: ['chrome-devtools:screencast_start'] }))).toEqual([]);
    expect(ferramentasQueFaltam(['video'], ctx({ mcp: ['claude-in-chrome:gif_creator'] }))).toEqual([]);
    // Playwright só no projeto não grava vídeo pelo agente.
    expect(ferramentasQueFaltam(['video'], ctx({ temPlaywright: true }))).toHaveLength(1);
  });

  it('saida-testes: verificação confirmada; nenhuma não pede nada', () => {
    expect(ferramentasQueFaltam(['saida-testes'], ctx())).toMatchObject([{ prova: 'saida-testes' }]);
    expect(ferramentasQueFaltam(['saida-testes'], ctx({ verificacaoConfirmada: true }))).toEqual([]);
    expect(ferramentasQueFaltam(['nenhuma'], ctx())).toEqual([]);
    expect(ferramentasQueFaltam(['saida-testes', 'prints', 'video'], ctx())).toHaveLength(3);
  });
});

describe('validarProvas por tipo', () => {
  it('vídeo de 10 MB é aceito; extensão fora da lista é recusada', async () => {
    const amb = await criarAmbiente();
    ambientes.push(amb);
    const raiz = amb.dirProjetos;
    await mkdir(join(raiz, 't', 'provas'), { recursive: true });
    await writeFile(join(raiz, 't', 'provas', 'demo.mp4'), Buffer.alloc(10 * 1024 * 1024));
    await writeFile(join(raiz, 't', 'provas', 'saida.txt'), 'ok\n');
    await writeFile(join(raiz, 't', 'provas', 'virus.exe'), 'MZ');
    await writeFile(join(raiz, 't', 'provas', 'grande.txt'), Buffer.alloc(1024 * 1024 + 1));
    await expect(validarProvas(raiz, 't', [{ arquivo: 'demo.mp4', legenda: '', tipo: 'video' }])).resolves.toBeUndefined();
    await expect(validarProvas(raiz, 't', [{ arquivo: 'saida.txt', legenda: '', tipo: 'texto' }])).resolves.toBeUndefined();
    await expect(validarProvas(raiz, 't', [{ arquivo: 'virus.exe', legenda: '', tipo: 'video' }])).rejects.toThrow();
    await expect(validarProvas(raiz, 't', [{ arquivo: 'virus.exe', legenda: '', tipo: 'imagem' }])).rejects.toThrow();
    // O tipo manda: vídeo não vale como imagem, texto só `.txt`, e cada tipo tem o seu limite.
    await expect(validarProvas(raiz, 't', [{ arquivo: 'demo.mp4', legenda: '', tipo: 'imagem' }])).rejects.toThrow();
    await expect(validarProvas(raiz, 't', [{ arquivo: 'demo.mp4', legenda: '', tipo: 'texto' }])).rejects.toThrow();
    await expect(validarProvas(raiz, 't', [{ arquivo: 'grande.txt', legenda: '', tipo: 'texto' }])).rejects.toMatchObject({ response: { mensagem: expect.stringMatching(/1 MB/) } });
  });
});

const roteiroDoPasso = (args: Record<string, unknown> = {}): Roteiros => ({
  ...ROTEIRO_PROCESSO,
  porPasso: {
    gravar: [
      [
        { tipo: 'bayeux', nome: 'entregar_para_revisao', args: { resumo: 'Gravei o fluxo.', git: { tituloPr: 'Fluxo', descricaoPr: 'Corpo' }, ...args } },
        { tipo: 'texto', texto: 'Entreguei.' },
      ],
    ],
  },
});

async function montar(provas: string, opcoes: { verificacao?: boolean; mcpVisto?: string; passo?: 'agente' | 'equipe' } = {}) {
  const fake = new FakeProvider(roteiroDoPasso());
  const amb = await criarAmbiente({ provedor: fake });
  ambientes.push(amb);
  const http = request(amb.app.getHttpServer());
  const dir = join(amb.dirProjetos, 'loja');
  await mkdir(join(dir, '.bayeux'), { recursive: true });
  await writeFile(
    join(dir, '.bayeux', 'processo.yaml'),
    `nome: Com provas
passos:
  - gravar:
      quem: ${opcoes.passo ?? 'agente'}
${opcoes.passo === 'equipe' ? '' : '      skill: demo\n'}      provas: [${provas}]
  - aprovacao:
      quem: usuario
      acao: aprovar-entrega
`,
  );
  const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: dir }).expect(200);
  const projetoId = body.projeto.id as string;
  const banco = amb.app.get<Banco>(BANCO);
  const conjunto: Partial<typeof projetos.$inferInsert> = {};
  if (opcoes.verificacao) conjunto.verificacaoConfirmadaEm = new Date().toISOString();
  if (opcoes.mcpVisto) conjunto.mcpsVistos = JSON.stringify([opcoes.mcpVisto]);
  if (Object.keys(conjunto).length) banco.update(projetos).set(conjunto).where(eq(projetos.id, projetoId)).run();
  const form = { titulo: 'Gravar o fluxo', locais: [], detalhes: { tipo: 'bug', atual: 'x', esperado: 'y' } };
  const previa = (await http.post(`/projetos/${projetoId}/tarefas/prompt`).set(amb.auth).send(form).expect(200)).body;
  const tarefa = TarefaDetalhe.parse((await http.post(`/projetos/${projetoId}/tarefas`).set(amb.auth).send({ ...form, prompt: previa.prompt }).expect(201)).body);
  const tarefaId = tarefa.tarefa.id;
  const rota = `/projetos/${projetoId}/tarefas/${tarefaId}`;
  return { amb, http, fake, dir, projetoId, tarefaId, rota, pastaTarefa: tarefa.tarefa.pasta };
}
type Cenario = Awaited<ReturnType<typeof montar>>;

async function esperar<T>(achar: () => T | undefined | false | Promise<T | undefined | false>, ms = 15000): Promise<T> {
  const inicio = Date.now();
  for (;;) {
    const r = await achar();
    if (r) return r;
    if (Date.now() - inicio > ms) throw new Error('tempo esgotado');
    await new Promise((ok) => setTimeout(ok, 20));
  }
}
const andamento = async (c: Cenario) => AndamentoProcesso.parse((await c.http.get(`${c.rota}/processo`).set(c.amb.auth).expect(200)).body);
const tarefaDe = async (c: Cenario) => TarefaDetalhe.parse((await c.http.get(c.rota).set(c.amb.auth).expect(200)).body);
const sessao = async (c: Cenario) => SessaoDetalhe.parse((await c.http.get(`${c.rota}/sessao`).set(c.amb.auth).expect(200)).body);
const iniciar = async (c: Cenario) => {
  const r = await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({ equipe: 'agente-unico' });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { sessao: unknown };
};
const perguntaEntrega = async (c: Cenario): Promise<Pergunta | undefined> => (await sessao(c)).perguntas.find((p) => p.conteudo.tipo === 'entrega' && p.estado === 'pendente');

describe('passo com provas e sem a ferramenta', () => {
  it('não começa, avisa o que instalar, e "forcar" começa assim mesmo', async () => {
    const c = await montar('video');
    // O primeiro passo espera as ferramentas: 201, sem conversa; o aviso está no andamento.
    expect((await iniciar(c)).sessao).toBeNull();
    const a = await esperar(async () => {
      const x = await andamento(c);
      return x.passos.find((p) => p.id === 'gravar')!.estado === 'aguardando-usuario' && x;
    });
    const passo = a.passos.find((p) => p.id === 'gravar')!;
    expect(passo.aviso).toMatch(/video/i);
    expect(passo.aviso).toMatch(/playwright|chrome/i);
    expect(passo.aviso).toMatch(/Começar assim mesmo/);
    expect((await tarefaDe(c)).tarefa.status).toBe('aguardando');
    // O passo não começou: nenhuma conversa de agente.
    expect(c.fake.opcoesRecebidas.filter((o) => o.passo === 'gravar')).toHaveLength(0);

    await c.http.post(`${c.rota}/processo/passos/inexistente/forcar`).set(c.amb.auth).expect(404);
    await c.http.post(`${c.rota}/processo/passos/aprovacao/forcar`).set(c.amb.auth).expect(409);
    await c.http.post(`${c.rota}/processo/passos/gravar/forcar`).set(c.amb.auth).expect(201);
    // Forçar duas vezes não começa de novo.
    await c.http.post(`${c.rota}/processo/passos/gravar/forcar`).set(c.amb.auth).expect(409);

    const entrega = await esperar(() => perguntaEntrega(c));
    expect(c.fake.opcoesRecebidas.filter((o) => o.passo === 'gravar').length).toBeGreaterThan(0);
    // Prova pedida e ausente vira `faltando` na pergunta.
    expect(entrega.conteudo).toMatchObject({ tipo: 'entrega', faltando: ['video'] });
    // O histórico da tarefa registra que o usuário começou sem a ferramenta.
    const historico = (await tarefaDe(c)).historico;
    expect(historico.some((h) => /^Você começou o passo Gravar sem .*(playwright|chrome)/i.test(h.motivo ?? '') && h.origem === 'sistema')).toBe(true);
  });

  it('com o MCP de navegador visto no projeto, o passo começa sem aviso', async () => {
    const c = await montar('prints', { mcpVisto: 'plugin_playwright_playwright' });
    await iniciar(c);
    await esperar(() => perguntaEntrega(c));
    expect((await andamento(c)).passos.find((p) => p.id === 'gravar')!.aviso).toBeNull();
  });
});

describe('pular o passo que espera as ferramentas', () => {
  it('limpa a espera guardada (a revisão retida do passo) e marca o passo como pulado', async () => {
    const c = await montar('video');
    await iniciar(c);
    await esperar(async () => (await andamento(c)).passos.find((p) => p.id === 'gravar')!.estado === 'aguardando-usuario');
    const guardadas = (c.amb.app.get(ExecucaoService) as unknown as { revisoesRetidas: Map<string, string> }).revisoesRetidas;
    guardadas.set(`${c.tarefaId}:gravar`, 'revisão guardada');
    // O passo seguinte (aprovar-entrega) pode recusar por não haver entrega; o que importa aqui é o estado do passo pulado.
    await c.http.post(`${c.rota}/processo/passos/gravar/pular`).set(c.amb.auth);
    expect(guardadas.has(`${c.tarefaId}:gravar`)).toBe(false);
    expect((await andamento(c)).passos.find((p) => p.id === 'gravar')).toMatchObject({ estado: 'pulado', aviso: 'Pulado por você.' });
  });
});

describe('primeiro passo equipe com provas', () => {
  it('espera as ferramentas antes de a equipe começar e "forcar" a começa', async () => {
    const c = await montar('video', { passo: 'equipe' });
    expect((await iniciar(c)).sessao).toBeNull();
    const a = await esperar(async () => {
      const x = await andamento(c);
      return x.passos.find((p) => p.id === 'gravar')!.estado === 'aguardando-usuario' && x;
    });
    expect(a.passos.find((p) => p.id === 'gravar')!.aviso).toMatch(/Começar assim mesmo/);
    expect(c.fake.opcoesRecebidas).toHaveLength(0);
    await c.http.post(`${c.rota}/processo/passos/gravar/forcar`).set(c.amb.auth).expect(201);
    await esperar(() => c.fake.opcoesRecebidas.length > 0);
  });

  it('a nota do forcar só vale na tarefa do projeto da URL', async () => {
    const c = await montar('video');
    await iniciar(c);
    await c.http.post(`/projetos/00000000-0000-4000-8000-000000000000/tarefas/${c.tarefaId}/processo/passos/gravar/forcar`).set(c.amb.auth).expect(404);
  });
});

describe('verificacao.md e prova grande', () => {
  it('cortarUtf8 não parte caractere ao meio', () => {
    const buf = Buffer.from('aé', 'utf8'); // 61 c3 a9
    expect(cortarUtf8(buf, 2)).toBe('a');
    expect(cortarUtf8(buf, 3)).toBe('aé');
  });

  it('prova acima do limite do tipo é recusada antes de ler', async () => {
    const amb = await criarAmbiente();
    ambientes.push(amb);
    await mkdir(join(amb.dirProjetos, 't', 'provas'), { recursive: true });
    await writeFile(join(amb.dirProjetos, 't', 'provas', 'g.txt'), Buffer.alloc(1024 * 1024 + 1));
    await expect(lerProva(amb.dirProjetos, 't', 'g.txt', 'texto')).rejects.toMatchObject({ response: { mensagem: expect.stringMatching(/1 MB/) } });
  });
});

describe('saida-testes pelo verificacao.md', () => {
  it('a entrega traz o texto da verificação, sem o agente mandar', async () => {
    const c = await montar('saida-testes', { verificacao: true });
    await writeFile(join(c.dir, c.pastaTarefa, 'verificacao.md'), '# Verificação\n\n- test: ok (12 testes)\n');
    await iniciar(c);
    const entrega = await esperar(() => perguntaEntrega(c));
    expect(entrega.conteudo).toMatchObject({ tipo: 'entrega', faltando: [], provas: [{ arquivo: 'saida-testes.txt', tipo: 'texto' }] });
    const r = (await c.http.get(`${c.rota}/sessao/entregas/${entrega.id}/provas/saida-testes.txt`).set(c.amb.auth).expect(200)).body;
    expect(Buffer.from(r.base64, 'base64').toString()).toMatch(/12 testes/);
  });
});
