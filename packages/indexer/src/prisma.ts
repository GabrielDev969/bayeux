import type { ModeloPrisma } from './tipos.js';

/** Lê os `model X { ... }` de um `schema.prisma`, com as linhas de cada um. */
export function lerModelosPrisma(conteudo: string): ModeloPrisma[] {
  const modelos: ModeloPrisma[] = [];
  const linhas = conteudo.split('\n');
  let atual: { nome: string; inicio: number } | null = null;
  for (let i = 0; i < linhas.length; i++) {
    const texto = (linhas[i] ?? '').replace(/\/\/.*$/, '').trim();
    if (!atual) {
      const m = /^(model|view)\s+([A-Za-z_]\w*)\s*\{/.exec(texto);
      if (m) atual = { nome: m[2]!, inicio: i + 1 };
    } else if (texto.startsWith('}')) {
      modelos.push({ nome: atual.nome, linhas: [atual.inicio, i + 1] });
      atual = null;
    }
  }
  return modelos;
}
