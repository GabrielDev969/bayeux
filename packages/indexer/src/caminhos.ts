import { posix, sep } from 'node:path';

/** Caminho relativo com `/` em qualquer sistema. */
export function paraPosix(caminho: string): string {
  return sep === '/' ? caminho : caminho.split(sep).join('/');
}

export function pastaDe(caminho: string): string {
  const pasta = posix.dirname(caminho);
  return pasta === '.' ? '' : pasta;
}

export function nomeDe(caminho: string): string {
  return posix.basename(caminho);
}

/** Nome sem extensão: `page.tsx` → `page`. */
export function semExtensao(nome: string): string {
  const i = nome.lastIndexOf('.');
  return i > 0 ? nome.slice(0, i) : nome;
}

/** Texto em minúsculas, sem acentos, só com letras, números e hífens. */
export function slug(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** `true` se `caminho` está dentro de `pasta` (`''` é a raiz). */
export function dentroDe(caminho: string, pasta: string): boolean {
  return pasta === '' || caminho === pasta || caminho.startsWith(`${pasta}/`);
}
