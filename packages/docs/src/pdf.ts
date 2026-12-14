import type { Pagina } from './coleta.js';

/** Páginas do PDF agrupadas em partes, para o pesquisador citar de onde veio cada trecho. */
const PAGINAS_POR_PARTE = 5;
const LIMITE_PDF = 50 * 1024 * 1024;

/** Texto de um PDF em partes de algumas páginas (`Páginas 1–5`). */
export async function extrairPdf(dados: Uint8Array, nome: string): Promise<Pagina[]> {
  if (dados.byteLength > LIMITE_PDF) throw new Error('O PDF passou de 50 MB.');
  // Import dinâmico: o unpdf é ESM puro e só é carregado quando alguém cria um pacote de PDF.
  const { extractText, getDocumentProxy } = await import('unpdf');
  const documento = await getDocumentProxy(new Uint8Array(dados));
  const { totalPages, text } = await extractText(documento, { mergePages: false });
  const partes: Pagina[] = [];
  for (let i = 0; i < totalPages; i += PAGINAS_POR_PARTE) {
    const fim = Math.min(i + PAGINAS_POR_PARTE, totalPages);
    const texto = text
      .slice(i, fim)
      .map((t) => t.trim())
      .filter(Boolean)
      .join('\n\n');
    if (texto) partes.push({ url: `pdf:${nome}#paginas=${i + 1}-${fim}`, titulo: `Páginas ${i + 1}–${fim}`, texto });
  }
  if (partes.length === 0) throw new Error('O PDF não tem texto (pode ser só imagem; OCR não é feito).');
  return partes;
}
