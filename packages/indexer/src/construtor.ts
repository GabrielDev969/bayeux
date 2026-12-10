import type { Aresta, ArquivoNo, Linhas, Simbolo, TipoAresta, TipoNo } from '@bayeux/core';
import { pastaDe, slug } from './caminhos.js';
import type { Resolver } from './resolver.js';
import type { ArquivoVarrido, EntradaCache, FatosArquivo, PacoteFato } from './tipos.js';

export interface NoEmConstrucao {
  id: string;
  tipo: TipoNo;
  nome: string;
  arquivos: ArquivoNo[];
  simbolos: Simbolo[];
}

/** Nó que cobre só um trecho de um arquivo (rota de um controller, entidade, job). */
export interface Escopo {
  id: string;
  linhas: Linhas;
  /** Nomes exportados que apontam para este nó quando importados (ex.: a classe da entidade). */
  nomes: string[];
}

/** Ordem de força dos tipos de aresta: entre os mesmos nós, só fica a mais forte. */
const FORCA: Record<TipoAresta, number> = {
  'pertence-a': 6,
  'depende-de': 5,
  'persiste-em': 4,
  renderiza: 3,
  chama: 2,
  importa: 1,
};

/** Estado compartilhado pelas heurísticas enquanto o grafo é montado. */
export class Construtor {
  readonly nos = new Map<string, NoEmConstrucao>();
  /** Nós donos de cada arquivo inteiro. */
  readonly donos = new Map<string, string[]>();
  readonly escopos = new Map<string, Escopo[]>();
  private readonly arestas = new Map<string, Aresta>();
  /** Pastas (relativas à raiz) que têm `package.json`, da mais funda para a mais rasa. */
  readonly pastasPacote: string[];

  constructor(
    readonly arquivos: readonly ArquivoVarrido[],
    readonly cache: ReadonlyMap<string, EntradaCache>,
    readonly resolver: Resolver,
  ) {
    this.pastasPacote = arquivos
      .filter((a) => a.tipo === 'pacote')
      .map((a) => pastaDe(a.caminho))
      .sort((a, b) => b.length - a.length);
  }

  fatos(caminho: string): FatosArquivo | undefined {
    return this.cache.get(caminho)?.fatos;
  }

  get codigo(): ArquivoVarrido[] {
    return this.arquivos.filter((a) => a.tipo === 'codigo');
  }

  hashDoArquivo(caminho: string): string {
    return this.cache.get(caminho)?.hash ?? '';
  }

  /** Pasta do `package.json` mais próximo (ou `''`). */
  pastaPacoteDe(caminho: string): string {
    return this.pastasPacote.find((p) => p === '' || caminho.startsWith(`${p}/`)) ?? '';
  }

  pacote(pasta: string): PacoteFato | undefined {
    return this.cache.get(pasta === '' ? 'package.json' : `${pasta}/package.json`)?.pacote;
  }

  /** Dependências do pacote do arquivo e da raiz (monorepos). */
  usaDependencia(caminho: string, ...nomes: string[]): boolean {
    const deps = new Set([...(this.pacote(this.pastaPacoteDe(caminho))?.dependencias ?? []), ...(this.pacote('')?.dependencias ?? [])]);
    return nomes.some((n) => deps.has(n));
  }

  /** Cria um id `<tipo>-<slug>` único, com sufixo numérico em caso de colisão. */
  novoId(tipo: TipoNo, texto: string): string {
    const base = `${tipo}-${slug(texto) || 'raiz'}`;
    let id = base;
    for (let i = 2; this.nos.has(id); i++) id = `${base}-${i}`;
    return id;
  }

  criarNo(tipo: TipoNo, nome: string, textoId: string = nome): NoEmConstrucao {
    const no: NoEmConstrucao = { id: this.novoId(tipo, textoId), tipo, nome, arquivos: [], simbolos: [] };
    this.nos.set(no.id, no);
    return no;
  }

  temDono(caminho: string): boolean {
    return (this.donos.get(caminho)?.length ?? 0) > 0;
  }

  /**
   * Torna o nó dono do arquivo: os imports do arquivo saem dele.
   * `listar: false` quando o nó já aponta para um trecho do arquivo.
   */
  adicionarDono(caminho: string, id: string, listar = true): void {
    const lista = this.donos.get(caminho) ?? [];
    if (!lista.includes(id)) lista.push(id);
    this.donos.set(caminho, lista);
    const no = this.nos.get(id)!;
    if (listar && !no.arquivos.some((a) => a.caminho === caminho && !a.linhas)) no.arquivos.push({ caminho });
  }

  /** Liga o nó a um trecho do arquivo. */
  adicionarEscopo(caminho: string, id: string, linhas: Linhas, nomes: string[] = []): void {
    const lista = this.escopos.get(caminho) ?? [];
    lista.push({ id, linhas, nomes });
    this.escopos.set(caminho, lista);
    this.nos.get(id)!.arquivos.push({ caminho, linhas });
  }

  /** Nó mais específico que cobre a linha: o menor escopo que a contém ou, sem escopo, os donos. */
  nosNaLinha(caminho: string, linha: number): string[] {
    let melhor: Escopo | null = null;
    for (const e of this.escopos.get(caminho) ?? []) {
      if (linha < e.linhas[0] || linha > e.linhas[1]) continue;
      if (!melhor || e.linhas[1] - e.linhas[0] < melhor.linhas[1] - melhor.linhas[0]) melhor = e;
    }
    return melhor ? [melhor.id] : (this.donos.get(caminho) ?? []);
  }

  ligar(origem: string, destino: string, tipo: TipoAresta, arquivo: string, linha: number): void {
    if (origem === destino || !this.nos.has(origem) || !this.nos.has(destino)) return;
    const chave = `${origem}\u0000${destino}\u0000${tipo}`;
    const atual = this.arestas.get(chave);
    if (atual && (atual.evidencia.arquivo < arquivo || (atual.evidencia.arquivo === arquivo && atual.evidencia.linha <= linha))) {
      return;
    }
    this.arestas.set(chave, { origem, destino, tipo, evidencia: { arquivo, linha } });
  }

  /** Arestas finais: entre o mesmo par de nós, só a de tipo mais forte. */
  arestasFinais(): Aresta[] {
    const porPar = new Map<string, Aresta>();
    for (const a of this.arestas.values()) {
      const par = `${a.origem}\u0000${a.destino}`;
      const atual = porPar.get(par);
      if (!atual || FORCA[a.tipo] > FORCA[atual.tipo]) porPar.set(par, a);
    }
    return [...porPar.values()].sort(
      (a, b) => a.origem.localeCompare(b.origem) || a.destino.localeCompare(b.destino) || a.tipo.localeCompare(b.tipo),
    );
  }
}
