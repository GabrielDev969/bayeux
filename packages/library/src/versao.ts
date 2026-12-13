import { VERSAO_SEMVER, type SubirVersao } from '@bayeux/core';

function partes(versao: string): [number, number, number] {
  const m = VERSAO_SEMVER.exec(versao);
  if (!m) throw new Error(`Versão inválida: ${versao}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Negativo se `a < b`, zero se iguais, positivo se `a > b`. */
export function compararVersoes(a: string, b: string): number {
  const [x, y] = [partes(a), partes(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
  return 0;
}

export function subirVersao(versao: string, subir: SubirVersao): string {
  const [maior, menor, correcao] = partes(versao);
  if (subir === 'major') return `${maior + 1}.0.0`;
  if (subir === 'minor') return `${maior}.${menor + 1}.0`;
  return `${maior}.${menor}.${correcao + 1}`;
}

/** `revisor-js@2.0.1` → `{ id, versao }`; `null` se não estiver nesse formato. */
export function lerReferencia(texto: string): { id: string; versao: string } | null {
  const i = texto.lastIndexOf('@');
  if (i <= 0) return null;
  const id = texto.slice(0, i);
  const versao = texto.slice(i + 1);
  return VERSAO_SEMVER.test(versao) ? { id, versao } : null;
}

export const referencia = (id: string, versao: string): string => `${id}@${versao}`;
