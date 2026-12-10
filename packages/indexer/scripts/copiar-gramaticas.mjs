// Copia só os .wasm das gramáticas do tree-sitter para gramaticas/.
// Os pacotes das gramáticas trazem fontes e binários nativos (dezenas de MB) que o daemon não usa.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const destino = join(dirname(fileURLToPath(import.meta.url)), '..', 'gramaticas');
mkdirSync(destino, { recursive: true });

const arquivos = [
  ['tree-sitter-typescript', 'tree-sitter-typescript.wasm'],
  ['tree-sitter-typescript', 'tree-sitter-tsx.wasm'],
  ['tree-sitter-javascript', 'tree-sitter-javascript.wasm'],
];
for (const [pacote, arquivo] of arquivos) {
  const pasta = dirname(require.resolve(`${pacote}/package.json`));
  copyFileSync(join(pasta, arquivo), join(destino, arquivo));
}
