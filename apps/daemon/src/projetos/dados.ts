import { join } from 'node:path';
import { PASTA_BAYEUX, PASTA_WORKSPACE, type TipoProjeto } from '@bayeux/core';

export { PASTA_WORKSPACE };

export interface DadosDoProjeto {
  /** Pasta onde os arquivos gerados para a IA ficam (projeto: caminho; workspace: raiz; repositório de workspace: null). */
  raiz: string | null;
  /** Absoluta: `<caminho>/.bayeux` | `<ws>/.bayeux-workspace` | `<ws>/.bayeux-workspace/repos/<repoId>`. */
  pasta: string;
  /** Relativa a `raiz` quando houver; para repositório de workspace, relativa à raiz do workspace. */
  relativa: string;
  /** Relativa à raiz do projeto dono das tarefas. */
  tarefas: string;
  /** `false` para repositório de workspace: nenhum arquivo do Bayeux entra no repositório. */
  geraArquivos: boolean;
}

export interface ProjetoParaDados {
  caminho: string;
  tipo?: TipoProjeto | null;
  repoId?: string | null;
}

/** Único lugar que sabe onde ficam os dados do Bayeux de um projeto (D-023). */
export function dadosDoProjeto(projeto: ProjetoParaDados, workspace?: Pick<ProjetoParaDados, 'caminho'>): DadosDoProjeto {
  const tipo = projeto.tipo ?? 'projeto';
  if (tipo === 'workspace') {
    return { raiz: projeto.caminho, pasta: join(projeto.caminho, PASTA_WORKSPACE), relativa: PASTA_WORKSPACE, tarefas: 'tarefas', geraArquivos: true };
  }
  if (tipo === 'repositorio') {
    if (!workspace || !projeto.repoId) throw new Error('Repositório de workspace precisa do workspace e do repoId.');
    const relativa = `${PASTA_WORKSPACE}/repos/${projeto.repoId}`;
    return { raiz: null, pasta: join(workspace.caminho, relativa), relativa, tarefas: 'tarefas', geraArquivos: false };
  }
  return { raiz: projeto.caminho, pasta: join(projeto.caminho, PASTA_BAYEUX), relativa: PASTA_BAYEUX, tarefas: `${PASTA_BAYEUX}/tarefas`, geraArquivos: true };
}
