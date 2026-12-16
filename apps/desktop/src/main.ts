import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  type IpcMainInvokeEvent,
  session,
  shell,
  systemPreferences,
} from 'electron';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, normalize, sep } from 'node:path';
import { juntarPath, pathDoShell } from './ambiente';
import { pastaWeb } from './caminhos';
import { Daemon } from './daemon';
import { definirIcone, imagemDoIcone } from './icone';
import { janelaPara, Notificacoes, type AlvoNotificacao } from './notificacoes';
import { ORIGEM_APP, registrarEsquema, servirApp } from './protocolo';

// Testes: dados do Electron (localStorage, trava de instância única) fora da pasta real do usuário.
if (process.env.BAYEUX_DADOS_ELECTRON) app.setPath('userData', process.env.BAYEUX_DADOS_ELECTRON);

const daemon = new Daemon();
const notificacoes = new Notificacoes(() => daemon.conexao, abrirTarefa, abrirLimites);
/** Janelas abertas; cada uma pode ter um projeto diferente em foco. */
const janelas = new Set<BrowserWindow>();
let saindo = false;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

/**
 * Permissões da tela (v0.11): só o microfone (para falar com o Bay, só áudio) e escrever na área de
 * transferência, e só para o próprio app. O Electron aprovaria qualquer pedido sem este filtro.
 */
function permissaoLiberada(permissao: string, origem: string | undefined, detalhes: { mediaTypes?: string[] }): boolean {
  if (!daOrigemPermitida(origem)) return false;
  if (permissao === 'clipboard-sanitized-write') return true;
  if (permissao === 'media') return (detalhes.mediaTypes ?? ['audio']).every((t) => t === 'audio');
  return false;
}

function registrarPermissoes(): void {
  session.defaultSession.setPermissionRequestHandler((wc, permissao, responder, detalhes) => {
    const d = detalhes as { mediaTypes?: string[]; requestingUrl?: string };
    responder(permissaoLiberada(permissao, d.requestingUrl ?? wc.getURL(), d));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permissao, origem, detalhes) =>
    permissaoLiberada(permissao, origem, { mediaTypes: (detalhes as { mediaType?: string }).mediaType ? [(detalhes as { mediaType?: string }).mediaType!] : ['audio'] }),
  );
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
    const resultado = dono
      ? await dialog.showOpenDialog(dono, opcoes)
      : await dialog.showOpenDialog(opcoes);
    return resultado.canceled ? null : (resultado.filePaths[0] ?? null);
  });

  // Seletor de arquivo para o campo do Bay (v0.15): só devolve o caminho; quem confere é o daemon.
  ipcMain.handle('bayeux:escolher-arquivo', async (evento, titulo: unknown) => {
    if (!remetenteConfiavel(evento)) throw new Error('origem não permitida');
    const dono = BrowserWindow.fromWebContents(evento.sender);
    const opcoes: Electron.OpenDialogOptions = {
      title: typeof titulo === 'string' ? titulo.slice(0, 100) : 'Escolher arquivo',
      properties: ['openFile'],
    };
    const resultado = dono
      ? await dialog.showOpenDialog(dono, opcoes)
      : await dialog.showOpenDialog(opcoes);
    return resultado.canceled ? null : (resultado.filePaths[0] ?? null);
  });

  // Seletor de PDF para criar um pacote de docs (v0.8): só devolve o caminho; quem lê o arquivo é o daemon.
  ipcMain.handle('bayeux:escolher-pdf', async (evento, titulo: unknown) => {
    if (!remetenteConfiavel(evento)) throw new Error('origem não permitida');
    const dono = BrowserWindow.fromWebContents(evento.sender);
    const opcoes: Electron.OpenDialogOptions = {
      title: typeof titulo === 'string' ? titulo.slice(0, 100) : 'Escolher PDF',
      properties: ['openFile'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    };
    const resultado = dono
      ? await dialog.showOpenDialog(dono, opcoes)
      : await dialog.showOpenDialog(opcoes);
    return resultado.canceled ? null : (resultado.filePaths[0] ?? null);
  });

  ipcMain.handle('bayeux:nova-janela', (evento, projetoId: unknown) => {
    if (!remetenteConfiavel(evento)) throw new Error('origem não permitida');
    criarJanela(typeof projetoId === 'string' && UUID.test(projetoId) ? projetoId : null);
  });

  // Prints da entrega (ajuste da v0.9): arrastar para a descrição do PR no navegador ou mostrar no Finder.
  ipcMain.on('bayeux:arrastar-print', (evento, caminho: unknown) => {
    if (!daOrigemPermitida(evento.senderFrame?.url)) return;
    const arquivo = printPermitido(caminho);
    if (!arquivo) return;
    const icone = nativeImage.createFromPath(arquivo);
    evento.sender.startDrag({
      file: arquivo,
      icon: icone.isEmpty() ? nativeImage.createEmpty() : icone.resize({ width: 96 }),
    });
  });

  ipcMain.handle('bayeux:mostrar-print', (evento, caminho: unknown) => {
    if (!remetenteConfiavel(evento)) throw new Error('origem não permitida');
    const arquivo = printPermitido(caminho);
    if (arquivo) shell.showItemInFolder(arquivo);
  });

  // Microfone do Bay (v0.11): no macOS, pede a permissão do sistema antes de gravar. Sem ela, o Chromium
  // abre o microfone mesmo assim, mas só recebe silêncio ("Não ouvi nada").
  ipcMain.handle('bayeux:microfone', async (evento) => {
    if (!remetenteConfiavel(evento)) throw new Error('origem não permitida');
    if (process.platform !== 'darwin') return 'granted';
    const estado = systemPreferences.getMediaAccessStatus('microphone');
    if (estado !== 'not-determined') return estado;
    return (await systemPreferences.askForMediaAccess('microphone')) ? 'granted' : 'denied';
  });
  ipcMain.handle('bayeux:ajustes-microfone', async (evento) => {
    if (!remetenteConfiavel(evento)) throw new Error('origem não permitida');
    if (process.platform === 'darwin') await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone');
  });
  ipcMain.handle('bayeux:icone', (evento, variante: unknown) => {
    if (!remetenteConfiavel(evento)) throw new Error('origem não permitida');
    if (variante === 'escuro' || variante === 'claro') definirIcone(variante);
  });
}

