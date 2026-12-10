import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { join } from 'node:path';
import { PASTA_MIGRACOES } from '../config';
import * as schema from './schema';

export type Banco = BetterSQLite3Database<typeof schema>;
export const BANCO = Symbol('BANCO');

export interface ConexaoBanco {
  banco: Banco;
  fechar: () => void;
}

/** Abre (ou cria) `bayeux.db` no diretório base e aplica as migrações pendentes. */
export function abrirBanco(dirBase: string): ConexaoBanco {
  const sqlite = new Database(join(dirBase, 'bayeux.db'));
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  const banco = drizzle(sqlite, { schema });
  migrate(banco, { migrationsFolder: PASTA_MIGRACOES });
  return { banco, fechar: () => sqlite.close() };
}
