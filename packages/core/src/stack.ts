import type { Stack } from './schemas/projeto.js';

/** Dependências conhecidas e o nome usado no manifesto. */
const CONHECIDAS: Record<string, string> = {
  typescript: 'typescript',
  react: 'react',
  next: 'next',
  vue: 'vue',
  nuxt: 'nuxt',
  svelte: 'svelte',
  '@angular/core': 'angular',
  '@nestjs/core': 'nestjs',
  express: 'express',
  fastify: 'fastify',
  electron: 'electron',
  prisma: 'prisma',
  '@prisma/client': 'prisma',
  typeorm: 'typeorm',
  'drizzle-orm': 'drizzle',
  stripe: 'stripe',
  tailwindcss: 'tailwind',
  vite: 'vite',
  'react-router': 'react-router',
  'react-router-dom': 'react-router',
};

interface PackageJsonParcial {
  engines?: Record<string, unknown>;
  dependencies?: Record<string, unknown>;
  devDependencies?: Record<string, unknown>;
}

/** Extrai a versão principal de uma faixa semver (`^15.2.1` → `15`). Devolve `null` se não der. */
export function versaoPrincipal(faixa: unknown): string | null {
  if (typeof faixa !== 'string') return null;
  const achado = faixa.match(/(\d+)(?:\.\d+)?(?:\.\d+)?/);
  if (!achado || /^(workspace|file|link|git|github|http)/.test(faixa.trim())) return null;
  return achado[1] ?? null;
}

/** Detecta a stack a partir do conteúdo de um `package.json`. */
export function detectarStack(pkg: unknown): Stack {
  if (!pkg || typeof pkg !== 'object') return {};
  const p = pkg as PackageJsonParcial;
  const stack: Stack = {};

  const node = versaoPrincipal(p.engines?.node);
  if (node) stack.node = node;

  const deps = { ...(p.devDependencies ?? {}), ...(p.dependencies ?? {}) };
  for (const [pacote, nome] of Object.entries(CONHECIDAS)) {
    if (stack[nome]) continue;
    const versao = versaoPrincipal(deps[pacote]);
    if (versao) stack[nome] = versao;
  }
  return stack;
}
