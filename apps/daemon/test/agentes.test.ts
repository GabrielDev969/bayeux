import {
  ListaSessoes,
  SessaoDetalhe,
  TarefaDetalhe,
  type Evento,
  type Pergunta,
  type RespostaPergunta,
} from '@bayeux/core';
import { FakeProvider, ROTEIRO_PADRAO, type Roteiros } from '@bayeux/providers';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { inserirEntrada, registrarMemoria } from '../src/agentes/memoria';
import { BANCO, type Banco } from '../src/banco/banco';
import { sessoes } from '../src/banco/schema';
import { EventosService } from '../src/eventos/eventos.service';
import { criarAmbiente, type Ambiente } from './ajudantes';

const ambientes: Ambiente[] = [];
afterEach(async () => {
  for (const a of ambientes.splice(0).reverse()) await a.fechar();
});

interface Cenario {
  amb: Ambiente;
  http: ReturnType<typeof request>;
  fake: FakeProvider;
  eventos: Evento[];
  projetoId: string;
  pasta: string;
  tarefaId: string;
  rota: string;
}

async function abrir(fake: FakeProvider, anterior?: Ambiente): Promise<Pick<Cenario, 'amb' | 'http' | 'eventos'>> {
  const amb = await criarAmbiente({ provedor: fake, ...(anterior ? { anterior } : {}) });
  if (!anterior) ambientes.push(amb);
  const eventos: Evento[] = [];
  amb.app.get(EventosService).ouvir((e) => eventos.push(e));
  return { amb, http: request(amb.app.getHttpServer()), eventos };
}

/** Projeto vazio com uma tarefa de bug (sem lugares do grafo: o fluxo do agente não depende deles). */
async function cenario(roteiros: Roteiros = ROTEIRO_PADRAO): Promise<Cenario> {
  const fake = new FakeProvider(roteiros);
  const { amb, http, eventos } = await abrir(fake);
  const dir = join(amb.dirProjetos, 'loja');
  await mkdir(dir);
  const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: dir }).expect(200);
  const projetoId = body.projeto.id as string;
  const form = {
    titulo: 'Cupom vencido sem mensagem',
    locais: [],
    detalhes: { tipo: 'bug', atual: 'Nada acontece', esperado: 'Mostra uma mensagem' },
  };
  const previa = (await http.post(`/projetos/${projetoId}/tarefas/prompt`).set(amb.auth).send(form).expect(200)).body;
  const tarefa = TarefaDetalhe.parse(
    (await http.post(`/projetos/${projetoId}/tarefas`).set(amb.auth).send({ ...form, prompt: previa.prompt }).expect(201)).body,
  );
  return {
    amb,
    http,
    fake,
    eventos,
    projetoId,
    pasta: body.projeto.caminho,
    tarefaId: tarefa.tarefa.id,
    rota: `/projetos/${projetoId}/tarefas/${tarefa.tarefa.id}/sessao`,
  };
}

async function esperar<T>(achar: () => T | undefined | false, ms = 5000): Promise<T> {
  const inicio = Date.now();
  for (;;) {
    const r = achar();
    if (r) return r;
    if (Date.now() - inicio > ms) throw new Error('tempo esgotado');
    await new Promise((ok) => setTimeout(ok, 10));
  }
}

const sessao = async (c: Pick<Cenario, 'http' | 'amb' | 'rota'>) =>
  SessaoDetalhe.parse((await c.http.get(c.rota).set(c.amb.auth).expect(200)).body);
const tarefa = async (c: Cenario) =>
  TarefaDetalhe.parse((await c.http.get(`/projetos/${c.projetoId}/tarefas/${c.tarefaId}`).set(c.amb.auth).expect(200)).body);

/** Espera a próxima pergunta pendente (pelo evento) que ainda não foi vista. */
function proximaPergunta(c: Pick<Cenario, 'eventos'>, vistas: Set<string>): Promise<Pergunta> {
  return esperar(() => {
    for (const e of c.eventos) {
      if (e.tipo === 'sessao.pergunta' && !vistas.has(e.pergunta.id)) {
        vistas.add(e.pergunta.id);
        return e.pergunta;
      }
    }
    return undefined;
  });
}

