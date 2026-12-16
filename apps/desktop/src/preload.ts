import { contextBridge, ipcRenderer } from 'electron';

/**
 * Única ponte entre a interface e o sistema: dados de conexão com o daemon, os seletores de pasta, de arquivo e de PDF,
 * abrir outra janela do app, o ícone do app e o clique numa notificação (abrir a tarefa).
 * Todo o resto passa pela API do daemon.
 */
contextBridge.exposeInMainWorld('bayeux', {
  conexao: (): Promise<{ url: string; token: string }> => ipcRenderer.invoke('bayeux:conexao'),
  escolherPasta: (titulo?: string): Promise<string | null> => ipcRenderer.invoke('bayeux:escolher-pasta', titulo),
  /** Seletor de arquivo (campo do Bay, v0.15); devolve só o caminho: quem confere é o daemon. */
  escolherArquivo: (titulo?: string): Promise<string | null> => ipcRenderer.invoke('bayeux:escolher-arquivo', titulo),
  /** Seletor de PDF (pacote de docs a partir de PDF, v0.8); devolve só o caminho. */
  escolherPdf: (titulo?: string): Promise<string | null> => ipcRenderer.invoke('bayeux:escolher-pdf', titulo),
  novaJanela: (projetoId?: string): Promise<void> => ipcRenderer.invoke('bayeux:nova-janela', projetoId),
  /** Troca o ícone do app (Dock) entre as versões escura e clara. */
  definirIcone: (variante: 'escuro' | 'claro'): Promise<void> => ipcRenderer.invoke('bayeux:icone', variante),
  /** Avisa quando o usuário clica numa notificação; devolve a função que para de ouvir. */
  aoAbrirTarefa: (ouvinte: (alvo: { projetoId: string; tarefaId: string }) => void): (() => void) => {
    const tratar = (_e: Electron.IpcRendererEvent, alvo: { projetoId: string; tarefaId: string }) => ouvinte(alvo);
    ipcRenderer.on('bayeux:abrir-tarefa', tratar);
    return () => ipcRenderer.removeListener('bayeux:abrir-tarefa', tratar);
  },
  /** Arrasta um print da tarefa como arquivo (soltar na descrição do PR no navegador). */
  arrastarPrint: (caminho: string): void => ipcRenderer.send('bayeux:arrastar-print', caminho),
  mostrarPrint: (caminho: string): Promise<void> => ipcRenderer.invoke('bayeux:mostrar-print', caminho),
  /** Permissão do microfone no sistema (pede no macOS na primeira vez): granted, denied, restricted... */
  microfone: (): Promise<string> => ipcRenderer.invoke('bayeux:microfone'),
  /** Abre os Ajustes do Sistema na lista de apps com acesso ao microfone. */
  ajustesMicrofone: (): Promise<void> => ipcRenderer.invoke('bayeux:ajustes-microfone'),
  /** Clique num alerta de limite: abrir o painel de limites. */
  aoAbrirLimites: (ouvinte: () => void): (() => void) => {
    const tratar = () => ouvinte();
    ipcRenderer.on('bayeux:abrir-limites', tratar);
    return () => ipcRenderer.removeListener('bayeux:abrir-limites', tratar);
  },
});
