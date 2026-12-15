import { ArvoreLocal, Evento, ListaTarefas, NoDetalhe, PromptGerado, TarefaDetalhe, type LocalTarefa } from '@bayeux/core';
import { access, cp, mkdir, readFile, readdir } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { GrafoService } from '../src/grafo/grafo.service';
import { criarAmbiente, type Ambiente } from './ajudantes';

const EXEMPLOS = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos');

let amb: Ambiente;
let http: ReturnType<typeof request>;
let projetoId: string;
let pasta: string;
let rota: string;

const bug = {
  titulo: 'Total do carrinho errado com cupom',
  detalhes: { tipo: 'bug', atual: 'O total ignora o cupom', esperado: 'O total aplica o desconto', passos: '1. Aplique o cupom' },
};

beforeEach(async () => {
  amb = await criarAmbiente({ escutar: true });
  http = request(amb.app.getHttpServer());
  pasta = join(amb.dirProjetos, 'next-loja');
  await cp(join(EXEMPLOS, 'next-loja'), pasta, { recursive: true });
  const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: pasta }).expect(200);
  projetoId = body.projeto.id;
  pasta = body.projeto.caminho;
  rota = `/projetos/${projetoId}/tarefas`;
  await http.post(`/projetos/${projetoId}/grafo/indexar`).set(amb.auth).send({}).expect(202);
  await amb.app.get(GrafoService).aguardar(projetoId);
});
afterEach(async () => {
  await amb.fechar();
});

async function arvore(): Promise<ArvoreLocal> {
  return ArvoreLocal.parse((await http.get(`/projetos/${projetoId}/grafo/arvore-local`).set(amb.auth).expect(200)).body);
}

/** Tela do checkout escolhida no seletor "Onde". */
async function localCheckout(): Promise<LocalTarefa> {
  const ramo = (await arvore()).find((r) => r.tela.nome.toLowerCase().includes('checkout'));
  if (!ramo) throw new Error('tela do checkout não encontrada');
  return { noId: ramo.tela.id, tipo: 'tela', nome: ramo.tela.nome };
}

async function criar(corpo: object = {}): Promise<TarefaDetalhe> {
  const form = { ...bug, locais: [await localCheckout()], ...corpo };
  const previa = PromptGerado.parse((await http.post(`${rota}/prompt`).set(amb.auth).send(form).expect(200)).body);
  return TarefaDetalhe.parse((await http.post(rota).set(amb.auth).send({ ...form, prompt: previa.prompt }).expect(201)).body);
}

describe('árvore do seletor "Onde"', () => {
  it('telas com componentes e rotas de API alcançadas', async () => {
    const lista = await arvore();
    expect(lista.length).toBeGreaterThan(0);
    expect(lista.every((r) => r.tela.tipo === 'tela')).toBe(true);
    expect(lista.flatMap((r) => r.rotas).every((n) => n.tipo === 'rota-api')).toBe(true);
    const checkout = lista.find((r) => r.tela.nome.toLowerCase().includes('checkout'));
    expect(checkout?.componentes.length).toBeGreaterThan(0);
  });
});