const responder = (c: Pick<Cenario, 'http' | 'amb' | 'rota'>, id: string, resposta: RespostaPergunta, codigo = 200) =>
  c.http.post(`${c.rota}/perguntas/${id}`).set(c.amb.auth).send(resposta).expect(codigo);

const estadoSessao = (c: Pick<Cenario, 'eventos'>, estado: string) =>
  esperar(() => c.eventos.some((e) => e.tipo === 'sessao.atualizada' && e.sessao.estado === estado));

describe('agente na tarefa (FakeProvider)', () => {
  it('tarefa sai de Na fila e chega em Pronto pelas ferramentas MCP; pergunta e permissão respondidas pelo app', async () => {
    const c = await cenario();
    await c.http.get(c.rota).set(c.amb.auth).expect(404);
    expect((await tarefa(c)).tarefa.status).toBe('na-fila');

    const inicio = SessaoDetalhe.parse((await c.http.post(c.rota).set(c.amb.auth).expect(201)).body);
    expect(inicio.sessao.provedor).toBe('fake');
    expect(inicio.mensagens[0]?.conteudo).toEqual({ papel: 'usuario', texto: (await tarefa(c)).tarefa.prompt });
    await c.http.post(c.rota).set(c.amb.auth).expect(409);

    const vistas = new Set<string>();
    // 1) Permissão para rodar `pnpm test`: aparece pendente, a tarefa fica "Aguardando você".
    const permissao = await proximaPergunta(c, vistas);
    expect(permissao.conteudo).toMatchObject({ tipo: 'permissao', ferramenta: 'Bash', resumo: 'pnpm test' });
    let s = await sessao(c);
    expect(s.sessao.estado).toBe('aguardando');
    expect(s.perguntas.filter((p) => p.estado === 'pendente').map((p) => p.id)).toEqual([permissao.id]);
    expect((await tarefa(c)).tarefa.status).toBe('aguardando');
    await responder(c, permissao.id, { tipo: 'ajuda', texto: 'tipo errado' }, 400);
    await responder(c, permissao.id, { tipo: 'permissao', decisao: 'permitir-sempre', motivo: '' });
    await responder(c, permissao.id, { tipo: 'permissao', decisao: 'permitir', motivo: '' }, 409);

    // 2) `pedir_ajuda`: a resposta volta para o agente pela ferramenta.
    const ajuda = await proximaPergunta(c, vistas);
    expect(ajuda.conteudo).toEqual({ tipo: 'ajuda', texto: 'Qual mensagem devo mostrar quando o cupom estiver vencido?' });
    expect((await tarefa(c)).tarefa.status).toBe('aguardando');
    await responder(c, ajuda.id, { tipo: 'ajuda', texto: 'Mostre "Cupom vencido".' });

    await estadoSessao(c, 'ociosa');
    const d = await tarefa(c);
    expect(d.tarefa.status).toBe('pronto');
    expect(d.etapas.every((e) => e.status === 'concluida')).toBe(true);
    // Status mudado pelo agente, com "Aguardando você" e a volta ao status anterior no meio.
    expect(d.historico.map((h) => `${h.para}:${h.origem ?? 'usuario'}`)).toEqual([
      'na-fila:usuario',
      'estudando:agente',
      'trabalhando:agente',
      'aguardando:agente',
      'trabalhando:sistema',
      'aguardando:agente',
      'trabalhando:sistema',
      'revisando:agente',
      'testando:agente',
      'pronto:agente',
    ]);
    expect(c.eventos).toContainEqual(
      expect.objectContaining({ tipo: 'tarefa.status', tarefaId: c.tarefaId, para: 'pronto', origem: 'agente' }),
    );

    s = await sessao(c);
    const textos = s.mensagens.map((m) => m.conteudo);
    expect(textos).toContainEqual({ papel: 'agente', texto: 'Obrigado. Vou seguir com: Mostre "Cupom vencido".' });
    expect(textos).toContainEqual({ papel: 'agente', texto: 'Pronto: todos os critérios de aceite foram atendidos.' });
    expect(textos).toContainEqual({ papel: 'ferramenta', nome: 'Bash', resumo: 'pnpm test' });
    expect(textos.filter((m) => m.papel === 'pergunta')).toHaveLength(2);
    expect(s.mensagens.map((m) => m.ordem)).toEqual(s.mensagens.map((_, i) => i + 1));
    expect(s.perguntas.map((p) => p.estado)).toEqual(['respondida', 'respondida']);
    expect(s.sessao.custoUsd).toBeCloseTo(0.001);
    expect(c.eventos.some((e) => e.tipo === 'sessao.delta')).toBe(true);

    // "Permitir sempre" ficou guardado na sessão.
    const banco = c.amb.app.get<Banco>(BANCO);
    expect(JSON.parse(banco.select().from(sessoes).get()!.regrasPermissao)).toEqual([{ ferramenta: 'Bash', conteudo: 'pnpm test:*' }]);

    // Entregáveis escritos e memória registrada no projeto.
    expect(await readFile(join(c.pasta, d.tarefa.pasta, 'estudo.md'), 'utf8')).toMatch(/Estudo/);
    const memoria = await readFile(join(c.pasta, '.bayeux/memoria/decisoes.md'), 'utf8');
    expect(memoria).toMatch(/### \d{4}-\d{2}-\d{2} — Cupom vencido mostra a mensagem combinada com o usuário/);
    expect(memoria).toContain(`_Registrado pelo agente na tarefa ${d.tarefa.codigo}._`);

    const lista = ListaSessoes.parse((await c.http.get('/sessoes?estado=ociosa').set(c.amb.auth).expect(200)).body);
    expect(lista).toEqual([
      expect.objectContaining({ codigo: d.tarefa.codigo, titulo: d.tarefa.titulo, status: 'pronto', perguntasPendentes: 0 }),
    ]);
    expect(ListaSessoes.parse((await c.http.get('/sessoes?estado=rodando,aguardando').set(c.amb.auth).expect(200)).body)).toEqual([]);
  });

  it('sessão persiste após reiniciar o daemon: pergunta expira e a resposta retoma a mesma sessão', async () => {
    const roteiros: Roteiros = {
      inicial: [
        { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'estudando' } },
        { tipo: 'bayeux', nome: 'pedir_ajuda', args: { pergunta: 'Qual ambiente?' } },
      ],
      seguinte: [{ tipo: 'texto', texto: 'Recebi: {mensagem}' }],
    };
    const c = await cenario(roteiros);
    await c.http.post(c.rota).set(c.amb.auth).expect(201);
    const pergunta = await proximaPergunta(c, new Set());
    const externa = (await sessao(c)).sessao.sessaoExterna;
    const antes = (await sessao(c)).mensagens.length;

    // Fecha o daemon com o agente esperando a resposta.
    await c.amb.fecharApp();

    const fake2 = new FakeProvider(roteiros);
    const reaberto = await abrir(fake2, c.amb);
    ambientes.push(reaberto.amb);
    const c2 = { ...reaberto, rota: c.rota };
    const s = await sessao(c2);
    expect(s.sessao.estado).toBe('interrompida');
    expect(s.sessao.sessaoExterna).toBe(externa);
    expect(s.perguntas).toEqual([expect.objectContaining({ id: pergunta.id, estado: 'expirada' })]);
    expect(s.mensagens.length).toBeGreaterThan(antes);
    expect(s.mensagens.at(-1)?.conteudo).toMatchObject({ papel: 'sistema', texto: expect.stringMatching(/app foi fechado/) });

    // Responder a pergunta expirada retoma a mesma sessão do provedor, levando a resposta como mensagem.
    await responder(c2, pergunta.id, { tipo: 'ajuda', texto: 'produção' });
    await estadoSessao(reaberto, 'ociosa');
    expect(fake2.chamadas).toEqual([
      { sessaoId: externa, retomada: true, mensagem: expect.stringMatching(/"Qual ambiente\?"\. A resposta é: produção/) },
    ]);
    const depois = await sessao(c2);
    expect(depois.perguntas[0]).toMatchObject({ estado: 'respondida', resposta: { tipo: 'ajuda', texto: 'produção' } });
    expect(depois.mensagens.at(-1)?.conteudo).toMatchObject({ papel: 'agente', texto: expect.stringMatching(/^Recebi: O app foi fechado/) });

    // Uma mensagem nova continua a conversa.
    await c2.http.post(`${c.rota}/mensagens`).set(reaberto.amb.auth).send({ texto: 'e agora?' }).expect(200);
    await esperar(() => fake2.chamadas.length === 2);
    await esperar(() => reaberto.eventos.some((e) => e.tipo === 'sessao.mensagem' && e.mensagem.conteudo.papel === 'agente' && e.mensagem.conteudo.texto === 'Recebi: e agora?'));
    expect(fake2.chamadas[1]).toEqual({ sessaoId: externa, retomada: true, mensagem: 'e agora?' });
  });

  it('interromper para o agente; uma mensagem nova retoma', async () => {
    const c = await cenario({ inicial: [{ tipo: 'texto', texto: 'trabalhando' }, { tipo: 'travar' }], seguinte: ROTEIRO_PADRAO.seguinte });
    await c.http.post(c.rota).set(c.amb.auth).expect(201);
    await esperar(() => c.eventos.some((e) => e.tipo === 'sessao.mensagem' && e.mensagem.conteudo.papel === 'agente'));
    const s = SessaoDetalhe.parse((await c.http.post(`${c.rota}/interromper`).set(c.amb.auth).expect(200)).body);
    expect(s.sessao.estado).toBe('interrompida');
    expect(s.mensagens.at(-1)?.conteudo).toEqual({ papel: 'sistema', nivel: 'info', texto: 'Agente interrompido. Envie uma mensagem para continuar.' });

    await c.http.post(`${c.rota}/mensagens`).set(c.amb.auth).send({ texto: 'continue' }).expect(200);
    await estadoSessao(c, 'ociosa');
    expect(c.fake.chamadas.map((ch) => ch.mensagem).at(-1)).toBe('continue');
    expect((await sessao(c)).mensagens.at(-1)?.conteudo).toEqual({ papel: 'agente', texto: 'Recebi: continue' });
  });

  it('mensagem enviada com o agente trabalhando vai na vez seguinte', async () => {
    const c = await cenario({
      inicial: [{ tipo: 'bayeux', nome: 'pedir_ajuda', args: { pergunta: 'Posso seguir?' } }],
      seguinte: ROTEIRO_PADRAO.seguinte,
    });
    await c.http.post(c.rota).set(c.amb.auth).expect(201);
    const p = await proximaPergunta(c, new Set());
    await c.http.post(`${c.rota}/mensagens`).set(c.amb.auth).send({ texto: 'use o tema escuro' }).expect(200);
    expect(c.fake.chamadas).toHaveLength(1);
    await responder(c, p.id, { tipo: 'ajuda', texto: 'pode' });
    await esperar(() => c.fake.chamadas.length === 2);
    await estadoSessao(c, 'ociosa');
    expect(c.fake.chamadas[1]).toMatchObject({ mensagem: 'use o tema escuro', retomada: true });
  });

  it('falha do provedor: sessão em erro, tarefa em Falhou e a mensagem no chat', async () => {
    const c = await cenario({ inicial: [{ tipo: 'falhar', mensagem: 'Claude Code sem login.' }], seguinte: [] });
    await c.http.post(c.rota).set(c.amb.auth).expect(201);
    await estadoSessao(c, 'erro');
    await esperar(() => c.eventos.some((e) => e.tipo === 'tarefa.status' && e.para === 'falhou'));
    const d = await tarefa(c);
    expect(d.historico.at(-1)).toMatchObject({ para: 'falhou', origem: 'sistema', motivo: 'Claude Code sem login.' });
    expect((await sessao(c)).mensagens.at(-1)?.conteudo).toEqual({ papel: 'sistema', nivel: 'erro', texto: 'Claude Code sem login.' });
  });

  it('concluir_etapa recusa entregável vazio e status fora do agente', async () => {
    const c = await cenario({
      inicial: [
        { tipo: 'bayeux', nome: 'concluir_etapa', args: { arquivo: 'estudo.md' } },
        { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'falhou' } },
      ],
      seguinte: [],
    });
    await c.http.post(c.rota).set(c.amb.auth).expect(201);
    await estadoSessao(c, 'ociosa');
    const d = await tarefa(c);
    expect(d.etapas.find((e) => e.etapa === 'estudo')?.status).toBe('pendente');
    expect(d.tarefa.status).toBe('na-fila');
  });

  it('modo plano: inicia planejando, aprovar o plano passa para aceitar edições e segue até Pronto', async () => {
    const c = await cenario();
    const inicio = SessaoDetalhe.parse((await c.http.post(c.rota).set(c.amb.auth).send({ modo: 'plano' }).expect(201)).body);
    expect(inicio.sessao.modo).toBe('plano');
    const vistas = new Set<string>();
    const plano = await proximaPergunta(c, vistas);
    expect(plano.conteudo).toEqual({ tipo: 'plano', plano: expect.stringMatching(/cupom vencido/) });
    expect((await tarefa(c)).tarefa.status).toBe('aguardando');
    // "Sempre" não vale para plano; a resposta é uma permissão.
    await responder(c, plano.id, { tipo: 'permissao', decisao: 'permitir-sempre', motivo: '' }, 400);
    await responder(c, plano.id, { tipo: 'ajuda', texto: 'ok' }, 400);
    await responder(c, plano.id, { tipo: 'permissao', decisao: 'permitir', motivo: '' });
    await esperar(() => c.eventos.some((e) => e.tipo === 'sessao.atualizada' && e.sessao.modo === 'aceitar-edicoes'));

    // O resto do roteiro: permissão do terminal e pedir_ajuda.
    await responder(c, (await proximaPergunta(c, vistas)).id, { tipo: 'permissao', decisao: 'permitir', motivo: '' });
    await responder(c, (await proximaPergunta(c, vistas)).id, { tipo: 'ajuda', texto: 'Cupom vencido' });
    await estadoSessao(c, 'ociosa');
    expect((await tarefa(c)).tarefa.status).toBe('pronto');
    const s = await sessao(c);
    expect(s.sessao.modo).toBe('aceitar-edicoes');
    expect(s.mensagens.map((m) => m.conteudo)).toContainEqual({ papel: 'sistema', nivel: 'info', texto: 'Modo: Aceitar edições.' });
  });

  it('trocar o modo com o agente trabalhando vale na hora; auto não pergunta o terminal', async () => {
    const c = await cenario({
      inicial: [{ tipo: 'bayeux', nome: 'pedir_ajuda', args: { pergunta: 'Posso seguir?' } }, { tipo: 'permissao', comando: 'pnpm test' }],
      seguinte: [],
    });
    await c.http.post(c.rota).set(c.amb.auth).expect(201);
    const p = await proximaPergunta(c, new Set());
    const s = SessaoDetalhe.parse((await c.http.post(`${c.rota}/modo`).set(c.amb.auth).send({ modo: 'auto' }).expect(200)).body);
    expect(s.sessao.modo).toBe('auto');
    expect(c.fake.modos).toEqual(['auto']);
    await c.http.post(`${c.rota}/modo`).set(c.amb.auth).send({ modo: 'pular' }).expect(400);
    await responder(c, p.id, { tipo: 'ajuda', texto: 'pode' });
    await estadoSessao(c, 'ociosa');
    expect((await sessao(c)).perguntas).toHaveLength(1);
  });

  it('plano aprovado depois de reiniciar: o agente volta fora do modo plano', async () => {
    const roteiros: Roteiros = { inicial: [{ tipo: 'plano', plano: 'Passo 1' }], seguinte: [{ tipo: 'texto', texto: 'Recebi: {mensagem}' }] };
    const c = await cenario(roteiros);
    await c.http.post(c.rota).set(c.amb.auth).send({ modo: 'plano' }).expect(201);
    const plano = await proximaPergunta(c, new Set());
    await c.amb.fecharApp();

    const fake2 = new FakeProvider(roteiros);
    const reaberto = await abrir(fake2, c.amb);
    ambientes.push(reaberto.amb);
    const c2 = { ...reaberto, rota: c.rota };
    await responder(c2, plano.id, { tipo: 'permissao', decisao: 'permitir', motivo: '' });
    await estadoSessao(reaberto, 'ociosa');
    expect((await sessao(c2)).sessao.modo).toBe('aceitar-edicoes');
    expect(fake2.chamadas[0]?.mensagem).toMatch(/aprovou este plano:\n\nPasso 1/);
  });

  it('valida a API', async () => {
    const c = await cenario();
    await c.http.post(`${c.rota}/mensagens`).set(c.amb.auth).send({ texto: 'oi' }).expect(404);
    await c.http.post(`${c.rota}/interromper`).set(c.amb.auth).expect(404);
    await c.http.post(`/projetos/${c.projetoId}/tarefas/00000000-0000-4000-8000-000000000000/sessao`).set(c.amb.auth).expect(404);
    await c.http.get('/sessoes').expect(401);
    await c.http.post(c.rota).set(c.amb.auth).expect(201);
    await c.http.post(`${c.rota}/mensagens`).set(c.amb.auth).send({ texto: '  ' }).expect(400);
    await c.http.post(`${c.rota}/perguntas/00000000-0000-4000-8000-000000000000`).set(c.amb.auth).send({ tipo: 'ajuda', texto: 'x' }).expect(404);
    await c.http.post(`${c.rota}/interromper`).set(c.amb.auth).expect(200);
  });
});

