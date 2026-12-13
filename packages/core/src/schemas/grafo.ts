import { z } from 'zod';

/** Tipos de nó do grafo (especificação, "Grafo do projeto"). */
export const TIPOS_NO = [
  'tela',
  'feature',
  'modulo',
  'entidade',
  'rota-api',
  'servico-externo',
  'job',
  'configuracao',
] as const;
export const TipoNo = z.enum(TIPOS_NO);
export type TipoNo = z.infer<typeof TipoNo>;

/** Pasta de `.bayeux/grafo/` onde ficam as notas de cada tipo. */
export const PASTA_DO_TIPO: Record<TipoNo, string> = {
  tela: 'telas',
  feature: 'features',
  modulo: 'modulos',
  entidade: 'entidades',
  'rota-api': 'rotas-api',
  'servico-externo': 'servicos-externos',
  job: 'jobs',
  configuracao: 'configuracoes',
};

/** Nome legível de cada tipo, para a interface. */
export const ROTULO_DO_TIPO: Record<TipoNo, string> = {
  tela: 'Tela',
  feature: 'Feature',
  modulo: 'Módulo',
  entidade: 'Entidade',
  'rota-api': 'Rota de API',
  'servico-externo': 'Serviço externo',
  job: 'Job/worker',
  configuracao: 'Configuração',
};

export const TIPOS_ARESTA = ['importa', 'chama', 'renderiza', 'persiste-em', 'depende-de', 'pertence-a'] as const;
export const TipoAresta = z.enum(TIPOS_ARESTA);
export type TipoAresta = z.infer<typeof TipoAresta>;

/** Intervalo de linhas, começando em 1 e incluindo o fim. */
export const Linhas = z.tuple([z.number().int().positive(), z.number().int().positive()]);
export type Linhas = z.infer<typeof Linhas>;

/** Arquivo de um nó, com caminho relativo à raiz do projeto (sempre com `/`). */
export const ArquivoNo = z.object({
  caminho: z.string().min(1),
  linhas: Linhas.optional(),
});
export type ArquivoNo = z.infer<typeof ArquivoNo>;

export const TipoSimbolo = z.enum(['funcao', 'classe', 'componente', 'metodo', 'variavel', 'interface', 'tipo', 'enum']);
export type TipoSimbolo = z.infer<typeof TipoSimbolo>;

export const Simbolo = z.object({
  nome: z.string().min(1),
  tipo: TipoSimbolo,
  arquivo: z.string().min(1),
  linhas: Linhas,
});
export type Simbolo = z.infer<typeof Simbolo>;

/** Nó como o indexador gera: sem estado do app. */
export const NoIndexado = z.object({
  id: z.string().min(1),
  tipo: TipoNo,
  nome: z.string().min(1),
  arquivos: z.array(ArquivoNo),
  simbolos: z.array(Simbolo),
  hash: z.string().min(1),
});
export type NoIndexado = z.infer<typeof NoIndexado>;

/** Nó completo, com o estado guardado pelo daemon. */
export const No = NoIndexado.extend({
  desatualizado: z.boolean(),
  atualizadoEm: z.iso.datetime(),
});
export type No = z.infer<typeof No>;

/** Versão enxuta do nó para desenhar o grafo e listar resultados de busca. */
export const NoResumo = z.object({
  id: z.string().min(1),
  tipo: TipoNo,
  nome: z.string().min(1),
  desatualizado: z.boolean(),
});
export type NoResumo = z.infer<typeof NoResumo>;

/** Aresta entre nós, com o trecho de código que a comprova (anti-alucinação). */
export const Aresta = z.object({
  origem: z.string().min(1),
  destino: z.string().min(1),
  tipo: TipoAresta,
  evidencia: z.object({ arquivo: z.string().min(1), linha: z.number().int().positive() }),
});
export type Aresta = z.infer<typeof Aresta>;

export const StatusIndexacao = z.enum(['nunca', 'indexando', 'pronto', 'falhou']);
export type StatusIndexacao = z.infer<typeof StatusIndexacao>;

