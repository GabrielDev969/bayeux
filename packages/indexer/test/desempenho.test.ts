import { appendFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { indexar, type ResultadoIndexacao } from '../src/index.js';
import { gerarProjetoSintetico } from './gerador.js';

/** Meta do "Pronto quando" da v0.2: projeto de tamanho real em menos de 1 minuto. */
const META_MS = 60_000;

describe('desempenho: projeto sintético de ~2.000 arquivos', () => {
  let base: string;
  let raiz: string;
  let total: number;
  let primeira: ResultadoIndexacao;

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), 'bayeux-desempenho-'));
    raiz = join(base, 'projeto');
    total = await gerarProjetoSintetico(raiz, 2000);
  });
  afterAll(() => rm(base, { recursive: true, force: true }));

  it('indexa tudo em menos de 1 minuto', async () => {
    primeira = await indexar(raiz);
    console.info(`sintético: ${primeira.totalArquivos} arquivos, ${primeira.nos.length} nós, ${primeira.arestas.length} arestas em ${primeira.duracaoMs} ms`);
    expect(total).toBeGreaterThanOrEqual(2000);
    expect(primeira.totalArquivos).toBe(total);
    expect(primeira.nos.length).toBeGreaterThan(1000);
    expect(primeira.duracaoMs).toBeLessThan(META_MS);
  });

  it('reindexa uma mudança em poucos segundos, atualizando só os nós do arquivo', async () => {
    await appendFile(join(raiz, 'apps/api/src/recurso7/recurso7.service.ts'), '\nexport const extra = 1;\n');
    const segunda = await indexar(raiz, { cache: primeira.cache });
    console.info(`incremental: ${segunda.duracaoMs} ms`);
    expect(segunda.alterados).toEqual({ criados: [], atualizados: ['modulo-recurso7'], removidos: [] });
    expect(segunda.duracaoMs).toBeLessThan(10_000);
  });
});

/** Projeto real do usuário: `BAYEUX_PROJETO_REAL=/caminho pnpm --filter @bayeux/indexer test desempenho`. */
describe.skipIf(!process.env.BAYEUX_PROJETO_REAL)('desempenho: projeto real (BAYEUX_PROJETO_REAL)', () => {
  let notas: string;
  beforeAll(async () => {
    notas = await mkdtemp(join(tmpdir(), 'bayeux-notas-reais-'));
  });
  afterAll(() => rm(notas, { recursive: true, force: true }));

  it('indexa em menos de 1 minuto sem escrever nada no projeto', async () => {
    // As notas vão para uma pasta temporária: o teste nunca grava no projeto real.
    const r = await indexar(process.env.BAYEUX_PROJETO_REAL!, { destinoNotas: notas });
    const porTipo: Record<string, number> = {};
    for (const n of r.nos) porTipo[n.tipo] = (porTipo[n.tipo] ?? 0) + 1;
    console.info(`real: ${r.totalArquivos} arquivos, ${r.nos.length} nós, ${r.arestas.length} arestas em ${r.duracaoMs} ms`, porTipo);
    expect(r.duracaoMs).toBeLessThan(META_MS);
  });
});
