import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const EXEMPLOS = join(import.meta.dirname, 'exemplos');

/** Copia um projeto de exemplo para uma pasta temporária (os testes nunca escrevem nos exemplos). */
export async function copiarExemplo(nome: 'nest-loja' | 'next-loja' | 'rr7-loja/framework' | 'rr7-loja/data' | 'rr7-loja/jsx'): Promise<{ raiz: string; limpar: () => Promise<void> }> {
  const base = await mkdtemp(join(tmpdir(), 'bayeux-indexer-'));
  const raiz = join(base, nome);
  await cp(join(EXEMPLOS, nome), raiz, { recursive: true });
  return { raiz, limpar: () => rm(base, { recursive: true, force: true }) };
}
