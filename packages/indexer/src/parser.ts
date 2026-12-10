import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Language, Parser } from 'web-tree-sitter';

export type Linguagem = 'typescript' | 'tsx' | 'javascript';

/** Pasta com os `.wasm` das gramáticas (copiados no build por `scripts/copiar-gramaticas.mjs`). */
export function pastaGramaticas(): string {
  const aqui = dirname(fileURLToPath(import.meta.url));
  // De dist/ ou de src/ (testes), a pasta fica na raiz do pacote.
  const pasta = join(aqui, '..', 'gramaticas');
  if (!existsSync(pasta)) {
    throw new Error(`Gramáticas do tree-sitter não encontradas em ${pasta}. Rode o build do @bayeux/indexer.`);
  }
  return pasta;
}

export function linguagemDe(caminho: string): Linguagem {
  if (caminho.endsWith('.tsx')) return 'tsx';
  if (/\.[mc]?ts$/.test(caminho)) return 'typescript';
  return 'javascript';
}

let carregando: Promise<Record<Linguagem, Parser>> | null = null;

/** Inicializa o tree-sitter e um parser por linguagem (uma vez por processo). */
export function obterParsers(): Promise<Record<Linguagem, Parser>> {
  carregando ??= (async () => {
    await Parser.init();
    const pasta = pastaGramaticas();
    const arquivos: Record<Linguagem, string> = {
      typescript: 'tree-sitter-typescript.wasm',
      tsx: 'tree-sitter-tsx.wasm',
      javascript: 'tree-sitter-javascript.wasm',
    };
    const parsers = {} as Record<Linguagem, Parser>;
    for (const [linguagem, arquivo] of Object.entries(arquivos) as [Linguagem, string][]) {
      const parser = new Parser();
      parser.setLanguage(await Language.load(join(pasta, arquivo)));
      parsers[linguagem] = parser;
    }
    return parsers;
  })().catch((erro: unknown) => {
    carregando = null;
    throw erro;
  });
  return carregando;
}
