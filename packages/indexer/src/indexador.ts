import type { Alterados, Aresta, NoIndexado } from '@bayeux/core';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { analisar } from './analise.js';
import { nomeDe } from './caminhos.js';
import { montarGrafo } from './grafo.js';
import { lerJsonc } from './jsonc.js';
import { gravarNotas, type ResumoNota } from './notas.js';
import { lerModelosPrisma } from './prisma.js';
import { VERSAO_ANALISE, type ArquivoVarrido, type EntradaCache, type PacoteFato, type TsconfigFato } from './tipos.js';
import { varrer } from './varredura.js';

export interface EstadoNo {
  hash: string;
  /** Data (AAAA-MM-DD) da última mudança do nó. */
  atualizado: string;
  tipo: NoIndexado['tipo'];
}

/** O que sobra de uma indexação para a próxima ser incremental. */
export interface CacheIndexacao {
  arquivos: Map<string, EntradaCache>;
  nos: Map<string, EstadoNo>;
}

export interface OpcoesIndexacao {
  cache?: CacheIndexacao;
  /** Pasta das notas. Padrão: `<raiz>/.bayeux/grafo`. `false` não grava notas. */
  destinoNotas?: string | false;
  aoProgresso?: (processados: number, total: number) => void;
  /** Data de hoje (AAAA-MM-DD); injetável nos testes. */
  hoje?: () => string;
  /** Resumos escritos por IA, por id de nó (entram nas notas regravadas). */
  resumos?: ReadonlyMap<string, ResumoNota>;
}

export type NoComData = NoIndexado & { atualizado: string };

export interface ResultadoIndexacao {
  nos: NoComData[];
  arestas: Aresta[];
  cache: CacheIndexacao;
  /** Arquivos reanalisados nesta indexação (para persistir o cache). */
  arquivosAnalisados: string[];
  arquivosRemovidos: string[];
  alterados: Alterados;
  totalArquivos: number;
  notasEscritas: number;
  duracaoMs: number;
}

export function dataLocal(data = new Date()): string {
  const d = (n: number): string => String(n).padStart(2, '0');
  return `${data.getFullYear()}-${d(data.getMonth() + 1)}-${d(data.getDate())}`;
}

function lerPacote(texto: string): PacoteFato | undefined {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(texto) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const deps = new Set<string>();
  for (const campo of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const valor = json[campo];
    if (valor && typeof valor === 'object') for (const nome of Object.keys(valor)) deps.add(nome);
  }
  const linhas: Record<string, number> = {};
  texto.split('\n').forEach((l, i) => {
    const m = /^\s*"([^"]+)"\s*:\s*"/.exec(l);
    if (m && deps.has(m[1]!) && linhas[m[1]!] === undefined) linhas[m[1]!] = i + 1;
  });
  return {
    nome: typeof json.name === 'string' ? json.name : undefined,
    dependencias: [...deps].sort(),
    linhas,
    main: typeof json.main === 'string' ? json.main : typeof json.module === 'string' ? json.module : undefined,
  };
}

function lerTsconfig(texto: string): TsconfigFato | undefined {
  const json = lerJsonc(texto) as { extends?: unknown; compilerOptions?: { baseUrl?: unknown; paths?: unknown } } | undefined;
  if (!json || typeof json !== 'object') return undefined;
  const opcoes = json.compilerOptions ?? {};
  return {
    extends: typeof json.extends === 'string' ? json.extends : undefined,
    baseUrl: typeof opcoes.baseUrl === 'string' ? opcoes.baseUrl : undefined,
    paths: opcoes.paths && typeof opcoes.paths === 'object' ? (opcoes.paths as Record<string, string[]>) : undefined,
  };
}

function cacheValido(arquivo: ArquivoVarrido, entrada: EntradaCache | undefined): boolean {
  if (!entrada || entrada.hash !== arquivo.hash) return false;
  return arquivo.tipo !== 'codigo' || entrada.fatos?.versao === VERSAO_ANALISE;
}

