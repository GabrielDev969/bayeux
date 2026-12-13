import { contextBridge, ipcRenderer } from 'electron';

/**
 * Única ponte entre a interface e o sistema: dados de conexão com o daemon, o seletor de pasta,
 * abrir outra janela do app e o clique numa notificação (abrir a tarefa).
 * Todo o resto passa pela API do daemon.
 */
contextBridge.exposeInMainWorld('bayeux', {
  conexao: (): Promise<{ url: string; token: string }> => ipcRenderer.invoke('bayeux:conexao'),
  escolherPasta: (titulo?: string): Promise<string | null> => ipcRenderer.invoke('bayeux:escolher-pasta', titulo),
  novaJanela: (projetoId?: string): Promise<void> => ipcRenderer.invoke('bayeux:nova-janela', projetoId),
  /** Avisa quando o usuário clica numa notificação; devolve a função que para de ouvir. */
  aoAbrirTarefa: (ouvinte: (alvo: { projetoId: string; tarefaId: string }) => void): (() => void) => {
    const tratar = (_e: Electron.IpcRendererEvent, alvo: { projetoId: string; tarefaId: string }) => ouvinte(alvo);
    ipcRenderer.on('bayeux:abrir-tarefa', tratar);
    return () => ipcRenderer.removeListener('bayeux:abrir-tarefa', tratar);
  },
});
