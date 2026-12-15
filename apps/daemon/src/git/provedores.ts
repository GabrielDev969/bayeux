import type { CheckCi, EstadoPr, StatusTarefa, StatusNaIssue } from '@bayeux/core';
import { ROTULO_STATUS_TAREFA } from '@bayeux/core';
import type { ArquivoPr, CommitPr } from '@bayeux/core';
import type {
  CabecalhoPrGithub,
  ClienteGithub,
  ComentarioGithub,
  FiltroDoProject,
  ItemProject,
  IssueGithub,
  RevisaoGithub,
} from './github/cliente';

/**
 * Camadas da especificação ("GitHub, CI e notificações" e "Importar tarefas do repositório"): o resto
 * do daemon fala com estas interfaces, e GitLab, Bitbucket, Jenkins, Jira ou Linear entram depois
 * como outras implementações. Na v0.9 a única é a do GitHub.
 */

export interface PrRemoto {
  numero: number;
  url: string;
  estado: EstadoPr;
  sha: string;
}

export interface GitProvider {
  readonly nome: string;
  criarPr(
    repo: string,
    dados: { titulo: string; corpo: string; head: string; base: string; rascunho?: boolean },
  ): Promise<PrRemoto>;
  /** Tira o PR de rascunho (v0.14). */
  marcarPronto(repo: string, numero: number): Promise<void>;
  prDaBranch(repo: string, branch: string): Promise<PrRemoto | null>;
  /** Troca a descrição do PR. */
  atualizarPr(repo: string, numero: number, corpo: string): Promise<void>;
  lerPr(repo: string, numero: number): Promise<PrRemoto>;
  cabecalhoPr(repo: string, numero: number): Promise<CabecalhoPrGithub>;
  commitsDoPr(repo: string, numero: number): Promise<CommitPr[]>;
  arquivosDoPr(repo: string, numero: number): Promise<ArquivoPr[]>;
  revisoesDoPr(repo: string, numero: number): Promise<RevisaoGithub[]>;
  comentariosDoPr(repo: string, numero: number): Promise<ComentarioGithub[]>;
  /** Comentário na conversa do PR (`linha`: resposta no fio de um comentário de linha). */
  responderNoPr(
    repo: string,
    numero: number,
    texto: string,
    comentarioDeLinha?: number,
  ): Promise<void>;
}

export interface ChecksRemotos {
  checks: CheckCi[];
  /** Jobs que falharam, para ler o log. */
  jobsComFalha: { nome: string; jobId: number }[];
}

export interface CIProvider {
  readonly nome: string;
  checks(repo: string, sha: string): Promise<ChecksRemotos>;
  log(repo: string, jobId: number): Promise<string>;
}

export type IssueRemota = IssueGithub;

export interface TaskSourceProvider {
  readonly nome: string;
  issues(
    repo: string,
    filtro: { label?: string; milestone?: string; responsavel?: string },
  ): Promise<IssueRemota[]>;
  itensDoProject(
    project: string,
    filtro?: FiltroDoProject,
  ): Promise<{ itens: ItemProject[]; cortado: boolean }>;
  issue(repo: string, numero: number): Promise<IssueRemota>;
  /** Mostra o status do Bayeux na issue (label `bayeux:<status>` ou comentário). */
  marcarStatus(
    repo: string,
    numero: number,
    status: StatusTarefa,
    modo: StatusNaIssue,
    codigo: string,
  ): Promise<void>;
}

export const PREFIXO_LABEL = 'bayeux:';
/** Cor das labels `bayeux:*` (azul-marinho da marca). */
const COR_LABEL = '1f3a5f';

/** Comentário do status na issue (`statusNaIssue: comentario`). */
export function textoDoStatus(codigo: string, status: StatusTarefa): string {
  return `Bayeux · ${codigo}: **${ROTULO_STATUS_TAREFA[status]}**`;
}

export function labelDoStatus(status: StatusTarefa): string {
  return `${PREFIXO_LABEL}${status}`;
}