describe('API das tarefas', () => {
  it('exige token e projeto válido', async () => {
    await http.get(rota).expect(401);
    await http.get('/projetos/nao-existe/tarefas').set(amb.auth).expect(404);
  });

  it('prévia cita notas e arquivos reais do grafo e não grava nada', async () => {
    const local = await localCheckout();
    const { body } = await http.post(`${rota}/prompt`).set(amb.auth).send({ ...bug, locais: [local] }).expect(200);
    const previa = PromptGerado.parse(body);
    expect(previa.codigo).toBe('T-001');

    const no = NoDetalhe.parse((await http.get(`/projetos/${projetoId}/grafo/nos/${local.noId}`).set(amb.auth).expect(200)).body);
    expect(previa.notas).toEqual([no.nota!.caminho]);
    expect(previa.arquivos).toEqual(no.no.arquivos.map((a) => a.caminho));
    expect(previa.prompt).toContain(`Contexto: leia ${no.nota!.caminho}`);
    expect(previa.prompt).toContain(`Arquivos prováveis: ${previa.arquivos.join(', ')}`);
    // Anti-alucinação: tudo que o prompt cita existe no projeto.
    for (const caminho of [...previa.notas, ...previa.arquivos]) await access(join(pasta, caminho));

    await expect(readdir(join(pasta, '.bayeux', 'tarefas'))).rejects.toThrow();
  });

  it('componente escolhido cita só o arquivo dele', async () => {
    const ramo = (await arvore()).find((r) => r.componentes.length > 0)!;
    const comp = ramo.componentes[0]!;
    const { body } = await http
      .post(`${rota}/prompt`)
      .set(amb.auth)
      .send({ ...bug, locais: [{ noId: ramo.tela.id, tipo: 'tela', nome: ramo.tela.nome, componente: comp.nome }] })
      .expect(200);
    expect(PromptGerado.parse(body).arquivos).toEqual([comp.arquivo]);
  });

  it('cria tarefa de bug com pasta, pedido.md e histórico de prompts', async () => {
    const { tarefa, etapas, historico } = await criar();
    expect(tarefa).toMatchObject({ codigo: 'T-001', numero: 1, tipo: 'bug', status: 'na-fila' });
    expect(tarefa.pasta).toBe('.bayeux/tarefas/T-001-total-do-carrinho-errado-com-cupom');
    expect(etapas.map((e) => e.etapa)).toEqual(['estudo', 'execucao', 'revisao', 'testes']);
    expect(etapas.every((e) => e.status === 'pendente')).toBe(true);
    expect(historico).toEqual([{ de: null, para: 'na-fila', em: tarefa.criadaEm }]);

    const dir = join(pasta, tarefa.pasta);
    expect((await readdir(dir)).sort()).toEqual(['estudo.md', 'execucao.md', 'pedido.md', 'revisao.md', 'testes.md']);
    const pedido = await readFile(join(dir, 'pedido.md'), 'utf8');
    expect(pedido).toBe(tarefa.prompt);
    expect(pedido).toMatch(/^# Tarefa T-001 — Bug: Total do carrinho errado com cupom\n/);
    expect(pedido).toMatch(/Contexto: leia \.bayeux\/grafo\/telas\/.+\.md/);
    expect(await readdir(join(pasta, '.bayeux', 'prompts'))).toHaveLength(1);
  });

  it('números sequenciais, contando pastas vindas do git', async () => {
    expect((await criar()).tarefa.codigo).toBe('T-001');
    await mkdir(join(pasta, '.bayeux', 'tarefas', 'T-007-de-outra-maquina'), { recursive: true });
    const segunda = (await criar({ titulo: 'Outra' })).tarefa;
    expect(segunda.codigo).toBe('T-008');
    expect(segunda.prompt).toMatch(/^# Tarefa T-008 — /);
    const lista = ListaTarefas.parse((await http.get(rota).set(amb.auth).expect(200)).body);
    expect(lista.map((t) => t.codigo)).toEqual(['T-001', 'T-008']);
  });

  it('prompt da prévia com número antigo recebe o número certo', async () => {
    const form = { ...bug, locais: [await localCheckout()] };
    const previa = PromptGerado.parse((await http.post(`${rota}/prompt`).set(amb.auth).send(form).expect(200)).body);
    await criar({ titulo: 'Primeira' });
    const { body } = await http.post(rota).set(amb.auth).send({ ...form, prompt: previa.prompt }).expect(201);
    const t = TarefaDetalhe.parse(body).tarefa;
    expect(t.codigo).toBe('T-002');
    expect(t.prompt).toMatch(/^# Tarefa T-002 — /);
    expect(t.prompt).toContain('.bayeux/tarefas/T-002-');
  });

  it('complexidade: sugestão do sistema ou escolha do usuário', async () => {
    const sugerida = (await criar()).tarefa;
    expect(sugerida.complexidade).toBe(sugerida.complexidadeSugerida);
    const escolhida = (await criar({ complexidade: 'complexa' })).tarefa;
    expect(escolhida.complexidade).toBe('complexa');
  });

  it('muda status livremente, registra histórico e emite eventos', async () => {
    const porta = (amb.app.getHttpServer().address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${porta}/eventos`, [`bayeux.${amb.token}`]);
    const eventos: Evento[] = [];
    ws.on('message', (d) => eventos.push(Evento.parse(JSON.parse(String(d)))));
    await new Promise((ok) => ws.on('open', ok));

    const { tarefa } = await criar();
    const url = `${rota}/${tarefa.id}/status`;
    await http.patch(url).set(amb.auth).send({ status: 'pronto' }).expect(200);
    await http.patch(url).set(amb.auth).send({ status: 'trabalhando' }).expect(200);
    const { body } = await http.patch(url).set(amb.auth).send({ status: 'trabalhando' }).expect(200);
    const detalhe = TarefaDetalhe.parse(body);
    expect(detalhe.tarefa.status).toBe('trabalhando');
    expect(detalhe.historico.map((h) => [h.de, h.para])).toEqual([
      [null, 'na-fila'],
      ['na-fila', 'pronto'],
      ['pronto', 'trabalhando'],
    ]);

    const filtradas = ListaTarefas.parse((await http.get(rota).query({ status: 'trabalhando' }).set(amb.auth).expect(200)).body);
    expect(filtradas.map((t) => t.id)).toEqual([tarefa.id]);
    await http.get(rota).query({ status: 'pronto' }).set(amb.auth).expect(200, []);

    await new Promise((r) => setTimeout(r, 100));
    ws.close();
    // v0.13: cada mudança de estado também move a tarefa de coluna no quadro local (`tarefa.coluna`).
    const tipos = eventos.map((e) => e.tipo).filter((t) => t.startsWith('tarefa.') && t !== 'tarefa.coluna');
    expect(tipos.filter((t) => t !== 'tarefa.atualizada')).toEqual(['tarefa.criada', 'tarefa.status', 'tarefa.status']);
    expect(eventos.filter((e) => e.tipo === 'tarefa.coluna')).toHaveLength(3);
  });

  it('edita o prompt: regrava pedido.md e guarda versão nova', async () => {
    const { tarefa } = await criar();
    const novo = `${tarefa.prompt}Observação: só no Safari.\n`;
    const { body } = await http.put(`${rota}/${tarefa.id}/prompt`).set(amb.auth).send({ prompt: novo }).expect(200);
    expect(TarefaDetalhe.parse(body).tarefa.prompt).toBe(novo);
    expect(await readFile(join(pasta, tarefa.pasta, 'pedido.md'), 'utf8')).toBe(novo);
    expect(await readdir(join(pasta, '.bayeux', 'prompts'))).toHaveLength(2);
  });

  it('erros: validação, tarefa e lugar inexistentes', async () => {
    await http.post(rota).set(amb.auth).send({ titulo: 'x', detalhes: { tipo: 'bug' }, prompt: 'p' }).expect(400);
    await http.post(`${rota}/prompt`).set(amb.auth).send({ ...bug, locais: [{ noId: 'tela-nao-existe', tipo: 'tela', nome: 'Fantasma' }] }).expect(400);
    await http.get(`${rota}/nao-e-uuid`).set(amb.auth).expect(404);
    await http.get(`${rota}/7f0c1a8e-4a51-4b7b-9f63-0a1c2d3e4f50`).set(amb.auth).expect(404);
    const { tarefa } = await criar();
    await http.patch(`${rota}/${tarefa.id}/status`).set(amb.auth).send({ status: 'feito' }).expect(400);
  });
});
