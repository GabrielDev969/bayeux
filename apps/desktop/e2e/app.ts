import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { join } from 'node:path';

export interface AppAberto {
  app: ElectronApplication;
  janela: Page;
}

/** Abre o app (build de produção não empacotado) com `BAYEUX_HOME` isolado. */
export async function abrirApp(bayeuxHome: string, env: Record<string, string> = {}): Promise<AppAberto> {
  const app = await electron.launch({
    args: [join(__dirname, '..', 'dist', 'main.js')],
    env: { ...process.env, ...env, BAYEUX_HOME: bayeuxHome, BAYEUX_DADOS_ELECTRON: join(bayeuxHome, 'electron') },
  });
  const janela = await app.firstWindow();
  await janela.getByRole('status').getByText('Daemon conectado').waitFor();
  return { app, janela };
}

/** Substitui o diálogo nativo de pasta, que o Playwright não consegue clicar. */
export async function simularEscolhaDePasta(app: ElectronApplication, pasta: string): Promise<void> {
  await app.evaluate(({ dialog }, caminho) => {
    dialog.showOpenDialog = (() => Promise.resolve({ canceled: false, filePaths: [caminho] })) as typeof dialog.showOpenDialog;
  }, pasta);
}
