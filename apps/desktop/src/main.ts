import { app, BrowserWindow, dialog, ipcMain, nativeTheme, type IpcMainInvokeEvent } from 'electron';
import { join } from 'node:path';
import { pastaWeb } from './caminhos';
import { Daemon } from './daemon';
import { ORIGEM_APP, registrarEsquema, servirApp } from './protocolo';

const daemon = new Daemon();
let janela: BrowserWindow | null = null;
let saindo = false;

/** `--dev-url=http://localhost:3210` carrega o servidor de desenvolvimento do Next.js. */
const urlDev = app.isPackaged
  ? null
  : (process.argv.find((a) => a.startsWith('--dev-url='))?.slice('--dev-url='.length) ?? null);
const origemPermitida = urlDev ? new URL(urlDev).origin : ORIGEM_APP;

/**
 * Compara a origem montando `protocolo//host`: para esquemas próprios como `app:`,
 * `URL.origin` no Node devolve a string "null".
 */
function daOrigemPermitida(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}` === origemPermitida;
  } catch {
    return false;
  }
}

function remetenteConfiavel(evento: IpcMainInvokeEvent): boolean {
  return daOrigemPermitida(evento.senderFrame?.url);
}

function registrarIpc(): void {
  ipcMain.handle('bayeux:conexao', (evento) => {
    if (!remetenteConfiavel(evento)) throw new Error('origem não permitida');
    const conexao = daemon.conexao;
    if (!conexao) throw new Error('daemon indisponível');
    return conexao;
  });

  ipcMain.handle('bayeux:escolher-pasta', async (evento, titulo: unknown) => {
    if (!remetenteConfiavel(evento)) throw new Error('origem não permitida');
    const dono = BrowserWindow.fromWebContents(evento.sender);
    const opcoes: Electron.OpenDialogOptions = {
      title: typeof titulo === 'string' ? titulo.slice(0, 100) : 'Escolher pasta',
      properties: ['openDirectory', 'createDirectory'],
    };
    const resultado = dono ? await dialog.showOpenDialog(dono, opcoes) : await dialog.showOpenDialog(opcoes);
    return resultado.canceled ? null : (resultado.filePaths[0] ?? null);
  });
}

function criarJanela(): void {
  janela = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Bayeux',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0A0E14' : '#F7F9FC',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  // A interface só navega dentro do próprio app; links externos e novas janelas são bloqueados.
  janela.webContents.on('will-navigate', (evento, url) => {
    if (!daOrigemPermitida(url)) evento.preventDefault();
  });
  janela.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  janela.once('ready-to-show', () => janela?.show());
  janela.on('closed', () => {
    janela = null;
  });
  void janela.loadURL(urlDev ?? `${ORIGEM_APP}/`);
}

registrarEsquema();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!janela) return;
    if (janela.isMinimized()) janela.restore();
    janela.focus();
  });

  app.whenReady().then(async () => {
    registrarIpc();
    servirApp(pastaWeb());
    try {
      await daemon.iniciar();
    } catch (erro) {
      dialog.showErrorBox('Bayeux', `Não foi possível iniciar o daemon: ${(erro as Error).message}`);
      app.quit();
      return;
    }
    criarJanela();
  });

  // Fechar a última janela encerra o app e o daemon (também no macOS, por enquanto).
  app.on('window-all-closed', () => app.quit());

  app.on('before-quit', (evento) => {
    if (saindo) return;
    saindo = true;
    evento.preventDefault();
    void daemon.parar().finally(() => app.quit());
  });
}
