/** Item da paleta de comandos. */
export interface Comando {
  id: string;
  grupo: string;
  rotulo: string;
  /** Texto extra para a busca (não aparece). */
  palavras?: string;
  detalhe?: string;
  executar: () => void;
}

export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** Todas as palavras do termo precisam aparecer; começos de rótulo vêm primeiro. */
export function filtrarComandos(comandos: Comando[], termo: string): Comando[] {
  const partes = normalizar(termo).split(/\s+/).filter(Boolean);
  if (partes.length === 0) return comandos;
  return comandos
    .map((c, ordem) => {
      const rotulo = normalizar(c.rotulo);
      const texto = `${rotulo} ${normalizar(c.palavras ?? '')} ${normalizar(c.detalhe ?? '')}`;
      if (!partes.every((p) => texto.includes(p))) return null;
      return { c, peso: rotulo.startsWith(partes[0]!) ? 0 : rotulo.includes(partes[0]!) ? 1 : 2, ordem };
    })
    .filter((x): x is { c: Comando; peso: number; ordem: number } => x !== null)
    .sort((a, b) => a.peso - b.peso || a.ordem - b.ordem)
    .map((x) => x.c);
}
