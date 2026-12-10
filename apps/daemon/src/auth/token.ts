import { randomBytes, timingSafeEqual } from 'node:crypto';

export function gerarToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Compara tokens em tempo constante. */
export function tokenValido(recebido: string | undefined | null, esperado: string): boolean {
  if (!recebido) return false;
  const a = Buffer.from(recebido);
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}
