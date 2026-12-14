import { CheckCi, DecisaoPr, EstadoCi, EstadoPr, type GitTarefa } from '@bayeux/core';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Banco } from '../banco/banco';
import { tarefasGit } from '../banco/schema';

export type LinhaGit = typeof tarefasGit.$inferSelect;

/**
 * Leitura de `tarefas_git` sem depender de serviços (usada por tarefas, sessões e git, sem ciclo de
 * injeção entre eles).
 */
export function linhaGit(banco: Banco, tarefaId: string): LinhaGit | undefined {
  return banco.select().from(tarefasGit).where(eq(tarefasGit.tarefaId, tarefaId)).get();
}

export function paraGitTarefa(l: LinhaGit): GitTarefa {
  return {
    branch: l.branch,
    base: l.base,
    worktree: l.worktree,
    repo: l.repo,
    pr:
      l.prNumero && l.prUrl
        ? {
            numero: l.prNumero,
            url: l.prUrl,
            estado: EstadoPr.parse(l.prEstado ?? 'aberto'),
            decisao: l.prDecisao ? DecisaoPr.parse(l.prDecisao) : null,
          }
        : null,
    sha: l.sha,
    ci: l.ciEstado
      ? {
          estado: EstadoCi.parse(l.ciEstado),
          checks: z.array(CheckCi).parse(JSON.parse(l.ciChecks)),
          verificadoEm: l.ciVerificadoEm,
          resumo: l.ciResumo,
        }
      : null,
    erroPublicacao: l.erroPublicacao,
    criadoEm: l.criadoEm,
  };
}

/**
 * Pasta onde a tarefa lê e escreve: o worktree dela (v0.9) ou, sem worktree (projeto sem git, opção
 * desligada, worktree removido), a pasta do projeto, como até a v0.8.
 */
export function raizDaTarefa(banco: Banco, tarefaId: string, caminhoProjeto: string): string {
  return linhaGit(banco, tarefaId)?.worktree ?? caminhoProjeto;
}