/** Uma classe para as três camadas no GitHub. */
export class ProvedorGithub implements GitProvider, CIProvider, TaskSourceProvider {
  readonly nome = 'github';

  constructor(private readonly cliente: ClienteGithub) {}

  criarPr(
    repo: string,
    dados: { titulo: string; corpo: string; head: string; base: string; rascunho?: boolean },
  ): Promise<PrRemoto> {
    return this.cliente.criarPr(repo, dados);
  }

  marcarPronto(repo: string, numero: number): Promise<void> {
    return this.cliente.marcarPronto(repo, numero);
  }

  prDaBranch(repo: string, branch: string): Promise<PrRemoto | null> {
    return this.cliente.prDaBranch(repo, branch);
  }

  atualizarPr(repo: string, numero: number, corpo: string): Promise<void> {
    return this.cliente.atualizarPr(repo, numero, corpo);
  }

  lerPr(repo: string, numero: number): Promise<PrRemoto> {
    return this.cliente.lerPr(repo, numero);
  }

  cabecalhoPr(repo: string, numero: number): Promise<CabecalhoPrGithub> {
    return this.cliente.cabecalhoPr(repo, numero);
  }

  commitsDoPr(repo: string, numero: number): Promise<CommitPr[]> {
    return this.cliente.commitsDoPr(repo, numero);
  }

  arquivosDoPr(repo: string, numero: number): Promise<ArquivoPr[]> {
    return this.cliente.arquivosDoPr(repo, numero);
  }

  revisoesDoPr(repo: string, numero: number): Promise<RevisaoGithub[]> {
    return this.cliente.revisoesDoPr(repo, numero);
  }

  comentariosDoPr(repo: string, numero: number): Promise<ComentarioGithub[]> {
    return this.cliente.comentariosDoPr(repo, numero);
  }

  responderNoPr(
    repo: string,
    numero: number,
    texto: string,
    comentarioDeLinha?: number,
  ): Promise<void> {
    return comentarioDeLinha
      ? this.cliente.responderComentarioDeLinha(repo, numero, comentarioDeLinha, texto)
      : this.cliente.comentar(repo, numero, texto);
  }

  checks(repo: string, sha: string): Promise<ChecksRemotos> {
    return this.cliente.checks(repo, sha);
  }

  log(repo: string, jobId: number): Promise<string> {
    return this.cliente.logDoJob(repo, jobId);
  }

  issues(
    repo: string,
    filtro: { label?: string; milestone?: string; responsavel?: string },
  ): Promise<IssueRemota[]> {
    return this.cliente.issues(repo, filtro);
  }

  itensDoProject(
    project: string,
    filtro?: FiltroDoProject,
  ): Promise<{ itens: ItemProject[]; cortado: boolean }> {
    return this.cliente.itensDoProject(project, filtro);
  }

  issue(repo: string, numero: number): Promise<IssueRemota> {
    return this.cliente.issue(repo, numero);
  }

  async marcarStatus(
    repo: string,
    numero: number,
    status: StatusTarefa,
    modo: StatusNaIssue,
    codigo: string,
  ): Promise<void> {
    if (modo === 'nenhum') return;
    if (modo === 'comentario') {
      await this.cliente.comentar(repo, numero, textoDoStatus(codigo, status));
      return;
    }
    const nova = labelDoStatus(status);
    const atual = await this.cliente.issue(repo, numero);
    await this.cliente.garantirLabel(
      repo,
      nova,
      COR_LABEL,
      `Status da tarefa no Bayeux: ${ROTULO_STATUS_TAREFA[status]}`,
    );
    for (const l of atual.rotulos)
      if (l.startsWith(PREFIXO_LABEL) && l !== nova)
        await this.cliente.removerLabel(repo, numero, l);
    if (!atual.rotulos.includes(nova)) await this.cliente.adicionarLabels(repo, numero, [nova]);
  }
}
