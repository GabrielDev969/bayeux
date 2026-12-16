import swc from 'unplugin-swc';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // O SWC emite os metadados de decorators que a injeção de dependências do NestJS usa.
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 20000,
    // Os testes nunca leem o `~/.claude` real (a proposta do processo lê as skills globais): pasta que não existe.
    env: { BAYEUX_CLAUDE_HOME: join(tmpdir(), 'bayeux-claude-inexistente') },
  },
});
