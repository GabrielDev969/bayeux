import { NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Banco } from '../banco/banco';
import { projetos } from '../banco/schema';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LinhaProjeto = typeof projetos.$inferSelect;

/** Linha do projeto ou 404 (id que não é UUID também dá 404). */
export function buscarProjeto(banco: Banco, id: string): LinhaProjeto {
  const linha = UUID.test(id) ? banco.select().from(projetos).where(eq(projetos.id, id)).get() : undefined;
  if (!linha) throw new NotFoundException({ mensagem: 'Projeto não encontrado.' });
  return linha;
}
