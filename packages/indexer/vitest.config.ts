import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Os projetos de exemplo têm arquivos .spec.ts que não são testes do indexador.
    exclude: ['test/exemplos/**', 'node_modules/**'],
    testTimeout: 120_000,
  },
});
