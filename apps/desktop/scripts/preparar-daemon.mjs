// Prepara uma cópia autônoma do daemon (dist + drizzle + dependências de produção) em .estagio/daemon,
// que o electron-builder copia para Resources/daemon do app.
// O better-sqlite3 13 usa N-API: o mesmo binário funciona no Node e no Electron, sem recompilar.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = join(dirname(fileURLToPath(import.meta.url)), '..');
const destino = join(desktop, '.estagio', 'daemon');
const raiz = join(desktop, '..', '..');

rmSync(destino, { recursive: true, force: true });
execFileSync('pnpm', ['--filter', '@bayeux/daemon', 'deploy', '--prod', '--legacy', '--config.node-linker=hoisted', destino], {
  cwd: raiz,
  stdio: 'inherit',
});

const OBRIGATORIOS = [
  'dist/main.js',
  'drizzle',
  // Detector de voz do Bay (Silero VAD v6.3, MIT, D-021): vai no instalador.
  'modelos/silero_vad.onnx',
  'node_modules/better-sqlite3',
  'node_modules/@bayeux/core/dist/index.js',
  // Indexador do grafo: o código, as gramáticas e o runtime WASM do tree-sitter (D-004).
  'node_modules/@bayeux/indexer/dist/index.js',
  'node_modules/@bayeux/indexer/gramaticas/tree-sitter-typescript.wasm',
  'node_modules/@bayeux/indexer/gramaticas/tree-sitter-tsx.wasm',
  'node_modules/@bayeux/indexer/gramaticas/tree-sitter-javascript.wasm',
  'node_modules/web-tree-sitter/web-tree-sitter.wasm',
  // Agente (v0.5): provedores, ferramentas MCP e o Agent SDK com o binário do Claude Code da plataforma.
  'node_modules/@bayeux/providers/dist/index.js',
  'node_modules/@bayeux/mcp-server/dist/index.js',
  'node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs',
  `node_modules/@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/claude`,
  // Contas (v0.5.1): terminal do login (node-pty, binário pronto) e cofre do sistema (D-010).
  `node_modules/node-pty/prebuilds/${process.platform}-${process.arch}/pty.node`,
  'node_modules/@napi-rs/keyring/index.js',
  // Biblioteca global (v0.7).
  'node_modules/@bayeux/library/dist/index.js',
  // Documentação versionada (v0.8): pacote de docs, coleta (HTML → Markdown, PDF) e o servidor stdio bayeux-docs.
  'node_modules/@bayeux/docs/dist/index.js',
  'node_modules/node-html-markdown/package.json',
  'node_modules/unpdf/package.json',
  'node_modules/@bayeux/mcp-server/dist/bayeux-docs.js',
  'node_modules/@modelcontextprotocol/sdk/package.json',
  // Voz do Bay falando (faber, D-020): a thread dos fonemas (o espeak-ng é baixado à parte, nunca vai aqui).
  'dist/bay/fonemas.worker.js',
  // Voz do Bay (v0.11, D-017): transformers.js e o runtime ONNX nativo da plataforma.
  'node_modules/@huggingface/transformers/package.json',
  `node_modules/onnxruntime-node/bin/napi-v6/${process.platform}/${process.arch}/onnxruntime_binding.node`,
];
for (const obrigatorio of OBRIGATORIOS) {
  if (!existsSync(join(destino, obrigatorio))) {
    console.error(`preparar-daemon: faltou ${obrigatorio} na cópia do daemon`);
    process.exit(1);
  }
}
// O pnpm não roda o script de instalação do node-pty: o spawn-helper vem sem permissão de execução.
if (process.platform !== 'win32') {
  const helper = join(destino, 'node_modules/node-pty/prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper');
  chmodSync(helper, statSync(helper).mode | 0o755);
}
// O onnxruntime-node (voz do Bay, D-017) traz binários de todas as plataformas: fica só o desta.
const binOnnx = join(destino, 'node_modules/onnxruntime-node/bin/napi-v6');
for (const plataforma of readdirSync(binOnnx)) {
  if (plataforma !== process.platform) {
    rmSync(join(binOnnx, plataforma), { recursive: true, force: true });
    continue;
  }
  for (const arq of readdirSync(join(binOnnx, plataforma))) {
    if (arq !== process.arch) rmSync(join(binOnnx, plataforma, arq), { recursive: true, force: true });
  }
}
console.log(`preparar-daemon: daemon pronto em ${destino}`);
