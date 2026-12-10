import { app } from 'electron';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/** Diretório base do Bayeux (`BAYEUX_HOME` isola os testes do `~/.bayeux` real). */
export function bayeuxHome(): string {
  const env = process.env.BAYEUX_HOME;
  return env && env.trim() !== '' ? env : join(homedir(), '.bayeux');
}

/** Entrada do daemon: dentro do app empacotado ou no workspace (desenvolvimento e e2e). */
export function entradaDaemon(): string {
  if (app.isPackaged) return join(process.resourcesPath, 'daemon', 'dist', 'main.js');
  return require.resolve('@bayeux/daemon');
}

/** Pasta do build estático do app web. */
export function pastaWeb(): string {
  if (app.isPackaged) return join(process.resourcesPath, 'web');
  return join(dirname(require.resolve('@bayeux/web/package.json')), 'out');
}
