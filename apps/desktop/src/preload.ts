import { contextBridge, ipcRenderer } from 'electron';

/**
 * Única ponte entre a interface e o sistema: dados de conexão com o daemon, o seletor de pasta
 * e abrir outra janela do app.
 * Todo o resto passa pela API do daemon.
 */
contextBridge.exposeInMainWorld('bayeux', {
  conexao: (): Promise<{ url: string; token: string }> => ipcRenderer.invoke('bayeux:conexao'),
  escolherPasta: (titulo?: string): Promise<string | null> => ipcRenderer.invoke('bayeux:escolher-pasta', titulo),
  novaJanela: (projetoId?: string): Promise<void> => ipcRenderer.invoke('bayeux:nova-janela', projetoId),
});
