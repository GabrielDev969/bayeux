import { contextBridge, ipcRenderer } from 'electron';

/**
 * Única ponte entre a interface e o sistema: dados de conexão com o daemon e o seletor de pasta.
 * Todo o resto passa pela API do daemon.
 */
contextBridge.exposeInMainWorld('bayeux', {
  conexao: (): Promise<{ url: string; token: string }> => ipcRenderer.invoke('bayeux:conexao'),
  escolherPasta: (titulo?: string): Promise<string | null> => ipcRenderer.invoke('bayeux:escolher-pasta', titulo),
});
