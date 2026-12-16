import type { Linhas } from '@bayeux/core';

/** Muda quando o formato de `FatosArquivo` muda: invalida o cache de análise. */
export const VERSAO_ANALISE = 3;

export type TipoArquivo = 'codigo' | 'prisma' | 'config' | 'pacote';

/** Arquivo encontrado na varredura. `caminho` é relativo à raiz, sempre com `/`. */
export interface ArquivoVarrido {
  caminho: string;
  tipo: TipoArquivo;
  hash: string;
  tamanho: number;
  mtimeMs: number;
}

export interface ImportFato {
  especificador: string;
  /** Nomes locais importados (`default` vira o nome local; `* as X` vira `X`). */
  nomes: string[];
  linha: number;
  soTipo: boolean;
}

export interface DecoratorFato {
  nome: string;
  linha: number;
  /** Argumentos que são strings literais, na ordem. */
  textos: string[];
  /** Para `@X({ chave: [A, B] })`: identificadores de cada array do objeto. */
  listas: Record<string, string[]>;
}

export interface MetodoFato {
  nome: string;
  linhas: Linhas;
  decorators: DecoratorFato[];
}

export interface ClasseFato {
  nome: string;
  linhas: Linhas;
  exportada: boolean;
  decorators: DecoratorFato[];
  metodos: MetodoFato[];
}

export interface DeclaracaoFato {
  nome: string;
  tipo: 'funcao' | 'componente' | 'variavel' | 'interface' | 'tipo' | 'enum';
  linhas: Linhas;
  exportada: boolean;
}

export interface ChamadaUrlFato {
  /** URL com os trechos dinâmicos trocados por `:p`. */
  url: string;
  metodo?: string;
  linha: number;
}

export interface ReferenciaFato {
  nome: string;
  linha: number;
  /** Última linha da expressão, quando ela ocupa várias. */
  ate?: number;
}

/** Rota do React Router lida estaticamente (modo framework, roteador de dados ou `<Route>`). */
export interface RotaFato {
  /** Segmento declarado (`produtos`, `:id`, `/x`); `null` em layouts, índices e grupos sem caminho. */
  caminho: string | null;
  indice: boolean;
  /** Nome do componente em `element={<X/>}`/`Component: X`. */
  componente: string | null;
  /** Módulo da rota: `route('p', 'routes/x.tsx')` (já como `./routes/x.tsx`) ou `lazy: () => import('x')`. */
  arquivo: string | null;
  filhos: RotaFato[];
}

/** O que a análise estática extrai de um arquivo de código. Serializável (vai para o cache). */
export interface FatosArquivo {
  versao: number;
  linhasTotal: number;
  imports: ImportFato[];
  /** `export * from` e `export { x } from`. */
  reexports: ImportFato[];
  classes: ClasseFato[];
  declaracoes: DeclaracaoFato[];
  /** Nomes exportados (inclui `export const GET = ...`). */
  exportados: string[];
  /** Elementos JSX com nome em maiúscula (componentes), primeira linha de uso. */
  jsx: ReferenciaFato[];
  chamadasUrl: ChamadaUrlFato[];
  /** `Repository<X>`, `@InjectRepository(X)`, `prisma.x.findMany()`. */
  entidades: ReferenciaFato[];
  /** `new Worker('fila', ...)`: nome da fila (ou `worker`). */
  workers: ReferenciaFato[];
  /** `app.setGlobalPrefix('api')`. */
  prefixoGlobal?: string;
  /** Rotas do React Router declaradas no arquivo. */
  rotas?: RotaFato[];
}

export interface ModeloPrisma {
  nome: string;
  linhas: Linhas;
}

/** `package.json` encontrado no projeto (raiz e pacotes de monorepo). */
export interface PacoteFato {
  nome?: string;
  dependencias: string[];
  /** Linha de cada dependência no package.json. */
  linhas?: Record<string, number>;
  main?: string;
}

/** Fatos por arquivo, conforme o tipo. */
export interface EntradaCache {
  hash: string;
  tamanho: number;
  mtimeMs: number;
  fatos?: FatosArquivo;
  prisma?: ModeloPrisma[];
  pacote?: PacoteFato;
  /** Conteúdo bruto de `tsconfig.json`/`jsconfig.json` já interpretado. */
  tsconfig?: TsconfigFato;
}

export interface TsconfigFato {
  baseUrl?: string;
  paths?: Record<string, string[]>;
  extends?: string;
}
