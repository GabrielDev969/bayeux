import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { GithubFalso } from '../../daemon/test/github-falso';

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

/** Git com autor fixo, sem depender da configuração da máquina. */
export function git(pasta: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: pasta, encoding: 'utf8', stdio: 'pipe' });
}

/** GitHub simulado dos testes do daemon (PRs, `/user/repos`...), em 127.0.0.1; o app fala com ele por `BAYEUX_GITHUB_API`. */
export async function iniciarGithubFalso(): Promise<GithubFalso> {
  const github = new GithubFalso();
  await github.iniciar();
  return github;
}

/**
 * Remotos bare em `pai` (o `origin` do GitHub), cada um com um commit na `main` com o conteúdo de uma pasta.
 * Devolve o caminho de cada bare (`<pai>/<nome>.git`) pelo nome.
 */
export async function criarRemotos(pai: string, conteudos: Record<string, string>): Promise<Record<string, string>> {
  const bares: Record<string, string> = {};
  for (const [nome, origem] of Object.entries(conteudos)) {
    const bare = join(pai, `${nome}.git`);
    const trabalho = join(pai, `trabalho ${nome}`);
    await mkdir(pai, { recursive: true });
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
    await cp(origem, trabalho, { recursive: true });
    git(trabalho, 'init', '-q', '-b', 'main');
    git(trabalho, 'add', '-A');
    git(trabalho, 'commit', '-qm', 'inicial');
    git(trabalho, 'push', '-q', bare, 'main');
    await rm(trabalho, { recursive: true, force: true });
    bares[nome] = bare;
  }
  return bares;
}
