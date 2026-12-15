import { CheckCi, DecisaoPr, EstadoCi, EstadoPr, type GitTarefa } from '@bayeux/core';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Banco } from '../banco/banco';
import { tarefasGit } from '../banco/schema';

export type LinhaGit = typeof tarefasGit.$inferSelect;

/** `prEstado` do repositório de workspace que ficou sem commit nem PR na aprovação (v0.12). */
export const SEM_MUDANCAS = 'sem-mudancas';

/**
 * Leitura de `tarefas_git` sem depender de serviços (usada por tarefas, sessões e git, sem ciclo de
 * injeção entre eles).
 */
export function linhaGit(banco: Banco, tarefaId: string, repoId = ''): LinhaGit | undefined {
  return banco
    .select()
    .from(tarefasGit)
    .where(and(eq(tarefasGit.tarefaId, tarefaId), eq(tarefasGit.repoId, repoId)))
    .get();
}

/** Todas as linhas de git da tarefa: uma por repositório na tarefa de workspace (v0.12), uma só (`''`) no projeto. */
export function linhasGit(banco: Banco, tarefaId: string): LinhaGit[] {
  return banco.select().from(tarefasGit).where(eq(tarefasGit.tarefaId, tarefaId)).orderBy(asc(tarefasGit.repoId)).all();
}

export function paraGitTarefa(l: LinhaGit): GitTarefa {
  return {
    repoId: l.repoId,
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
    semMudancas: !l.prNumero && l.prEstado === SEM_MUDANCAS,
    criadoEm: l.criadoEm,
  };
}

/**
 * Pasta onde a tarefa lê e escreve: o worktree dela (v0.9) ou, sem worktree (projeto sem git, opção
 * desligada, worktree removido), a pasta do projeto, como até a v0.8. Na tarefa de workspace (v0.12),
 * sem `repoId` é a raiz do workspace (onde fica a pasta da tarefa); com ele, o worktree do repositório.
 */
export function raizDaTarefa(banco: Banco, tarefaId: string, caminhoProjeto: string, repoId = ''): string {
  return linhaGit(banco, tarefaId, repoId)?.worktree ?? caminhoProjeto;
}
