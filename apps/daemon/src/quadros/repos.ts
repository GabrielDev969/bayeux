import { eq, and } from 'drizzle-orm';
import type { Banco } from '../banco/banco';
import { quadros } from '../banco/schema';
import { buscarProjeto } from '../comum/projeto';
import { raizDoRepositorio, repoConfigurado, repoDoGithub, urlDoOrigin } from '../git/repositorio';
import type { WorkspacesService } from '../workspaces/workspaces.service';

export interface RepoDoProjeto {
  /** Id do repositório no workspace; `''` no projeto de um repositório só. */
  repoId: string;
  /** `dono/nome` do GitHub; `null` sem remoto do GitHub. */
  repo: string | null;
  papel: string | null;
  projetoId: string;
  /** A pasta não está no disco (volume desligado): nem dá para saber o remoto. */
  indisponivel?: boolean;
}

/** `dono/nome` do GitHub de uma pasta (remoto `origin` ou `bayeux.github`), sem passar pelo `GitService`. */
export async function repoDaPasta(caminho: string): Promise<string | null> {
  const topo = await raizDoRepositorio(caminho);
  if (!topo) return null;
  return repoDoGithub(await urlDoOrigin(topo), await repoConfigurado(topo));
}

/** Repositórios do projeto na ordem infra → backend → frontend; o projeto de um repositório só é `[{ repoId: '' }]`. */
export async function reposDoProjeto(
  banco: Banco,
  workspaces: Pick<WorkspacesService, 'repositorios'>,
  projetoId: string,
): Promise<RepoDoProjeto[]> {
  const p = buscarProjeto(banco, projetoId);
  if (p.tipo !== 'workspace')
    return [{ repoId: '', repo: await repoDaPasta(p.caminho), papel: null, projetoId: p.id }];
  const lista: RepoDoProjeto[] = [];
  for (const r of await workspaces.repositorios(projetoId)) {
    const repo = r.disponivel ? await repoDaPasta(buscarProjeto(banco, r.projetoId).caminho) : null;
    lista.push({
      repoId: r.id,
      repo,
      papel: r.papel ?? null,
      projetoId: r.projetoId,
      ...(r.disponivel ? {} : { indisponivel: true }),
    });
  }
  return lista;
}

/** O projeto (ou o workspace dele) tem um quadro ligado a um Project do GitHub. */
export function temBoardGithub(banco: Banco, projetoId: string): boolean {
  const p = buscarProjeto(banco, projetoId);
  const dono = p.tipo === 'repositorio' && p.workspaceId ? p.workspaceId : p.id;
  return !!banco
    .select({ id: quadros.id })
    .from(quadros)
    .where(and(eq(quadros.projetoId, dono), eq(quadros.tipo, 'github')))
    .get();
}