async function analisarArquivo(raiz: string, arquivo: ArquivoVarrido): Promise<EntradaCache> {
  const entrada: EntradaCache = { hash: arquivo.hash, tamanho: arquivo.tamanho, mtimeMs: arquivo.mtimeMs };
  const texto = await readFile(join(raiz, arquivo.caminho), 'utf8');
  switch (arquivo.tipo) {
    case 'codigo':
      entrada.fatos = await analisar(arquivo.caminho, texto);
      break;
    case 'prisma':
      entrada.prisma = lerModelosPrisma(texto);
      break;
    case 'pacote':
      entrada.pacote = lerPacote(texto);
      break;
    case 'config':
      if (/^[jt]sconfig(\..+)?\.json$/.test(nomeDe(arquivo.caminho))) entrada.tsconfig = lerTsconfig(texto);
      break;
  }
  return entrada;
}

const ceder = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * Indexa o projeto: varre, reanalisa só os arquivos cujo hash mudou, monta o grafo
 * e grava as notas dos nós que mudaram.
 */
export async function indexar(raiz: string, opcoes: OpcoesIndexacao = {}): Promise<ResultadoIndexacao> {
  const inicio = performance.now();
  const anterior = opcoes.cache ?? { arquivos: new Map(), nos: new Map() };
  const hoje = opcoes.hoje ?? (() => dataLocal());

  const arquivos = await varrer(raiz, { anteriores: anterior.arquivos });
  const cache = new Map<string, EntradaCache>();
  const analisados: string[] = [];
  let processados = 0;
  for (const arquivo of arquivos) {
    const antiga = anterior.arquivos.get(arquivo.caminho);
    if (cacheValido(arquivo, antiga)) {
      cache.set(arquivo.caminho, { ...antiga!, tamanho: arquivo.tamanho, mtimeMs: arquivo.mtimeMs });
    } else {
      try {
        cache.set(arquivo.caminho, await analisarArquivo(raiz, arquivo));
      } catch {
        // Arquivo sumiu ou ficou ilegível entre a varredura e a leitura: entra sem fatos.
        cache.set(arquivo.caminho, { hash: arquivo.hash, tamanho: arquivo.tamanho, mtimeMs: arquivo.mtimeMs });
      }
      analisados.push(arquivo.caminho);
      if (analisados.length % 25 === 0) await ceder();
    }
    processados++;
    opcoes.aoProgresso?.(processados, arquivos.length);
  }
  const removidosArquivos = [...anterior.arquivos.keys()].filter((c) => !cache.has(c));

  const grafo = montarGrafo(arquivos, cache);
  const alterados: Alterados = { criados: [], atualizados: [], removidos: [] };
  const nos: NoComData[] = grafo.nos.map((no) => {
    const antes = anterior.nos.get(no.id);
    if (!antes) alterados.criados.push(no.id);
    else if (antes.hash !== no.hash) alterados.atualizados.push(no.id);
    const atualizado = antes && antes.hash === no.hash ? antes.atualizado : hoje();
    return { ...no, atualizado };
  });
  const ids = new Set(nos.map((n) => n.id));
  const removidos = [...anterior.nos.entries()].filter(([id]) => !ids.has(id)).map(([id, e]) => ({ id, tipo: e.tipo }));
  alterados.removidos = removidos.map((r) => r.id);

  let notasEscritas = 0;
  if (opcoes.destinoNotas !== false) {
    const alteradosSet = new Set([...alterados.criados, ...alterados.atualizados]);
    notasEscritas = await gravarNotas({
      destino: opcoes.destinoNotas ?? join(raiz, '.bayeux', 'grafo'),
      nos,
      arestas: grafo.arestas,
      inalterados: new Set(nos.filter((n) => !alteradosSet.has(n.id)).map((n) => n.id)),
      ...(opcoes.resumos ? { resumos: opcoes.resumos } : {}),
      removidos,
      limparOrfas: anterior.nos.size === 0,
    });
  }

  return {
    nos,
    arestas: grafo.arestas,
    cache: { arquivos: cache, nos: new Map(nos.map((n) => [n.id, { hash: n.hash, atualizado: n.atualizado, tipo: n.tipo }])) },
    arquivosAnalisados: analisados,
    arquivosRemovidos: removidosArquivos,
    alterados,
    totalArquivos: arquivos.length,
    notasEscritas,
    duracaoMs: Math.round(performance.now() - inicio),
  };
}
