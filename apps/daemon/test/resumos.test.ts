import { EstadoResumos, NoDetalhe } from '@bayeux/core';
import { FakeProvider } from '@bayeux/providers';
import { appendFile, cp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { GrafoService } from '../src/grafo/grafo.service';
import { ResumosService } from '../src/grafo/resumos.service';
import { criarAmbiente, type Ambiente } from './ajudantes';

const EXEMPLOS = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos');
const ambientes: Ambiente[] = [];
afterEach(async () => {
  for (const a of ambientes.splice(0)) await a.fechar();
});

async function preparar() {
  const fake = new FakeProvider();
  const amb = await criarAmbiente({ provedor: fake });
  ambientes.push(amb);
  const http = request(amb.app.getHttpServer());
  const pasta = join(amb.dirProjetos, 'next-loja');
  await cp(join(EXEMPLOS, 'next-loja'), pasta, { recursive: true });
  const projetoId = (await http.post('/projetos/abrir').set(amb.auth).send({ caminho: pasta }).expect(200)).body.projeto.id as string;
  const grafo = amb.app.get(GrafoService);
  const resumos = amb.app.get(ResumosService);
  resumos.esperaAutomaticoMs = 0;
  await http.post(`/projetos/${projetoId}/grafo/indexar`).set(amb.auth).send({}).expect(202);
  await grafo.aguardar(projetoId);
  return { amb, http, fake, pasta, projetoId, grafo, resumos, rota: `/projetos/${projetoId}/grafo/resumos` };
}

describe('resumos do grafo com IA', () => {
  it('estima, resume nós e features com o modelo certo, grava nas notas e na visão geral, e só refaz o que mudou', async () => {
    const { amb, http, fake, pasta, projetoId, grafo, resumos, rota } = await preparar();
    await http.get(rota).expect(401);
    const antes = EstadoResumos.parse((await http.get(rota).set(amb.auth).expect(200)).body);
    expect(antes).toMatchObject({ rodando: false, automaticos: false, resumidos: 0 });
    expect(antes.pendentes).toBeGreaterThan(3);
    expect(antes.estimativaUsd).toBeGreaterThan(0);

    const iniciado = EstadoResumos.parse((await http.post(rota).set(amb.auth).expect(202)).body);
    expect(iniciado).toMatchObject({ rodando: true, automaticos: true });
    await http.post(rota).set(amb.auth).expect(409);
    await resumos.aguardar(projetoId);
    const depois = EstadoResumos.parse((await http.get(rota).set(amb.auth).expect(200)).body);
    expect(depois).toMatchObject({ rodando: false, pendentes: 0, resumidos: antes.pendentes, feitos: antes.pendentes + 1, erro: null });
    expect(depois.custoUsd).toBeGreaterThan(0);

    // Modelo pequeno nos nós (só com o código deles, fora do projeto), maior nas features e na visão geral.
    const modelos = new Set(fake.resumos.map((r) => r.modelo));
    expect(modelos).toEqual(new Set(['haiku', 'sonnet']));
    expect(fake.resumos.every((r) => r.cwd === amb.dirBase)).toBe(true);
    const grafoLido = (await http.get(`/projetos/${projetoId}/grafo`).set(amb.auth).expect(200)).body as { nos: { id: string; tipo: string }[] };
    const comum = grafoLido.nos.find((n) => n.tipo !== 'feature')!;
    const detalhe = NoDetalhe.parse((await http.get(`/projetos/${projetoId}/grafo/nos/${comum.id}`).set(amb.auth).expect(200)).body);
    expect(detalhe.nota?.corpo).toContain('## Resumo');
    expect(detalhe.nota?.corpo).toContain('Resumo simulado (haiku)');
    expect(await readFile(join(pasta, '.bayeux/grafo/visao-geral.md'), 'utf8')).toContain('Resumo simulado (sonnet)');

    // Uma reindexação completa mantém os resumos nas notas.
    await http.post(`/projetos/${projetoId}/grafo/indexar`).set(amb.auth).send({ completo: true }).expect(202);
    await grafo.aguardar(projetoId);
    const relido = NoDetalhe.parse((await http.get(`/projetos/${projetoId}/grafo/nos/${comum.id}`).set(amb.auth).expect(200)).body);
    expect(relido.nota?.corpo).toContain('## Resumo');

    // Mudar um arquivo: só os nós dele são resumidos de novo, sozinhos.
    const arquivo = detalhe.no.arquivos[0]!.caminho;
    const chamadasAntes = fake.resumos.length;
    await appendFile(join(pasta, arquivo), '\nexport const novo = 1;\n');
    await http.post(`/projetos/${projetoId}/grafo/indexar`).set(amb.auth).send({}).expect(202);
    await grafo.aguardar(projetoId);
    await new Promise((r) => setTimeout(r, 20));
    await resumos.aguardar(projetoId);
    const novas = fake.resumos.slice(chamadasAntes);
    expect(novas.length).toBeGreaterThanOrEqual(1);
    expect(novas.length).toBeLessThan(antes.pendentes);
    expect(novas.some((r) => r.prompt.includes('export const novo = 1;'))).toBe(true);
    expect(EstadoResumos.parse((await http.get(rota).set(amb.auth).expect(200)).body).pendentes).toBe(0);

    // Desligado, mudar não gasta nada.
    await http.put(`${rota}/automaticos`).set(amb.auth).send({ ligado: false }).expect(200);
    const chamadasDesligado = fake.resumos.length;
    await appendFile(join(pasta, arquivo), '\nexport const outro = 2;\n');
    await http.post(`/projetos/${projetoId}/grafo/indexar`).set(amb.auth).send({}).expect(202);
    await grafo.aguardar(projetoId);
    await new Promise((r) => setTimeout(r, 20));
    await resumos.aguardar(projetoId);
    expect(fake.resumos.length).toBe(chamadasDesligado);
    expect(EstadoResumos.parse((await http.get(rota).set(amb.auth).expect(200)).body).pendentes).toBeGreaterThan(0);
  });

  it('cancelar para a rodada e guarda o que já foi feito', async () => {
    const { amb, http, projetoId, resumos, rota } = await preparar();
    await http.post(rota).set(amb.auth).expect(202);
    await http.post(`${rota}/cancelar`).set(amb.auth).expect(200);
    await resumos.aguardar(projetoId);
    const estado = EstadoResumos.parse((await http.get(rota).set(amb.auth).expect(200)).body);
    expect(estado.rodando).toBe(false);
    expect(estado.erro).toBe('Cancelado.');
    expect(estado.pendentes).toBeGreaterThan(0);
  });
});
