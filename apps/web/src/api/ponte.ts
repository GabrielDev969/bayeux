/** API mínima exposta pelo preload do Electron (`contextBridge`). */
export interface PonteBayeux {
  /** URL base e token do daemon local. */
  conexao(): Promise<{ url: string; token: string }>;
  /** Abre o seletor nativo de pasta; `null` se o usuário cancelar. */
  escolherPasta(titulo?: string): Promise<string | null>;
  /** Abre outra janela do app, já com o projeto em foco se for informado. */
  novaJanela(projetoId?: string): Promise<void>;
}

declare global {
  interface Window {
    bayeux?: PonteBayeux;
  }
}

export function obterPonte(): PonteBayeux | null {
  return typeof window !== 'undefined' && window.bayeux ? window.bayeux : null;
}
