import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { coletarContexto, linhaDoComando } from '../src/instrucoes/contexto';

let raiz: string;

async function arquivo(caminho: string, conteudo: unknown): Promise<void> {
  await mkdir(join(raiz, caminho, '..'), { recursive: true });
  await writeFile(join(raiz, caminho), typeof conteudo === 'string' ? conteudo : JSON.stringify(conteudo));
}

beforeEach(async () => {
  raiz = await mkdtemp(join(tmpdir(), 'bayeux-contexto-'));
});
afterEach(async () => {
  await rm(raiz, { recursive: true, force: true });
});

describe('coletarContexto', () => {
  it('frontend + backend sem package.json na raiz (como o PersonalOrganizer)', async () => {
    await arquivo('frontend/package.json', {
      scripts: { dev: 'next dev', build: 'next build', start: 'next start', typecheck: 'tsc --noEmit' },
      dependencies: { next: '16.1.0', react: '19.2.0' },
    });
    await arquivo('frontend/pnpm-lock.yaml', '');
    await arquivo('backend/package.json', {
      scripts: { 'start:dev': 'nest start --watch', test: 'jest', 'test:watch': 'jest --watch', 'prisma:migrate': 'prisma migrate dev' },
      dependencies: { '@nestjs/core': '^11.0.1', '@prisma/client': '^6.0.0' },
    });
    await arquivo('backend/pnpm-lock.yaml', '');
    await arquivo('docs/leia.md', '# docs');

    const contexto = await coletarContexto(raiz);
    expect(contexto.pacotes.map((p) => p.pasta)).toEqual(['backend', 'frontend']);
    expect(contexto.stack).toEqual({ nestjs: '11', prisma: '6', next: '16', react: '19' });
    expect(contexto.comandos.map((c) => c.linha)).toEqual([
      'cd backend && pnpm start:dev',
      'cd backend && pnpm test',
      'cd backend && pnpm prisma:migrate',
      'cd frontend && pnpm dev',
      'cd frontend && pnpm build',
      'cd frontend && pnpm typecheck',
    ]);
  });

  it('monorepo com workspaces: raiz primeiro e pacotes por padrão', async () => {
    await arquivo('package.json', { workspaces: ['apps/*', 'packages/core'], scripts: { test: 'vitest' }, engines: { node: '>=24' } });
    await arquivo('package-lock.json', '{}');
    await arquivo('apps/web/package.json', { name: '@x/web', scripts: { lint: 'eslint' }, dependencies: { next: '15.0.0' } });
    await arquivo('packages/core/package.json', { name: '@x/core', dependencies: { zod: '4' } });
    await arquivo('packages/outro/package.json', { name: '@x/outro' });

    const contexto = await coletarContexto(raiz);
    expect(contexto.pacotes.map((p) => p.pasta)).toEqual(['', 'apps/web', 'packages/core']);
    expect(contexto.stack).toEqual({ node: '24', next: '15' });
    expect(contexto.comandos.map((c) => c.linha)).toEqual(['npm test', 'cd apps/web && npm run lint']);
  });

  it('pasta sem nenhum package.json', async () => {
    expect(await coletarContexto(raiz)).toEqual({ pacotes: [], stack: {}, comandos: [] });
  });
});

describe('linhaDoComando', () => {
  it('formata por gerenciador', () => {
    expect(linhaDoComando('pnpm', '', 'lint')).toBe('pnpm lint');
    expect(linhaDoComando('npm', '', 'build')).toBe('npm run build');
    expect(linhaDoComando('yarn', 'web', 'dev')).toBe('cd web && yarn dev');
    expect(linhaDoComando('bun', '', 'test')).toBe('bun run test');
  });
});
