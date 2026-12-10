import { index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const projetos = sqliteTable('projetos', {
  id: text('id').primaryKey(),
  caminho: text('caminho').notNull().unique(),
  nome: text('nome').notNull(),
  /** JSON com a stack detectada (`Record<string, string>`). */
  stack: text('stack').notNull().default('{}'),
  criadoEm: text('criado_em').notNull(),
  ultimaAbertura: text('ultima_abertura').notNull(),
});

export const configuracoes = sqliteTable('configuracoes', {
  chave: text('chave').primaryKey(),
  /** Valor em JSON. */
  valor: text('valor').notNull(),
});

/** Nós do grafo de cada projeto. */
export const nos = sqliteTable(
  'nos',
  {
    projetoId: text('projeto_id')
      .notNull()
      .references(() => projetos.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    tipo: text('tipo').notNull(),
    nome: text('nome').notNull(),
    /** JSON: `ArquivoNo[]`. */
    arquivos: text('arquivos').notNull(),
    /** JSON: `Simbolo[]`. */
    simbolos: text('simbolos').notNull(),
    hash: text('hash').notNull(),
    desatualizado: integer('desatualizado', { mode: 'boolean' }).notNull().default(false),
    /** Data (AAAA-MM-DD) gravada no frontmatter da nota. */
    atualizado: text('atualizado').notNull(),
    /** Quando a linha mudou pela última vez (ISO). */
    atualizadoEm: text('atualizado_em').notNull(),
  },
  (t) => [primaryKey({ columns: [t.projetoId, t.id] })],
);

export const arestas = sqliteTable(
  'arestas',
  {
    projetoId: text('projeto_id')
      .notNull()
      .references(() => projetos.id, { onDelete: 'cascade' }),
    origem: text('origem').notNull(),
    destino: text('destino').notNull(),
    tipo: text('tipo').notNull(),
    evidenciaArquivo: text('evidencia_arquivo').notNull(),
    evidenciaLinha: integer('evidencia_linha').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projetoId, t.origem, t.destino, t.tipo] }),
    index('arestas_destino').on(t.projetoId, t.destino),
  ],
);

/** Cache da análise por arquivo: só arquivos com hash novo são reanalisados. */
export const arquivosIndexados = sqliteTable(
  'arquivos_indexados',
  {
    projetoId: text('projeto_id')
      .notNull()
      .references(() => projetos.id, { onDelete: 'cascade' }),
    caminho: text('caminho').notNull(),
    hash: text('hash').notNull(),
    tamanho: integer('tamanho').notNull(),
    mtimeMs: real('mtime_ms').notNull(),
    /** JSON com os fatos extraídos (`EntradaCache` sem hash, tamanho e mtime). */
    dados: text('dados').notNull(),
  },
  (t) => [primaryKey({ columns: [t.projetoId, t.caminho] })],
);

/** Estado da última indexação de cada projeto. */
export const estadoGrafo = sqliteTable('estado_grafo', {
  projetoId: text('projeto_id')
    .primaryKey()
    .references(() => projetos.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  iniciadoEm: text('iniciado_em'),
  concluidoEm: text('concluido_em'),
  duracaoMs: integer('duracao_ms'),
  totalArquivos: integer('total_arquivos').notNull().default(0),
  totalNos: integer('total_nos').notNull().default(0),
  totalArestas: integer('total_arestas').notNull().default(0),
  erro: text('erro'),
});
