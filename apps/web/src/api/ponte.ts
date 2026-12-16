/** API mínima exposta pelo preload do Electron (`contextBridge`). */
export interface PonteBayeux {
  /** URL base e token do daemon local. */
  conexao(): Promise<{ url: string; token: string }>;
  /** Abre o seletor nativo de pasta; `null` se o usuário cancelar. */
  escolherPasta(titulo?: string): Promise<string | null>;
  /** Abre o seletor nativo de arquivo (campo do Bay, v0.15); `null` se o usuário cancelar. */
  escolherArquivo?(titulo?: string): Promise<string | null>;
  /** Abre o seletor nativo de PDF (pacote de docs, v0.8); `null` se o usuário cancelar. */
  escolherPdf?(titulo?: string): Promise<string | null>;
  /** Abre outra janela do app, já com o projeto em foco se for informado. */
  novaJanela(projetoId?: string): Promise<void>;
  /** Troca o ícone do app no Dock (desktop). */
  definirIcone?(variante: 'escuro' | 'claro'): Promise<void>;
  /** Clique numa notificação do sistema: abrir a tarefa. Devolve a função que para de ouvir. */
  aoAbrirTarefa?(ouvinte: (alvo: { projetoId: string; tarefaId: string }) => void): () => void;
  /** Clique num alerta de limite: abrir o painel de limites. */
  aoAbrirLimites?(ouvinte: () => void): () => void;
  /** Começa a arrastar um print da tarefa como arquivo (para soltar na descrição do PR no navegador). */
  arrastarPrint?(caminho: string): void;
  /** Mostra o print da tarefa no Finder (ou no gerenciador de arquivos). */
  mostrarPrint?(caminho: string): Promise<void>;
  /** Permissão do microfone no sistema; no macOS, pede na primeira vez (Bay, v0.11). */
  microfone?(): Promise<string>;
  /** Abre os Ajustes do Sistema no acesso ao microfone. */
  ajustesMicrofone?(): Promise<void>;
}

declare global {
  interface Window {
    bayeux?: PonteBayeux;
  }
}

export function obterPonte(): PonteBayeux | null {
  return typeof window !== 'undefined' && window.bayeux ? window.bayeux : null;
}
