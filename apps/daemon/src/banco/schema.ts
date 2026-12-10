import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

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
