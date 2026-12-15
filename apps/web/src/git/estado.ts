import type { GitDaTarefa, GitTarefa, PreviaPublicacao } from '@bayeux/core';

/**
 * Evento `tarefa.git` → git da tarefa: sem `repoId`, é o git da tarefa de um repositório só; com `repoId`
 * (tarefa de workspace, v0.12), troca o bloco daquele repositório (ou o acrescenta, se ainda não estava).
 */
export function aplicarGitDaTarefa(estado: GitDaTarefa, git: GitTarefa): GitDaTarefa {
  if (!git.repoId) return { ...estado, git };
  const i = estado.repositorios.findIndex((r) => r.repoId === git.repoId);
  const repositorios = i < 0 ? [...estado.repositorios, git] : estado.repositorios.map((r, j) => (j === i ? git : r));
  return { ...estado, repositorios };
}

/** Repositórios cujo CI falhou (para dizer qual quebrou). */
export function repositoriosComCiFalho(repositorios: GitTarefa[]): string[] {
  return repositorios.filter((r) => r.ci?.estado === 'falhou').map((r) => r.repoId);
}

/**
 * Todos os repositórios ficaram sem mudanças e algum worktree continua: o Bayeux não os remove sozinho
 * (a tarefa não abriu PR); quem remove é o usuário.
 */
export function soSemMudancasComWorktree(repositorios: GitTarefa[]): boolean {
  return repositorios.length > 0 && repositorios.every((r) => r.semMudancas) && repositorios.some((r) => r.worktree);
}

/** O que a aprovação faz em cada repositório da tarefa de workspace. */
export type AoAprovarRepositorio =
  | { repoId: string; tipo: 'enviar'; previa: PreviaPublicacao }
  /** O agente não mexeu (fora o que nunca vai para o PR, em `avisos`): sem commit e sem PR. */
  | { repoId: string; tipo: 'sem-mudancas'; avisos: string[] }
  /** Sem worktree (removido): nada a enviar daqui. */
  | { repoId: string; tipo: 'sem-worktree' };

/**
 * Uma linha por repositório da tarefa (na ordem do git da tarefa): a prévia do que vai para o GitHub, ou por que
 * nada vai. A prévia de um repositório que não está no git da tarefa também entra, no fim.
 */
export function aoAprovarPorRepositorio(repositorios: Pick<GitTarefa, 'repoId'>[], previas: PreviaPublicacao[]): AoAprovarRepositorio[] {
  const porRepo = new Map(previas.map((p) => [p.repoId, p]));
  const ids = [...repositorios.map((r) => r.repoId), ...previas.map((p) => p.repoId).filter((id) => !repositorios.some((r) => r.repoId === id))];
  return ids.map((repoId): AoAprovarRepositorio => {
    const previa = porRepo.get(repoId);
    if (!previa) return { repoId, tipo: 'sem-worktree' };
    return previa.semMudancas ? { repoId, tipo: 'sem-mudancas', avisos: previa.avisos } : { repoId, tipo: 'enviar', previa };
  });
}

/** Aprovar só depois que a prévia do que vai para o GitHub carregou (sem envio previsto, aprova direto). */
export function podeAprovar(comEnvio: boolean, leitura: { dados: unknown; erro: string | null }): boolean {
  return !comEnvio || (leitura.dados !== null && !leitura.erro);
}