export const EstadoIndexacao = z.object({
  status: StatusIndexacao,
  iniciadoEm: z.iso.datetime().nullable(),
  concluidoEm: z.iso.datetime().nullable(),
  duracaoMs: z.number().int().nonnegative().nullable(),
  totalArquivos: z.number().int().nonnegative(),
  totalNos: z.number().int().nonnegative(),
  totalArestas: z.number().int().nonnegative(),
  erro: z.string().nullable(),
});
export type EstadoIndexacao = z.infer<typeof EstadoIndexacao>;

export const ESTADO_INDEXACAO_INICIAL: EstadoIndexacao = {
  status: 'nunca',
  iniciadoEm: null,
  concluidoEm: null,
  duracaoMs: null,
  totalArquivos: 0,
  totalNos: 0,
  totalArestas: 0,
  erro: null,
};

/** Ids dos nós que mudaram numa indexação. */
export const Alterados = z.object({
  criados: z.array(z.string()),
  atualizados: z.array(z.string()),
  removidos: z.array(z.string()),
});
export type Alterados = z.infer<typeof Alterados>;

export const Grafo = z.object({
  nos: z.array(NoResumo),
  arestas: z.array(Aresta),
  estado: EstadoIndexacao,
});
export type Grafo = z.infer<typeof Grafo>;

export const NotaNo = z.object({
  /** Caminho da nota relativo à raiz do projeto. */
  caminho: z.string().min(1),
  frontmatter: z.record(z.string(), z.unknown()),
  /** Markdown sem o frontmatter. */
  corpo: z.string(),
});
export type NotaNo = z.infer<typeof NotaNo>;

export const NoDetalhe = z.object({
  no: No,
  /** `null` quando a nota ainda não foi gravada ou foi apagada. */
  nota: NotaNo.nullable(),
  saida: z.array(Aresta),
  entrada: z.array(Aresta),
});
export type NoDetalhe = z.infer<typeof NoDetalhe>;

export const ResultadoBusca = z.array(NoResumo);

export const IndexarGrafo = z.object({
  /** Ignora o cache e reanalisa todos os arquivos. */
  completo: z.boolean().optional(),
});
export type IndexarGrafo = z.infer<typeof IndexarGrafo>;

/** Query string de `GET /projetos/:id/grafo`: `tipos=tela,entidade`. */
export const FiltroGrafo = z.object({
  tipos: z
    .string()
    .optional()
    .transform((t, ctx) => {
      if (!t) return undefined;
      const lista = t.split(',').map((x) => x.trim()).filter(Boolean);
      const invalidos = lista.filter((x) => !TipoNo.safeParse(x).success);
      if (invalidos.length > 0) {
        ctx.addIssue({ code: 'custom', message: `Tipo de nó desconhecido: ${invalidos.join(', ')}.` });
        return z.NEVER;
      }
      return lista as TipoNo[];
    }),
});
export type FiltroGrafo = z.infer<typeof FiltroGrafo>;

export const BuscaGrafo = z.object({
  q: z.string().trim().min(1, 'Informe o termo da busca.').max(200),
});
export type BuscaGrafo = z.infer<typeof BuscaGrafo>;

/** Resumos do grafo escritos por IA (v0.5.1). */
export const EstadoResumos = z.object({
  /** Um "Resumir com IA" (ou o automático) está rodando. */
  rodando: z.boolean(),
  /** Depois do primeiro "Resumir com IA", os nós que mudarem são resumidos sozinhos. */
  automaticos: z.boolean(),
  /** Progresso da rodada atual (ou da última). */
  feitos: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  /** Custo real da rodada atual (ou da última), em dólares. */
  custoUsd: z.number().nonnegative(),
  /** Nós com resumo em dia e nós sem resumo (ou com resumo de um código que mudou). */
  resumidos: z.number().int().nonnegative(),
  pendentes: z.number().int().nonnegative(),
  /** Custo estimado para resumir os pendentes, as features e a visão geral. */
  estimativaUsd: z.number().nonnegative(),
  /** Conta que paga os resumos (a do projeto). */
  contaId: z.uuid(),
  erro: z.string().nullable(),
  concluidoEm: z.iso.datetime().nullable(),
});
export type EstadoResumos = z.infer<typeof EstadoResumos>;

export const MudarResumosAutomaticos = z.object({ ligado: z.boolean() });
export type MudarResumosAutomaticos = z.infer<typeof MudarResumosAutomaticos>;
