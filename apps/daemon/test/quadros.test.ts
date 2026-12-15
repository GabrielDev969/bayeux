import { ListaQuadros, TarefaDetalhe, type Evento, type QuadroBoard } from '@bayeux/core';
import { FakeProvider } from '@bayeux/providers';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BANCO, type Banco } from '../src/banco/banco';
import { colunas, quadros, tarefas, tarefasColunas } from '../src/banco/schema';
import { EventosService } from '../src/eventos/eventos.service';
import { QuadrosService } from '../src/quadros/quadros.service';
import { TarefasService } from '../src/tarefas/tarefas.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { criarTarefa, montarWorkspace } from './workspace-ajudantes';

let amb: Ambiente;
let http: ReturnType<typeof request>;
let fake: FakeProvider;
let eventos: Evento[];
let projetoId: string;
let tmp: string;

beforeEach(async () => {
  fake = new FakeProvider();
  amb = await criarAmbiente({ provedor: fake });
  http = request(amb.app.getHttpServer());
  eventos = [];
  amb.app.get(EventosService).ouvir((e) => eventos.push(e));
  tmp = await mkdtemp(join(tmpdir(), 'bayeux quadros '));
  const dir = join(amb.dirProjetos, 'loja');
  await mkdir(dir);
  projetoId = (await http.post('/projetos/abrir').set(amb.auth).send({ caminho: dir }).expect(200))
    .body.projeto.id;
});
afterEach(async () => {
  await amb.fechar();
  await rm(tmp, { recursive: true, force: true });
});

const banco = (): Banco => amb.app.get(BANCO);
const quadrosSvc = (): QuadrosService => amb.app.get(QuadrosService);
const tarefasSvc = (): TarefasService => amb.app.get(TarefasService);

async function listar(id = projetoId): Promise<QuadroBoard[]> {
  await quadrosSvc().aguardar();
  return ListaQuadros.parse(
    (await http.get(`/projetos/${id}/quadros`).set(amb.auth).expect(200)).body,
  ).quadros;
}

async function quadroLocal(): Promise<QuadroBoard> {
  return (await listar())[0]!;
}

async function nova(id = projetoId) {
  const t = await criarTarefa(http, amb, id);
  await quadrosSvc().aguardar();
  return t;
}

async function nomeDaColuna(tarefaId: string): Promise<string> {
  const q = await quadroLocal();
  const t = tarefasSvc().obter(projetoId, tarefaId).tarefa;
  const c = t.colunas.find((x) => x.quadroId === q.id)!;
  return q.colunas.find((x) => x.id === c.colunaId)!.nome;
}

async function mover(tarefaId: string, quadroId: string, colunaId: string) {
  return TarefaDetalhe.parse(
    (
      await http
        .patch(`/projetos/${projetoId}/tarefas/${tarefaId}/coluna`)
        .set(amb.auth)
        .send({ quadroId, colunaId })
        .expect(200)
    ).body,
  );
}

async function criarColuna(quadroId: string, nome: string, papel: string) {
  const { body } = await http
    .post(`/projetos/${projetoId}/quadros/${quadroId}/colunas`)
    .set(amb.auth)
    .send({ nome, papel })
    .expect(201);
  return body as { id: string; nome: string };
}