describe('memória do projeto', () => {
  it('insere a entrada no topo, antes das outras e fora do exemplo em bloco de código', () => {
    const atual = '# Decisões\n\n```markdown\n### AAAA-MM-DD — Exemplo\n```\n\n### 2026-01-01 — Antiga\n\ntexto\n';
    const novo = inserirEntrada(atual, '### 2026-12-13 — Nova\n\nnovo');
    expect(novo.indexOf('Nova')).toBeLessThan(novo.indexOf('Antiga'));
    expect(novo.indexOf('Exemplo')).toBeLessThan(novo.indexOf('Nova'));
    expect(inserirEntrada('# Vazio\n', '### x')).toBe('# Vazio\n\n### x\n');
  });

  it('cria o arquivo do assunto e recusa assunto sem letras', async () => {
    const amb = await criarAmbiente();
    ambientes.push(amb);
    const caminho = await registrarMemoria(amb.dirProjetos, 'Bugs conhecidos', 'O login cai no Safari. Contorno: recarregar.', 'T-003', new Date('2026-12-13T10:00:00Z'));
    expect(caminho).toBe('.bayeux/memoria/bugs-conhecidos.md');
    const texto = await readFile(join(amb.dirProjetos, caminho), 'utf8');
    expect(texto).toMatch(/^# Bugs conhecidos/);
    expect(texto).toContain('### 2026-12-13 — O login cai no Safari\n\nO login cai no Safari. Contorno: recarregar.');
    await expect(registrarMemoria(amb.dirProjetos, '!!!', 'x', 'T-003')).rejects.toThrow(/assunto/);
  });
});
