/** Largura do painel do agente: padrão, limites e o que fica salvo entre aberturas do app. */
export const LARGURA_PADRAO = 352;
export const LARGURA_MINIMA = 320;
/** Espaço que sobra para a barra lateral e a área central, para o painel não engolir o app. */
export const RESERVA_CENTRAL = 480;
export const PASSO_TECLADO = 32;
const CHAVE = 'bayeux.largura-painel';

/** Limita a largura ao intervalo possível para a janela atual. */
export function limitarLargura(largura: number, janela: number): number {
  const maxima = Math.max(LARGURA_MINIMA, janela - RESERVA_CENTRAL);
  return Math.round(Math.min(Math.max(largura, LARGURA_MINIMA), maxima));
}

export function lerLargura(): number {
  try {
    const n = Number(localStorage.getItem(CHAVE));
    return Number.isFinite(n) && n > 0 ? n : LARGURA_PADRAO;
  } catch {
    return LARGURA_PADRAO;
  }
}

export function salvarLargura(largura: number): void {
  try {
    localStorage.setItem(CHAVE, String(Math.round(largura)));
  } catch {
    // Sem armazenamento: a largura vale só nesta abertura.
  }
}