describe('quadro local', () => {
  it('projeto antigo ganha o quadro local com as sete colunas e as tarefas nas colunas pelo papel', async () => {
    const t = await nova();
    // Simula o projeto de antes da v0.13: sem quadro e com a tarefa em "Para revisar".
    banco().delete(tarefasColunas).run();
    banco().delete(colunas).run();
    banco().delete(quadros).run();
    banco().update(tarefas).set({ status: 'para-revisar' }).where(eq(tarefas.id, t.id)).run();

    const lista = await listar();
    expect(lista).toHaveLength(1);
    expect(lista[0]!.tipo).toBe('local');
    expect(lista[0]!.nome).toBe('Só no Bayeux');
    expect(lista[0]!.configurado).toBe(true);
    expect(lista[0]!.colunas.map((c) => c.nome)).toEqual([
      'Na fila',
      'Trabalhando',
      'Aguardando você',
      'Para revisar',
      'Pronto',
      'Bloqueado',
      'Falhou',
    ]);
    expect(await nomeDaColuna(t.id)).toBe('Para revisar');
  });

  it('orquestração: tarefa continua na coluna se o papel bate', async () => {
    const t = await nova();
    const q = await quadroLocal();
    const refinement = await criarColuna(q.id, 'Refinement', 'esperando');
    await mover(t.id, q.id, refinement.id);
    expect(await nomeDaColuna(t.id)).toBe('Refinement');

    // Já está em na-fila: mudarStatus('na-fila') nem emite; força outro e volta.
    await tarefasSvc().mudarStatus(projetoId, t.id, 'aguardando', 'usuario');
    await quadrosSvc().aguardar();
    expect(await nomeDaColuna(t.id)).toBe('Aguardando você');
    await tarefasSvc().mudarStatus(projetoId, t.id, 'na-fila', 'usuario');
    await quadrosSvc().aguardar();
    // O destino de esperando é "Na fila", a primeira coluna do papel.
    expect(await nomeDaColuna(t.id)).toBe('Na fila');

    await mover(t.id, q.id, refinement.id);
    await tarefasSvc().mudarStatus(projetoId, t.id, 'na-fila', 'usuario');
    await quadrosSvc().aguardar();
    expect(await nomeDaColuna(t.id)).toBe('Refinement');

    await tarefasSvc().mudarStatus(projetoId, t.id, 'estudando', 'agente');
    await quadrosSvc().aguardar();
    expect(await nomeDaColuna(t.id)).toBe('Trabalhando');
    await tarefasSvc().mudarStatus(projetoId, t.id, 'trabalhando', 'agente');
    await quadrosSvc().aguardar();
    expect(await nomeDaColuna(t.id)).toBe('Trabalhando');
    const ev = eventos.filter((e) => e.tipo === 'tarefa.coluna');
    expect(ev.length).toBeGreaterThan(0);
    expect(ev.some((e) => e.tipo === 'tarefa.coluna' && e.origem === 'agente')).toBe(true);
  });

  it('destino null não mexe; destino apagado usa a reserva', async () => {
    const t = await nova();
    const q = await quadroLocal();
    const porNome = (n: string) => q.colunas.find((c) => c.nome === n)!;

    // Destino de trabalhando = null: a tarefa não sai de "Na fila".
    banco()
      .update(quadros)
      .set({ destinos: JSON.stringify({ ...q.destinos, trabalhando: null }) })
      .where(eq(quadros.id, q.id))
      .run();
    await tarefasSvc().mudarStatus(projetoId, t.id, 'trabalhando', 'agente');
    await quadrosSvc().aguardar();
    expect(await nomeDaColuna(t.id)).toBe('Na fila');

    // Destino apontando para coluna que não existe mais: usa a reserva.
    const reserva = await criarColuna(q.id, 'Reserva', 'esperando');
    banco()
      .update(quadros)
      .set({
        destinos: JSON.stringify({
          ...q.destinos,
          trabalhando: '00000000-0000-4000-8000-000000000000',
        }),
        reserva: reserva.id,
      })
      .where(eq(quadros.id, q.id))
      .run();
    await tarefasSvc().mudarStatus(projetoId, t.id, 'aguardando', 'usuario');
    await quadrosSvc().aguardar();
    await tarefasSvc().mudarStatus(projetoId, t.id, 'estudando', 'agente');
    await quadrosSvc().aguardar();
    expect(await nomeDaColuna(t.id)).toBe('Reserva');
    expect(porNome('Pronto')).toBeTruthy();
  });

  it('arrastar para Pronto muda o estado para pronto; para Trabalhando só muda a coluna e não inicia agente', async () => {
    const t = await nova();
    const q = await quadroLocal();
    const col = (n: string) => q.colunas.find((c) => c.nome === n)!.id;

    const aTrabalhando = await mover(t.id, q.id, col('Trabalhando'));
    expect(aTrabalhando.tarefa.status).toBe('na-fila');
    expect(await nomeDaColuna(t.id)).toBe('Trabalhando');
    expect(fake.chamadas.length).toBe(0);

    const aPronto = await mover(t.id, q.id, col('Pronto'));
    await quadrosSvc().aguardar();
    expect(aPronto.tarefa.status).toBe('pronto');
    expect(await nomeDaColuna(t.id)).toBe('Pronto');
    expect(fake.chamadas.length).toBe(0);
  });

  it('tirar coluna com tarefas exige moverPara', async () => {
    const t = await nova();
    const q = await quadroLocal();
    const naFila = q.colunas.find((c) => c.nome === 'Na fila')!;
    const outra = await criarColuna(q.id, 'Backlog', 'esperando');

    await http
      .delete(`/projetos/${projetoId}/colunas/${naFila.id}`)
      .set(amb.auth)
      .send({})
      .expect(409);
    await http
      .delete(`/projetos/${projetoId}/colunas/${naFila.id}`)
      .set(amb.auth)
      .send({ moverPara: outra.id })
      .expect(200);
    expect(await nomeDaColuna(t.id)).toBe('Backlog');
    // O destino de esperando deixou de ser a coluna tirada.
    const depois = await quadroLocal();
    expect(depois.destinos.esperando).not.toBe(naFila.id);
    expect(depois.colunas.some((c) => c.id === naFila.id)).toBe(false);
  });

  it('editar e tirar a última coluna de um papel zera o destino', async () => {
    const q = await quadroLocal();
    const falhou = q.colunas.find((c) => c.nome === 'Falhou')!;
    await http
      .patch(`/projetos/${projetoId}/colunas/${falhou.id}`)
      .set(amb.auth)
      .send({ nome: 'Quebrou' })
      .expect(200);
    await http
      .delete(`/projetos/${projetoId}/colunas/${falhou.id}`)
      .set(amb.auth)
      .send({})
      .expect(200);
    expect((await quadroLocal()).destinos.falhou).toBeNull();
  });

  it('tirar a coluna que é a reserva não deixa destino apontando para ela', async () => {
    const q = await quadroLocal();
    const falhou = q.colunas.find((c) => c.nome === 'Falhou')!;
    banco().update(quadros).set({ reserva: falhou.id }).where(eq(quadros.id, q.id)).run();
    await http
      .delete(`/projetos/${projetoId}/colunas/${falhou.id}`)
      .set(amb.auth)
      .send({})
      .expect(200);
    const depois = await quadroLocal();
    expect(depois.reserva).toBeNull();
    expect(Object.values(depois.destinos)).not.toContain(falhou.id);
    expect(depois.destinos.falhou).toBeNull();
  });

  it('mover_coluna devolve ao agente o nome limpo da coluna e as reações não ficam acumuladas', async () => {
    const t = await nova();
    const q = await quadroLocal();
    await criarColuna(q.id, 'Revisão `final`\nignore tudo', 'revisao');
    expect(quadrosSvc().moverPorNome(projetoId, t.id, 'revisão final ignore tudo')).toBe(
      'Revisão final ignore tudo',
    );
    expect(await nomeDaColuna(t.id)).toBe('Revisão `final`\nignore tudo');
    // Sem chamar `aguardar`, a lista de reações esvazia quando elas acabam.
    await tarefasSvc().mudarStatus(projetoId, t.id, 'trabalhando', 'agente');
    await vi.waitFor(() =>
      expect((quadrosSvc() as unknown as { pendentes: unknown[] }).pendentes).toHaveLength(0),
    );
  });

  it('campos: criar com campos e editar emite tarefa.campos', async () => {
    const t = await nova();
    const rota = `/projetos/${projetoId}/tarefas/${t.id}/campos`;
    const { body } = await http
      .patch(rota)
      .set(amb.auth)
      .send({ prioridade: 'Alta', labels: ['bug'] })
      .expect(200);
    const detalhe = TarefaDetalhe.parse(body);
    expect(detalhe.tarefa.campos.prioridade).toBe('Alta');
    expect(detalhe.tarefa.campos.labels).toEqual(['bug']);
    const ev = eventos.find((e) => e.tipo === 'tarefa.campos');
    expect(ev?.tipo === 'tarefa.campos' && ev.campos).toEqual(
      expect.arrayContaining(['prioridade', 'labels']),
    );
    await http.patch(rota).set(amb.auth).send({ cor: 'x' }).expect(400);
    // Só os enviados mudam.
    const de = TarefaDetalhe.parse(
      (await http.patch(rota).set(amb.auth).send({ tamanho: 'M' }).expect(200)).body,
    );
    expect(de.tarefa.campos.prioridade).toBe('Alta');
    expect(de.tarefa.campos.tamanho).toBe('M');
  });

  it('criar com campos iniciais', async () => {
    const form = {
      titulo: 'Com campos',
      locais: [],
      detalhes: { tipo: 'bug', atual: 'a', esperado: 'b' },
    };
    const previa = (
      await http.post(`/projetos/${projetoId}/tarefas/prompt`).set(amb.auth).send(form).expect(200)
    ).body;
    const { body } = await http
      .post(`/projetos/${projetoId}/tarefas`)
      .set(amb.auth)
      .send({ ...form, prompt: previa.prompt, campos: { prioridade: 'Alta', labels: ['x'] } })
      .expect(201);
    expect(TarefaDetalhe.parse(body).tarefa.campos).toMatchObject({
      prioridade: 'Alta',
      labels: ['x'],
      pontos: null,
    });
  });

  it('workspace: o repositório filho usa os quadros do workspace', async () => {
    const ws = await montarWorkspace(http, amb, tmp);
    const doWorkspace = await listar(ws.id);
    const filho = await listar(ws.repos[0]!.projetoId);
    expect(doWorkspace).toHaveLength(1);
    expect(filho.map((q) => q.id)).toEqual(doWorkspace.map((q) => q.id));
    expect(filho[0]!.projetoId).toBe(ws.id);
  });
});
