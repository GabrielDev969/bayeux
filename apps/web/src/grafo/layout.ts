import { TIPOS_NO, type TipoNo } from '@bayeux/core';

/** Número pseudoaleatório estável a partir de um texto (mesma posição inicial a cada abertura). */
export function hashUnitario(texto: string, semente = 0): number {
  let h = 2166136261 ^ semente;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

/** Posição inicial: cada tipo num setor do círculo, para o layout partir de grupos já separados. */
export function posicaoInicial(id: string, tipo: TipoNo): { x: number; y: number } {
  const setor = TIPOS_NO.indexOf(tipo);
  const angulo = ((setor + hashUnitario(id, 1) * 0.8) / TIPOS_NO.length) * Math.PI * 2;
  const raio = 20 + hashUnitario(id, 2) * 80;
  return { x: Math.cos(angulo) * raio, y: Math.sin(angulo) * raio };
}

/** Iterações do ForceAtlas2 conforme o tamanho: grafos grandes recebem menos (cada uma custa mais). */
export function iteracoesPara(nos: number, inicial: boolean): { total: number; porQuadro: number } {
  if (!inicial) return { total: 40, porQuadro: nos > 1500 ? 2 : 5 };
  if (nos > 2000) return { total: 120, porQuadro: 2 };
  if (nos > 800) return { total: 180, porQuadro: 4 };
  return { total: 250, porQuadro: 10 };
}

/** Tamanho do nó: cresce devagar com o número de ligações. */
export function tamanhoDoNo(grau: number): number {
  return 3 + Math.min(6, Math.log2(1 + grau) * 1.5);
}
