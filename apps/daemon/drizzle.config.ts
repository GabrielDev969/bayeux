import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'sqlite',
  schema: './src/banco/schema.ts',
  out: './drizzle',
});
