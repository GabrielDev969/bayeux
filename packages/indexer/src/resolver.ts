import { builtinModules } from 'node:module';
import { posix } from 'node:path';
import { pastaDe } from './caminhos.js';
import type { PacoteFato, TsconfigFato } from './tipos.js';

const EXTENSOES = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];
const EQUIVALENTES: Record<string, string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};
const NATIVOS = new Set(builtinModules);

export type Resolucao = { interno: string } | { pacote: string } | null;

interface Mapeamento {
  /** Pasta (relativa à raiz) contra a qual os `paths` são resolvidos. */
  base: string;
  /** Pasta do `baseUrl`, se houver. */
  baseUrl?: string;
  paths: [string, string[]][];
}

/** Nome do pacote de um especificador: `@escopo/nome/x` → `@escopo/nome`. */
export function nomeDoPacote(especificador: string): string {
  const partes = especificador.split('/');
  return especificador.startsWith('@') ? partes.slice(0, 2).join('/') : (partes[0] ?? especificador);
}

/** Resolve imports para arquivos do projeto ou nomes de pacote. */
export class Resolver {
  private readonly memo = new Map<string, Resolucao>();
  private readonly mapeamentos = new Map<string, Mapeamento | null>();
  private readonly pacotesInternos = new Map<string, string>();

  constructor(
    private readonly arquivos: ReadonlySet<string>,
    private readonly tsconfigs: ReadonlyMap<string, TsconfigFato>,
    pacotes: ReadonlyMap<string, PacoteFato>,
  ) {
    for (const [caminho, pacote] of pacotes) if (pacote.nome) this.pacotesInternos.set(pacote.nome, pastaDe(caminho));
    this.pacotes = pacotes;
  }

  private readonly pacotes: ReadonlyMap<string, PacoteFato>;

  resolver(origem: string, especificador: string): Resolucao {
    const pasta = pastaDe(origem);
    const chave = `${pasta}|${especificador}`;
    if (!this.memo.has(chave)) this.memo.set(chave, this.calcular(pasta, especificador));
    return this.memo.get(chave)!;
  }

  private calcular(pasta: string, especificador: string): Resolucao {
    if (especificador.startsWith('.') || especificador.startsWith('/')) {
      if (especificador.startsWith('/')) return null;
      const arquivo = this.arquivoDe(posix.join(pasta, especificador));
      return arquivo ? { interno: arquivo } : null;
    }
    if (especificador.startsWith('node:') || NATIVOS.has(nomeDoPacote(especificador))) return null;

    const mapa = this.mapeamentoDe(pasta);
    if (mapa) {
      for (const [padrao, alvos] of mapa.paths) {
        const curinga = padrao.endsWith('*');
        const prefixo = curinga ? padrao.slice(0, -1) : padrao;
        if (curinga ? !especificador.startsWith(prefixo) : especificador !== padrao) continue;
        const resto = curinga ? especificador.slice(prefixo.length) : '';
        for (const alvo of alvos) {
          const arquivo = this.arquivoDe(posix.join(mapa.base, alvo.replace('*', resto)));
          if (arquivo) return { interno: arquivo };
        }
      }
      if (mapa.baseUrl !== undefined) {
        const arquivo = this.arquivoDe(posix.join(mapa.baseUrl, especificador));
        if (arquivo) return { interno: arquivo };
      }
    }

    const nome = nomeDoPacote(especificador);
    const pastaPacote = this.pacotesInternos.get(nome);
    if (pastaPacote !== undefined) {
      const sub = especificador.slice(nome.length).replace(/^\//, '');
      const main = this.pacotes.get(posix.join(pastaPacote, 'package.json'))?.main;
      const candidatos = sub
        ? [posix.join(pastaPacote, 'src', sub), posix.join(pastaPacote, sub)]
        : [
            posix.join(pastaPacote, 'src/index'),
            posix.join(pastaPacote, 'index'),
            ...(main ? [posix.join(pastaPacote, main.replace(/^(\.\/)?(dist|lib|build)\//, 'src/')), posix.join(pastaPacote, main)] : []),
          ];
      for (const c of candidatos) {
        const arquivo = this.arquivoDe(c);
        if (arquivo) return { interno: arquivo };
      }
    }
    return { pacote: nome };
  }

  /** Acha o arquivo de código para um caminho sem extensão, com extensão `.js` (ESM) ou pasta com index. */
  private arquivoDe(caminho: string): string | null {
    const normal = posix.normalize(caminho);
    if (normal.startsWith('..')) return null;
    if (this.arquivos.has(normal)) return normal;
    const ext = posix.extname(normal);
    for (const equivalente of EQUIVALENTES[ext] ?? []) {
      const c = normal.slice(0, -ext.length) + equivalente;
      if (this.arquivos.has(c)) return c;
    }
    for (const e of EXTENSOES) if (this.arquivos.has(normal + e)) return normal + e;
    for (const e of EXTENSOES) if (this.arquivos.has(`${normal}/index${e}`)) return `${normal}/index${e}`;
    return null;
  }

  /** `paths`/`baseUrl` do tsconfig mais próximo, seguindo `extends` relativos. */
  private mapeamentoDe(pasta: string): Mapeamento | null {
    if (this.mapeamentos.has(pasta)) return this.mapeamentos.get(pasta)!;
    let resultado: Mapeamento | null = null;
    const config = ['tsconfig.json', 'jsconfig.json']
      .map((n) => (pasta === '' ? n : `${pasta}/${n}`))
      .find((c) => this.tsconfigs.has(c));
    if (config) resultado = this.lerCadeia(config);
    else if (pasta !== '') resultado = this.mapeamentoDe(pastaDe(pasta));
    this.mapeamentos.set(pasta, resultado);
    return resultado;
  }

  private lerCadeia(config: string, profundidade = 0): Mapeamento | null {
    const fato = this.tsconfigs.get(config);
    if (!fato || profundidade > 5) return null;
    const pasta = pastaDe(config);
    let herdado: Mapeamento | null = null;
    if (fato.extends?.startsWith('.')) {
      let pai = posix.normalize(posix.join(pasta, fato.extends));
      if (!pai.endsWith('.json')) pai += '.json';
      herdado = this.lerCadeia(pai, profundidade + 1);
    }
    const baseUrl = fato.baseUrl !== undefined ? posix.normalize(posix.join(pasta, fato.baseUrl)).replace(/^\.$/, '') : herdado?.baseUrl;
    if (fato.paths) {
      return { base: fato.baseUrl !== undefined ? (baseUrl ?? pasta) : pasta, baseUrl, paths: Object.entries(fato.paths) };
    }
    if (herdado) return { ...herdado, baseUrl };
    return baseUrl !== undefined ? { base: baseUrl, baseUrl, paths: [] } : null;
  }
}
