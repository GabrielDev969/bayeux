import { app, BrowserWindow, nativeImage } from 'electron';
import { join } from 'node:path';

export type VarianteIcone = 'escuro' | 'claro';

/** Ícones do Dock (com a margem da grade do macOS), dentro do pacote em `recursos/`. */
function caminho(variante: VarianteIcone): string {
  return join(__dirname, '..', 'recursos', `dock-${variante}.png`);
}

let atual: VarianteIcone | null = null;

/**
 * Troca o ícone do app enquanto ele roda: Dock no macOS, ícone da janela no Windows e no Linux.
 * No Finder e no Launchpad o macOS mostra sempre o ícone do pacote (o escuro).
 */
export function definirIcone(variante: VarianteIcone): void {
  if (variante === atual) return;
  const imagem = nativeImage.createFromPath(caminho(variante));
  if (imagem.isEmpty()) return;
  atual = variante;
  if (process.platform === 'darwin') app.dock?.setIcon(imagem);
  else for (const janela of BrowserWindow.getAllWindows()) janela.setIcon(imagem);
}

export function iconeAtual(): VarianteIcone {
  return atual ?? 'escuro';
}

export function imagemDoIcone(): Electron.NativeImage {
  return nativeImage.createFromPath(caminho(iconeAtual()));
}
