import { z } from 'zod';
import { Stack } from './projeto.js';

/** Itens da biblioteca instalados no projeto, no formato `id@versao`. */
export const BibliotecaManifesto = z.object({
  padroes: z.array(z.string()).default([]),
  agentes: z.array(z.string()).default([]),
  skills: z.array(z.string()).default([]),
  docs: z.array(z.string()).default([]),
  /** Equipes da biblioteca (v0.7); quem as executa é o orquestrador da v0.10. */
  equipes: z.array(z.string()).default([]),
});

/** Manifesto `.bayeux/bayeux.json`: fonte da verdade sobre o projeto, versionada no git dele. */
export const ManifestoBayeux = z.object({
  nome: z.string().min(1),
  stack: Stack.default({}),
  biblioteca: BibliotecaManifesto.default({ padroes: [], agentes: [], skills: [], docs: [], equipes: [] }),
  equipe: z.string().min(1).optional(),
  /**
   * `false`: o Bayeux não grava `.claude/` no projeto (só o `AGENTS.md` e o `CLAUDE.md` que o importa);
   * agentes e skills vão às sessões do app na hora de rodar (v0.5.1). Ausente vale `true`.
   */
  gerarArquivos: z.boolean().optional(),
});
export type ManifestoBayeux = z.infer<typeof ManifestoBayeux>;

export const PASTA_BAYEUX = '.bayeux';
export const ARQUIVO_MANIFESTO = 'bayeux.json';

export function criarManifestoInicial(nome: string, stack: Stack = {}): ManifestoBayeux {
  return {
    nome,
    stack,
    biblioteca: { padroes: [], agentes: [], skills: [], docs: [], equipes: [] },
  };
}
