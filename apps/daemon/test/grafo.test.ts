import { Evento, Grafo, NoDetalhe } from '@bayeux/core';
import { appendFile, cp } from 'node:fs/promises';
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
let grafo: GrafoService;

async function esperar(condicao: () => boolean, ms = 8000): Promise<void> {
  const inicio = Date.now();
  while (!condicao()) {
    if (Date.now() - inicio > ms) throw new Error('tempo esgotado');
    await new Promise((r) => setTimeout(r, 25));
  }
}

function conectar(): Promise<{ ws: WebSocket; eventos: Evento[] }> {
  const porta = (amb.app.getHttpServer().address() as AddressInfo).port;
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${porta}/eventos`, [`bayeux.${amb.token}`]);
    const eventos: Evento[] = [];
    ws.on('message', (dados) => eventos.push(Evento.parse(JSON.parse(String(dados)))));
    ws.on('open', () => resolve({ ws, eventos }));
    ws.on('error', reject);
  });
}

async function indexarEEsperar(): Promise<void> {
  await http.post(`/projetos/${projetoId}/grafo/indexar`).set(amb.auth).send({}).expect(202);
  await grafo.aguardar(projetoId);
}

beforeEach(async () => {
  amb = await criarAmbiente({ escutar: true });
  http = request(amb.app.getHttpServer());
  grafo = amb.app.get(GrafoService);
  pasta = join(amb.dirProjetos, 'next-loja');
  await cp(join(EXEMPLOS, 'next-loja'), pasta, { recursive: true });
  const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: pasta }).expect(200);
  projetoId = body.projeto.id;
});
afterEach(async () => {
  await amb.fechar();
});

describe('grafo do projeto', () => {
  it('exige token e projeto existente', async () => {
    await http.get(`/projetos/${projetoId}/grafo`).expect(401);
    await http.get('/projetos/00000000-0000-4000-8000-000000000000/grafo').set(amb.auth).expect(404);
    await http.post('/projetos/nao-existe/grafo/indexar').set(amb.auth).expect(404);
  });

  it('antes de indexar, o grafo vem vazio com status "nunca"', async () => {
    const { body } = await http.get(`/projetos/${projetoId}/grafo`).set(amb.auth).expect(200);
    expect(Grafo.parse(body)).toMatchObject({ nos: [], arestas: [], estado: { status: 'nunca' } });
  });

  it('indexa em segundo plano e devolve nós e arestas, com filtro por tipo', async () => {
    const { body: estado } = await http.post(`/projetos/${projetoId}/grafo/indexar`).set(amb.auth).expect(202);
    expect(estado.status).toBe('indexando');
    await grafo.aguardar(projetoId);

    const { body } = await http.get(`/projetos/${projetoId}/grafo`).set(amb.auth).expect(200);
    const completo = Grafo.parse(body);
    expect(completo.estado).toMatchObject({ status: 'pronto', totalNos: completo.nos.length, erro: null });
    expect(completo.nos.map((n) => n.id)).toContain('tela-checkout');
    expect(completo.arestas).toContainEqual(
      expect.objectContaining({ origem: 'tela-checkout', destino: 'rota-api-post-api-pagamentos', tipo: 'chama' }),
    );

    const { body: telas } = await http.get(`/projetos/${projetoId}/grafo?tipos=tela,rota-api`).set(amb.auth).expect(200);
    const filtrado = Grafo.parse(telas);
    expect(new Set(filtrado.nos.map((n) => n.tipo))).toEqual(new Set(['tela', 'rota-api']));
    expect(filtrado.arestas.every((a) => a.origem.startsWith('tela') || a.origem.startsWith('rota'))).toBe(true);

    await http.get(`/projetos/${projetoId}/grafo?tipos=arquivo`).set(amb.auth).expect(400);
  });

  it('abre um nó com a nota, os arquivos e as ligações de entrada e saída', async () => {
    await indexarEEsperar();
    const { body } = await http.get(`/projetos/${projetoId}/grafo/nos/rota-api-post-api-pagamentos`).set(amb.auth).expect(200);
    const detalhe = NoDetalhe.parse(body);
    expect(detalhe.no.arquivos).toEqual([{ caminho: 'src/app/api/pagamentos/route.ts', linhas: [6, 10] }]);
    expect(detalhe.nota).toMatchObject({
      caminho: '.bayeux/grafo/rotas-api/rota-api-post-api-pagamentos.md',
      frontmatter: { id: 'rota-api-post-api-pagamentos', tipo: 'rota-api' },
    });
    expect(detalhe.nota!.corpo).toContain('# Rota de API: POST /api/pagamentos');
    expect(detalhe.entrada.map((a) => a.origem)).toEqual(['tela-checkout']);
    expect(detalhe.saida.map((a) => a.destino).sort()).toEqual(['modulo-lib', 'servico-externo-stripe']);

    await http.get(`/projetos/${projetoId}/grafo/nos/nao-existe`).set(amb.auth).expect(404);
  });

  it('busca por nome sem diferenciar maiúsculas e acentos', async () => {
    await indexarEEsperar();
    const { body } = await http.get(`/projetos/${projetoId}/grafo/busca?q=CHÉCKOUT`).set(amb.auth).expect(200);
    expect(body.map((n: { id: string }) => n.id)).toEqual(['tela-checkout', 'modulo-components-checkout']);
    await http.get(`/projetos/${projetoId}/grafo/busca?q=`).set(amb.auth).expect(400);
  });

  it('emite iniciada, progresso, concluída e nós atualizados pelo WebSocket', async () => {
    const { ws, eventos } = await conectar();
    await indexarEEsperar();
    await esperar(() => eventos.some((e) => e.tipo === 'grafo.nos.atualizados'));
    const tipos = eventos.map((e) => e.tipo).filter((t) => t.startsWith('grafo.'));
    expect(tipos[0]).toBe('grafo.indexacao.iniciada');
    expect(tipos).toContain('grafo.indexacao.progresso');
    expect(tipos.slice(-2)).toEqual(['grafo.indexacao.concluida', 'grafo.nos.atualizados']);
    const concluida = eventos.find((e) => e.tipo === 'grafo.indexacao.concluida');
    expect(concluida).toMatchObject({ projetoId, estado: { status: 'pronto' } });
    ws.close();
  });

  it('observa a pasta: mudar um arquivo marca e depois atualiza só os nós dele', async () => {
    await indexarEEsperar();
    const antes = NoDetalhe.parse((await http.get(`/projetos/${projetoId}/grafo/nos/tela-inicio`).set(amb.auth)).body);
    const { ws, eventos } = await conectar();

    await appendFile(join(pasta, 'src/lib/dinheiro.ts'), '\nexport const UM_REAL = 100;\n');

    await esperar(() => eventos.some((e) => e.tipo === 'grafo.nos.atualizados'));
    const marcados = eventos.find((e) => e.tipo === 'grafo.nos.desatualizados');
    expect(marcados).toEqual({ tipo: 'grafo.nos.desatualizados', projetoId, ids: ['modulo-lib'] });
    const atualizados = eventos.find((e) => e.tipo === 'grafo.nos.atualizados');
    expect(atualizados).toEqual({
      tipo: 'grafo.nos.atualizados',
      projetoId,
      alterados: { criados: [], atualizados: ['modulo-lib'], removidos: [] },
    });

    const depois = NoDetalhe.parse((await http.get(`/projetos/${projetoId}/grafo/nos/tela-inicio`).set(amb.auth)).body);
    expect(depois.no).toEqual(antes.no);
    const lib = NoDetalhe.parse((await http.get(`/projetos/${projetoId}/grafo/nos/modulo-lib`).set(amb.auth)).body);
    expect(lib.no.desatualizado).toBe(false);
    expect(lib.no.simbolos.map((s) => s.nome)).toContain('UM_REAL');
    ws.close();
  });

  it('aviso do observador sem mudança real (como a repetição do FSEvents no macOS) não marca nem reindexa', async () => {
    await indexarEEsperar();
    const { ws, eventos } = await conectar();
    const observador = grafo as unknown as { aoMudarArquivos(id: string, caminhos: string[]): Promise<void> };

    await observador.aoMudarArquivos(projetoId, ['src/lib/dinheiro.ts', 'src/app/page.tsx', 'arquivo-que-nunca-existiu.ts']);
    await grafo.aguardar(projetoId);
    await new Promise((r) => setTimeout(r, 100));
    expect(eventos.filter((e) => e.tipo.startsWith('grafo.'))).toEqual([]);

    // Um arquivo novo, sem nó ainda, reindexa sem marcar nada.
    await appendFile(join(pasta, 'src/lib/novo.ts'), 'export const X = 1;\n');
    await observador.aoMudarArquivos(projetoId, ['src/lib/novo.ts']);
    await esperar(() => eventos.some((e) => e.tipo === 'grafo.nos.atualizados'));
    expect(eventos.some((e) => e.tipo === 'grafo.nos.desatualizados')).toBe(false);
    expect(eventos.find((e) => e.tipo === 'grafo.nos.atualizados')).toMatchObject({ alterados: { atualizados: ['modulo-lib'] } });
    ws.close();
  });

  it('remover o projeto apaga o grafo dele', async () => {
    await indexarEEsperar();
    await http.delete(`/projetos/${projetoId}`).set(amb.auth).expect(204);
    await http.get(`/projetos/${projetoId}/grafo`).set(amb.auth).expect(404);
  });

  it('reabrir um projeto já indexado reindexa em segundo plano', async () => {
    await indexarEEsperar();
    const { ws, eventos } = await conectar();
    await http.post('/projetos/abrir').set(amb.auth).send({ caminho: pasta }).expect(200);
    await esperar(() => eventos.some((e) => e.tipo === 'grafo.indexacao.concluida'));
    await grafo.aguardar(projetoId);
    ws.close();
  });
});