/** Clique numa notificação: traz a janela do projeto (ou abre uma) e pede para ela mostrar a tarefa. */
/**
 * Só imagens da pasta de provas de uma tarefa (`.../.bayeux/tarefas/<tarefa>/provas/x.png`), sem link
 * simbólico no caminho: a tela não consegue arrastar nem revelar outro arquivo do computador.
 */
export function printPermitido(caminho: unknown): string | null {
  if (typeof caminho !== 'string' || !isAbsolute(caminho) || caminho.length > 1000) return null;
  const normal = normalize(caminho);
  if (normal !== caminho) return null;
  const partes = normal.split(sep);
  const i = partes.lastIndexOf('provas');
  if (
    i < 3 ||
    i !== partes.length - 2 ||
    partes[i - 3] !== '.bayeux' ||
    partes[i - 2] !== 'tarefas'
  )
    return null;
  if (!/\.(png|jpe?g|gif|webp)$/i.test(normal)) return null;
  try {
    if (realpathSync(normal) !== normal || !statSync(normal).isFile()) return null;
  } catch {
    return null;
  }
  return normal;
}

/** Só `https://github.com/...` sai do app (v0.9); qualquer outro link é ignorado. */
export function linkExternoPermitido(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'github.com' && !u.username && !u.password;
  } catch {
    return false;
  }
}

function abrirTarefa(alvo: AlvoNotificacao): void {
  if (!UUID.test(alvo.projetoId) || !UUID.test(alvo.tarefaId)) return;
  const janela = janelaPara(alvo.projetoId, janelas);
  if (!janela) {
    // Janela nova: espera a interface carregar para ela receber o pedido.
    criarJanela(alvo.projetoId).webContents.once('did-finish-load', () =>
      setTimeout(() => abrirTarefa(alvo), 300),
    );
    return;
  }
  if (janela.isMinimized()) janela.restore();
  janela.show();
  janela.focus();
  janela.webContents.send('bayeux:abrir-tarefa', alvo);
}

/** Clique no alerta de limite: traz a janela em uso (ou abre uma) e mostra o painel de limites. */
function abrirLimites(): void {
  const lista = [...janelas].filter((j) => !j.isDestroyed());
  const janela = BrowserWindow.getFocusedWindow() ?? lista.at(-1);
  if (!janela) {
    criarJanela().webContents.once('did-finish-load', () => setTimeout(abrirLimites, 300));
    return;
  }
  if (janela.isMinimized()) janela.restore();
  janela.show();
  janela.focus();
  janela.webContents.send('bayeux:abrir-limites');
}

/** Abre uma janela; com `projetoId`, ela já começa com o projeto em foco (`#projeto=<id>`). */
function criarJanela(projetoId: string | null = null): BrowserWindow {
  const anterior = BrowserWindow.getFocusedWindow();
  const janela = new BrowserWindow({
    width: 1280,
    height: 820,
    // Janela nova aparece um pouco deslocada da que a abriu.
    ...(anterior ? { x: anterior.getBounds().x + 28, y: anterior.getBounds().y + 28 } : {}),
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: 'Bayeux',
    ...(process.platform === 'darwin' ? {} : { icon: imagemDoIcone() }),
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
  // Links do GitHub (PR, issue, checks, login pelo navegador) abrem no navegador do sistema; o resto é negado.
  janela.webContents.setWindowOpenHandler(({ url }) => {
    if (linkExternoPermitido(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  janelas.add(janela);
  janela.once('ready-to-show', () => janela.show());
  janela.on('closed', () => janelas.delete(janela));
  const foco = projetoId ? `#projeto=${projetoId}` : '';
  void janela.loadURL(`${urlDev ?? `${ORIGEM_APP}/`}${foco}`);
  return janela;
}

registrarEsquema();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const janela = BrowserWindow.getFocusedWindow() ?? [...janelas].at(-1);
    if (!janela) return;
    if (janela.isMinimized()) janela.restore();
    janela.focus();
  });

  app.whenReady().then(async () => {
    definirIcone('escuro');
    registrarIpc();
    registrarPermissoes();
    servirApp(pastaWeb());
    // O agente roda comandos no terminal: o daemon precisa do PATH do shell do usuário.
    const path = juntarPath(await pathDoShell(), process.env.PATH);
    try {
      await daemon.iniciar({ ...(path ? { PATH: path } : {}) });
    } catch (erro) {
      dialog.showErrorBox(
        'Bayeux',
        `Não foi possível iniciar o daemon: ${(erro as Error).message}`,
      );
      app.quit();
      return;
    }
    notificacoes.iniciar();
    criarJanela();
  });

  // Fechar a última janela encerra o app e o daemon (também no macOS, por enquanto).
  app.on('window-all-closed', () => app.quit());

  app.on('before-quit', (evento) => {
    if (saindo) return;
    saindo = true;
    evento.preventDefault();
    notificacoes.parar();
    void daemon.parar().finally(() => app.quit());
  });
}
