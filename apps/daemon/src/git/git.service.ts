import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import {
  ARQUIVO_DA_ETAPA,
  EntradaEntrega,
  GitDoProjeto,
  type PadroesGit,
  StatusNaIssue,
  type ConfigGitProjetoPatch,
  type GitTarefa,
  type PreviaDaTarefa,
  type PreviaPublicacao,
  type Tarefa,
} from '@bayeux/core';
import { and, eq, ne } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { copyFile, cp, lstat, mkdir, mkdtemp, readdir, realpath, rm, stat, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix, relative, sep } from 'node:path';
import { BANCO, type Banco } from '../banco/banco';
import { projetos, tarefasGit } from '../banco/schema';
import { lerTexto } from '../comum/arquivos';
import { FilaPorChave } from '../comum/fila';
import { git } from '../comum/git';
import { buscarProjeto, dadosDe, projetoQueGrava, type LinhaProjeto } from '../comum/projeto';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { EventosService } from '../eventos/eventos.service';
import { NotificacoesService } from '../notificacoes/notificacoes.service';
import { TarefasService } from '../tarefas/tarefas.service';
import { enderecosGithub } from './github/cliente';
import { GithubService } from './github.service';
import { PrService } from './pr.service';
import type { GitProvider, PrRemoto } from './provedores';
import { SEM_MUDANCAS, linhaGit, linhasGit, paraGitTarefa, type LinhaGit } from './linha';
import {
  TAREFA_EXEMPLO,
  aplicarModelo,
  branchPeloModelo,
  lerPadroes,
  linhaCurta,
  variaveisDaTarefa,
} from './padroes';
import {
  ErroGit,
  ambienteDeAutenticacao,
  branchExiste,
  branchPadrao,
  branchValida,
  definirRepositorio,
  repoInformado,
  buscarBase,
  buscarBaseNoOrigin,
  commitarTudo,
  criarWorktree,
  enviar,
  raizDoRepositorio,
  rastreadoNaBase,
  removerWorktree,
  repoConfigurado,
  repoDoGithub,
  semCredenciais,
  shaAtual,
  temCommitsNovos,
  urlDoOrigin,
} from './repositorio';

/**
 * Trava de aprovação da publicação (v0.14): `conferir` roda dentro da vez da fila da tarefa, antes de qualquer commit
 * (lança para não publicar); `consumir`, na mesma vez, depois do sucesso.
 */
export interface TravaDaPublicacao {
  /** Lança para não publicar; devolve a árvore conferida de cada repositório (repoId), para comparar com o commit. */
  conferir(): Promise<Record<string, string> | void>;
  consumir(): void;
}

/**
 * O commit da publicação não tem a árvore conferida pela trava (algo mudou entre a conferência e o `git add -A`): o
 * commit foi desfeito e nada saiu.
 */
export class ConteudoMudouNoCommit extends ConflictException {
  constructor() {
    super({ mensagem: 'A entrega mudou depois da aprovação.' });
  }
}

const sha256 = (texto: string): string => createHash('sha256').update(texto).digest('hex');

/**
 * Árvore (`git write-tree`) do que `git add -A` com `fora` deixaria no índice, sem tocar no índice de verdade: copia o
 * índice para um arquivo temporário (`GIT_INDEX_FILE`) e prepara lá.
 */
async function arvoreDoConteudo(topo: string, fora: string[], repoId: string): Promise<string> {
  const temp = await mkdtemp(join(tmpdir(), 'bayeux-assinatura-'));
  try {
    const indice = join(temp, 'index');
    const atual = await git(topo, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
    if (atual.codigo === 0) {
      // A cópia guarda as datas do índice de verdade: o git só confia no cache de `stat` como confiaria nele (um
      // índice "mais novo" que o arquivo esconderia uma mudança feita no mesmo segundo, com o mesmo tamanho).
      const origem = atual.saida.trim();
      const datas = await stat(origem).catch(() => null);
      if (datas) {
        await copyFile(origem, indice);
        await utimes(indice, datas.atime, datas.mtime);
      }
    }
    const env = { GIT_INDEX_FILE: indice };
    const passo = async (args: string[]) => {
      const r = await git(topo, args, { env });
      if (r.codigo !== 0) throw new BadRequestException({ mensagem: `Não foi possível ler o worktree de ${repoId || 'tarefa'}: ${r.erro.trim() || r.codigo}` });
      return r.saida.trim();
    };
    await passo(['add', '-A', '--', '.', ...fora.map((f) => `:(exclude)${f}`)]);
    return await passo(['write-tree']);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/** Trecho de um entregável no corpo do PR. */
const LIMITE_SECAO = 3000;

export interface PreparoTarefa {
  /** Pasta onde o agente trabalha (worktree ou pasta do projeto; no workspace, o worktree do primeiro repositório). */
  raiz: string;
  /** Tarefa de workspace (v0.12): worktree de cada repositório (`repoId` → caminho); `{}` no projeto de um repositório. */
  raizes: Record<string, string>;
  /** Avisos para mostrar no chat (ex.: arquivos do Bayeux fora do git). */
  avisos: string[];
}

function cortar(texto: string, max = LIMITE_SECAO): string {
  const limpo = texto.trim();
  return limpo.length > max ? `${limpo.slice(0, max - 1)}…` : limpo;
}

/** PR de outro repositório da mesma tarefa de workspace (v0.12). */
export interface PrVinculado {
  repo: string;
  numero: number;
}

const INICIO_VINCULADOS = '<!-- bayeux:parte-de -->';
const FIM_VINCULADOS = '<!-- /bayeux:parte-de -->';

/** Seção "Parte de:" com os PRs dos outros repositórios da tarefa (`''` sem nenhum). */
export function secaoVinculados(codigo: string, vinculados: PrVinculado[]): string {
  if (!vinculados.length) return '';
  const lista = vinculados.map((v) => `${v.repo}#${v.numero}`).join(', ');
  return `${INICIO_VINCULADOS}\nParte de: tarefa **${codigo}**, junto com ${lista}.\n${FIM_VINCULADOS}`;
}

/**
 * Troca (ou acrescenta no fim) a seção "Parte de:" de um corpo de PR, mantendo o resto como está (o usuário pode
 * ter editado a descrição no GitHub).
 */
export function comVinculados(corpo: string, codigo: string, vinculados: PrVinculado[]): string {
  const secao = secaoVinculados(codigo, vinculados);
  const i = corpo.indexOf(INICIO_VINCULADOS);
  const j = i < 0 ? -1 : corpo.indexOf(FIM_VINCULADOS, i);
  if (i >= 0 && j >= 0) {
    const antes = corpo.slice(0, i).replace(/\s+$/, '');
    const depois = corpo.slice(j + FIM_VINCULADOS.length).replace(/^\s+/, '');
    return [antes, secao, depois].filter(Boolean).join('\n\n');
  }
  return secao ? [corpo.replace(/\s+$/, ''), secao].filter(Boolean).join('\n\n') : corpo;
}

/**
 * Corpo do PR: resumo da entrega, `execucao.md`, `revisao.md`, os PRs dos outros repositórios da tarefa de
 * workspace ("Parte de:") e um `Closes #N` por issue que o PR fecha (as filhas do repositório, v0.13).
 */
export function corpoDoPr(dados: {
  codigo: string;
  entrega: string | null;
  execucao: string | null;
  revisao: string | null;
  fecha: number[];
  vinculados?: PrVinculado[];
}): string {
  const partes = [
    `Tarefa **${dados.codigo}**, feita por um agente no Bayeux e aprovada pelo usuário.`,
  ];
  const entrega = dados.entrega?.replace(/^# .*\n+/, '').trim();
  if (entrega) partes.push(`## Entrega\n\n${cortar(entrega)}`);
  if (dados.execucao?.trim())
    partes.push(`## Execução\n\n${cortar(dados.execucao.replace(/^# .*\n+/, ''))}`);
  if (dados.revisao?.trim())
    partes.push(`## Revisão\n\n${cortar(dados.revisao.replace(/^# .*\n+/, ''))}`);
  const vinculados = secaoVinculados(dados.codigo, dados.vinculados ?? []);
  if (vinculados) partes.push(vinculados);
  if (dados.fecha.length) partes.push(dados.fecha.map((n) => `Closes #${n}`).join('\n'));
  return partes.join('\n\n');
}

/**
 * Issues que o PR do repositório fecha: as filhas ligadas à tarefa naquele repositório (v0.13) e a de `origem`
 * (v0.9), sem repetir. A raiz não fecha pelo PR de um repositório.
 */
export function issuesQueFecha(tarefa: Pick<Tarefa, 'issues' | 'origem'>, repo: string | null): number[] {
  if (!repo) return [];
  const mesmo = (r: string) => r.toLowerCase() === repo.toLowerCase();
  const numeros = tarefa.issues.filter((i) => i.papel === 'filha' && mesmo(i.repo)).map((i) => i.numero);
  if (tarefa.origem && mesmo(tarefa.origem.repo)) numeros.push(tarefa.origem.numero);
  return [...new Set(numeros)];
}

/** Primeiro parágrafo da entrega, para o corpo do commit. */
export function resumoDaEntrega(entrega: string | null): string {
  if (!entrega) return '';
  const sem = entrega.replace(/^# .*\n+/, '');
  return cortar(sem.split(/\n\n|\n## /)[0] ?? '', 1000);
}

/**
 * Git das tarefas (v0.9): worktree por tarefa e publicação (commit, push e PR) quando o usuário aprova
 * a entrega. Sem repositório git (ou com a opção desligada), as tarefas seguem na pasta do projeto.
 */
@Injectable()
export class GitService {
  private readonly logger = new Logger('Git');
  private readonly fila = new FilaPorChave();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
    private readonly eventos: EventosService,
    private readonly github: GithubService,
    private readonly tarefas: TarefasService,
    private readonly notificacoes: NotificacoesService,
    private readonly prs: PrService,
    private readonly workspaces: WorkspacesService,
  ) {}

  // ── projeto ─────────────────────────────────────────────────────────────

  async doProjeto(projetoId: string): Promise<GitDoProjeto> {
    const projeto = buscarProjeto(this.banco, projetoId);
    const topo = await raizDoRepositorio(projeto.caminho);
    const remoto = topo ? await urlDoOrigin(topo) : null;
    const repo = topo ? repoDoGithub(remoto, await repoConfigurado(topo)) : null;
    const usarWorktree = projeto.usarWorktree ?? !!topo;
    const padroes = lerPadroes(projeto.padroesGit);
    const vars = variaveisDaTarefa(TAREFA_EXEMPLO, { escopo: 'rh', resumo: 'desligar com motivo' });
    return GitDoProjeto.parse({
      usarWorktree,
      statusNaIssue: StatusNaIssue.catch('label').parse(projeto.statusNaIssue),
      padroes,
      git: !!topo,
      remoto: remoto ? semCredenciais(remoto) : null,
      repo,
      branchPadrao: topo ? await branchPadrao(topo) : null,
      worktreeAtivo: !!topo && usarWorktree,
      skills: await skillsDoProjeto(projeto.caminho),
      exemplos: {
        branch: branchPeloModelo(padroes.modeloBranch, vars),
        commit: linhaCurta(aplicarModelo(padroes.modeloCommit, vars), 100),
        tituloPr: linhaCurta(aplicarModelo(padroes.modeloTituloPr, vars), 120),
      },
    });
  }

  /** Padrões de git do projeto (modelos de branch, commit e PR, base e skill). */
  padroes(projetoId: string): PadroesGit {
    return lerPadroes(buscarProjeto(this.banco, projetoId).padroesGit);
  }

  async configurarProjeto(
    projetoId: string,
    mudanca: ConfigGitProjetoPatch,
  ): Promise<GitDoProjeto> {
    // Mexe no `.git/config` do repositório (remoto): nunca num repositório de workspace.
    projetoQueGrava(this.banco, projetoId);
    const set: Partial<LinhaProjeto> = {};
    if (mudanca.usarWorktree !== undefined) set.usarWorktree = mudanca.usarWorktree;
    if (mudanca.statusNaIssue !== undefined) set.statusNaIssue = mudanca.statusNaIssue;
    if (mudanca.padroes !== undefined) {
      const p = mudanca.padroes;
      if (p.branchBase && !branchValida(p.branchBase))
        throw new BadRequestException({ mensagem: `Branch base inválida: ${p.branchBase}.` });
      const exemplo = branchPeloModelo(p.modeloBranch, variaveisDaTarefa(TAREFA_EXEMPLO));
      if (
        !exemplo ||
        !branchValida(exemplo) ||
        !/\{(codigo|numero|slug|issue)\}/.test(p.modeloBranch)
      )
        throw new BadRequestException({
          mensagem:
            'O modelo de branch precisa de {codigo}, {numero}, {slug} ou {issue} e gerar um nome válido.',
        });
      if (p.skillPadroes && !/^[A-Za-z0-9._-]+$/.test(p.skillPadroes))
        throw new BadRequestException({ mensagem: 'Nome de skill inválido.' });
      set.padroesGit = JSON.stringify(p);
    }
    if (mudanca.repoGithub !== undefined) {
      const projeto = buscarProjeto(this.banco, projetoId);
      const topo = await raizDoRepositorio(projeto.caminho);
      if (!topo)
        throw new BadRequestException({
          mensagem:
            'A pasta do projeto não é um repositório git: rode `git init` e faça o primeiro commit antes de ligar ao GitHub.',
        });
      const repo = repoInformado(mudanca.repoGithub);
      if (!repo)
        throw new BadRequestException({
          mensagem: 'Informe o repositório como dono/nome ou o link do GitHub.',
        });
      try {
        await definirRepositorio(topo, repo, enderecosGithub().web);
      } catch (erro) {
        if (erro instanceof ErroGit) throw new BadRequestException({ mensagem: erro.message });
        throw erro;
      }
    }
    if (Object.keys(set).length)
      this.banco.update(projetos).set(set).where(eq(projetos.id, projetoId)).run();
    return this.doProjeto(projetoId);
  }

  // ── tarefa ──────────────────────────────────────────────────────────────

  obter(tarefaId: string): GitTarefa | null {
    const l = linhaGit(this.banco, tarefaId);
    return l ? paraGitTarefa(l) : null;
  }

  /** Tarefa de workspace (v0.12): git de cada repositório, na ordem da tarefa; `[]` no projeto de um repositório. */
  dosRepositorios(tarefa: Pick<Tarefa, 'id' | 'repositorios'>): GitTarefa[] {
    return this.linhasDoWorkspace(tarefa).map(paraGitTarefa);
  }

  /** Linhas de git da tarefa de workspace, na ordem da tarefa (`[]` no projeto de um repositório). */
  private linhasDoWorkspace(tarefa: Pick<Tarefa, 'id' | 'repositorios'>): LinhaGit[] {
    const posicao = (id: string) => {
      const i = tarefa.repositorios.indexOf(id);
      return i < 0 ? tarefa.repositorios.length : i;
    };
    return linhasGit(this.banco, tarefa.id)
      .filter((l) => l.repoId)
      .sort((a, b) => posicao(a.repoId) - posicao(b.repoId));
  }

  /** A tarefa trabalha em algum worktree (o do projeto ou o de um repositório do workspace)? */
  temWorktree(tarefaId: string): boolean {
    return linhasGit(this.banco, tarefaId).some((l) => l.worktree);
  }

  /**
   * Git que o prompt do agente mostra: a linha do projeto ou, na tarefa de workspace (v0.12), a de cada
   * repositório com o worktree relativo à raiz do workspace (`tarefas/T-001-x/api`, que o tradutor da sessão
   * troca pelo caminho visto do `cwd`).
   */
  doPrompt(tarefa: Tarefa): GitTarefa | GitTarefa[] | null {
    const unico = this.obter(tarefa.id);
    if (unico) return unico;
    const repos = this.dosRepositorios(tarefa).filter((g) => g.worktree);
    if (!repos.length) return null;
    const raiz = buscarProjeto(this.banco, tarefa.projetoId).caminho;
    return repos.map((g) => ({ ...g, worktree: relative(raiz, g.worktree!).split(sep).join('/') }));
  }

  /** Emite `tarefa.git` com a linha do repositório (`''` no projeto de um repositório). */
  private avisar(projetoId: string, tarefaId: string, repoId = ''): GitTarefa | null {
    const l = linhaGit(this.banco, tarefaId, repoId);
    const git = l ? paraGitTarefa(l) : null;
    if (git) this.eventos.emitir({ tipo: 'tarefa.git', projetoId, tarefaId, git });
    return git;
  }

  private async autenticacao(topo: string): Promise<NodeJS.ProcessEnv> {
    return ambienteDeAutenticacao(
      await urlDoOrigin(topo),
      await this.github.token(),
      new URL(enderecosGithub().web).host,
    );
  }

  /**
   * Antes de uma sessão do agente: cria (ou reabre) o worktree da tarefa e copia a pasta da tarefa
   * para ele. Sem worktree ativo no projeto, devolve a pasta do projeto.
   */
  preparar(tarefa: Tarefa): Promise<PreparoTarefa> {
    return this.fila.rodar(tarefa.id, async () => {
      const projeto = buscarProjeto(this.banco, tarefa.projetoId);
      if (projeto.tipo === 'workspace') return this.prepararWorkspace(tarefa, projeto);
      const linha = linhaGit(this.banco, tarefa.id);
      if (linha?.worktree && (await existe(linha.worktree)))
        return { raiz: linha.worktree, raizes: {}, avisos: [] };

      const topo = await raizDoRepositorio(projeto.caminho);
      const usar = projeto.usarWorktree ?? !!topo;
      // Projeto sem git (ou opção desligada) e tarefa que nunca teve worktree: como até a v0.8.
      if (!topo || (!usar && !linha)) return { raiz: projeto.caminho, raizes: {}, avisos: [] };

      const padroes = lerPadroes(projeto.padroesGit);
      const branch = linha?.branch ?? (await this.branchNova(topo, tarefa, padroes.modeloBranch));
      const base = linha?.base ?? padroes.branchBase ?? (await branchPadrao(topo));
      if (!base)
        throw new BadRequestException({
          mensagem:
            'O repositório não tem nenhum commit: faça o primeiro commit antes de rodar a tarefa num worktree.',
        });
      const inicio = await buscarBase(topo, base, await this.autenticacao(topo));
      const pastaWorktree = join(
        this.opcoes.dirBase,
        'worktrees',
        tarefa.projetoId,
        posix.basename(tarefa.pasta),
      );
      await mkdir(join(this.opcoes.dirBase, 'worktrees', tarefa.projetoId), { recursive: true });
      try {
        await criarWorktree(topo, pastaWorktree, branch, inicio);
      } catch (erro) {
        if (erro instanceof ErroGit)
          throw new BadRequestException({
            mensagem: `Não foi possível criar o worktree da tarefa: ${erro.message}`,
          });
        throw erro;
      }
      // Projeto numa subpasta do repositório: a tarefa trabalha na mesma subpasta dentro do worktree.
      const dentro = relative(topo, projeto.caminho);
      const raiz = dentro ? join(pastaWorktree, dentro) : pastaWorktree;
      // Pasta da tarefa (pedido e entregáveis) vai junto; não sobrescreve o que já veio da branch.
      await cp(join(projeto.caminho, tarefa.pasta), join(raiz, tarefa.pasta), {
        recursive: true,
        force: false,
        errorOnExist: false,
      }).catch(() => undefined);

      const agora = new Date().toISOString();
      const remoto = await urlDoOrigin(topo);
      const repo = repoDoGithub(remoto, await repoConfigurado(topo));
      if (linha) {
        this.banco
          .update(tarefasGit)
          .set({ worktree: raiz })
          .where(and(eq(tarefasGit.tarefaId, tarefa.id), eq(tarefasGit.repoId, '')))
          .run();
      } else {
        this.banco
          .insert(tarefasGit)
          .values({
            tarefaId: tarefa.id,
            projetoId: tarefa.projetoId,
            branch,
            base,
            worktree: raiz,
            repo,
            criadoEm: agora,
          })
          .run();
      }
      this.avisar(tarefa.projetoId, tarefa.id);

      const avisos: string[] = [];
      const prefixo = dentro ? `${dentro.split(sep).join('/')}/` : '';
      const faltando = [];
      for (const caminho of ['AGENTS.md', `${dadosDe(this.banco, projeto).relativa}/grafo`])
        if (!(await rastreadoNaBase(topo, inicio, `${prefixo}${caminho}`))) faltando.push(caminho);
      if (faltando.length) {
        avisos.push(
          `${faltando.join(' e ')} não ${faltando.length > 1 ? 'estão commitados' : 'está commitado'} em ${base}: no worktree o agente não ${faltando.length > 1 ? 'os' : 'o'} vê pelo caminho normal (lê da pasta do projeto, só como contexto). Commite os arquivos do Bayeux para as próximas tarefas.`,
        );
      }
      this.logger.log(`Worktree de ${tarefa.codigo}: ${branch} a partir de ${inicio}.`);
      return { raiz, raizes: {}, avisos };
    });
  }

  /**
   * Tarefa de workspace (v0.12, D-023): um worktree por repositório da tarefa, todos na mesma branch, em
   * `<ws>/tarefas/<T-xxx-slug>/<repoId>/` — a pasta da tarefa fica na raiz do workspace, fora de qualquer
   * repositório, e nada do Bayeux é copiado para dentro dos worktrees. Confere todos os repositórios antes
   * de criar o primeiro worktree; se um falhar no meio, desfaz os que criou (nunca fica meio conjunto).
   */
  private async prepararWorkspace(tarefa: Tarefa, ws: LinhaProjeto): Promise<PreparoTarefa> {
    // Workspace sem repositórios: a tarefa roda na raiz dele, sem git.
    if (!tarefa.repositorios.length) return { raiz: ws.caminho, raizes: {}, avisos: [] };
    const repos = await this.workspaces.repositorios(ws.id);
    const alvos: { id: string; caminho: string; linha: LinhaGit | undefined }[] = [];
    for (const id of tarefa.repositorios) {
      const r = repos.find((x) => x.id === id);
      if (!r)
        throw new BadRequestException({ mensagem: `O repositório ${id} não faz mais parte do workspace.` });
      const caminho = buscarProjeto(this.banco, r.projetoId).caminho;
      if (!r.disponivel)
        throw new BadRequestException({
          mensagem: `O repositório ${id} não está no disco (${caminho}): conecte o volume ou corrija o caminho no workspace antes de rodar a tarefa.`,
        });
      alvos.push({ id, caminho, linha: linhaGit(this.banco, tarefa.id, id) });
    }
    const raizes: Record<string, string> = {};
    for (const a of alvos) if (a.linha?.worktree && (await existe(a.linha.worktree))) raizes[a.id] = a.linha.worktree;
    const faltam = alvos.filter((a) => !raizes[a.id]);
    if (!faltam.length) return { raiz: raizes[alvos[0]!.id]!, raizes, avisos: [] };

    // Confere tudo antes de criar: git, base e branch livre em todos.
    const topos = new Map<string, string>();
    for (const a of alvos) {
      const topo = await raizDoRepositorio(a.caminho);
      if (!topo)
        throw new BadRequestException({ mensagem: `O repositório ${a.id} (${a.caminho}) não é um repositório git.` });
      topos.set(a.id, topo);
    }
    const padroes = lerPadroes(ws.padroesGit);
    const pastaTarefa = join(ws.caminho, tarefa.pasta);
    // Worktree já registrado no caminho esperado sem linha no banco (o daemon caiu entre o `worktree add` e a
    // gravação): é adotado com a branch dele, em vez de travar a tarefa.
    const adotados = new Map<string, string>();
    for (const a of faltam) {
      const topo = topos.get(a.id)!;
      await git(topo, ['worktree', 'prune']);
      const registrado = await worktreeRegistrado(topo, join(pastaTarefa, a.id));
      if (registrado !== undefined) {
        if (!registrado)
          throw new BadRequestException({
            mensagem: `O worktree de ${a.id} em ${join(pastaTarefa, a.id)} não está numa branch: resolva no git antes de rodar a tarefa.`,
          });
        adotados.set(a.id, registrado);
      }
    }
    const branch =
      alvos.find((a) => a.linha)?.linha?.branch ??
      [...adotados.values()][0] ??
      (await this.branchEmTodos([...topos.values()], tarefa, padroes.modeloBranch));
    for (const [id, b] of adotados)
      if (b !== branch)
        throw new BadRequestException({
          mensagem: `O worktree de ${id} está na branch ${b}, mas a tarefa usa ${branch}: resolva no git antes de rodar a tarefa.`,
        });
    const planos: {
      id: string;
      topo: string;
      caminho: string;
      base: string;
      inicio: string | null;
      linha: LinhaGit | undefined;
      repo: string | null;
    }[] = [];
    const avisos: string[] = [];
    for (const a of faltam) {
      const topo = topos.get(a.id)!;
      let base = a.linha?.base ?? padroes.branchBase ?? (await branchPadrao(topo));
      if (!base)
        throw new BadRequestException({
          mensagem: `O repositório ${a.id} não tem nenhum commit: faça o primeiro commit antes de rodar a tarefa.`,
        });
      let inicio: string | null = null;
      if (!adotados.has(a.id)) {
        let semConfirmar = false;
        const inicioDe = async (b: string): Promise<string | null> => {
          let i: string;
          try {
            const buscada = await buscarBaseNoOrigin(topo, b, await this.autenticacao(topo));
            i = buscada.inicio;
            semConfirmar = buscada.semConfirmar;
          } catch (erro) {
            if (erro instanceof ErroGit) throw new BadRequestException({ mensagem: `${a.id}: ${erro.message}` });
            throw erro;
          }
          return (await git(topo, ['rev-parse', '--verify', '--quiet', `${i}^{commit}`])).codigo === 0 ? i : null;
        };
        inicio = await inicioDe(base);
        // A base configurada é do workspace: num repositório que não a tem, vale a branch padrão dele (origin/HEAD).
        if (!inicio && !a.linha?.base && padroes.branchBase) {
          const naoConfirmada = semConfirmar;
          const padrao = await branchPadrao(topo);
          if (padrao && padrao !== base) {
            inicio = await inicioDe(padrao);
            if (inicio) {
              avisos.push(
                naoConfirmada
                  ? `${a.id}: não foi possível buscar a branch base ${base} no origin (sem rede ou sem acesso) e ela não está neste repositório; a tarefa usa ${padrao}, a padrão dele.`
                  : `${a.id}: a branch base ${base} do workspace não existe neste repositório; a tarefa usa ${padrao}, a padrão dele.`,
              );
              base = padrao;
            }
          }
        }
        if (!inicio) throw new BadRequestException({ mensagem: `O repositório ${a.id} não tem a branch base ${base}.` });
      }
      const repo = repoDoGithub(await urlDoOrigin(topo), await repoConfigurado(topo));
      planos.push({ id: a.id, topo, caminho: a.caminho, base, inicio, linha: a.linha, repo });
    }

    await mkdir(pastaTarefa, { recursive: true });
    const criados: { topo: string; pasta: string; branchNova: boolean }[] = [];
    try {
      for (const p of planos) {
        const pastaWorktree = join(pastaTarefa, p.id);
        if (p.inicio) {
          const branchNova = !(await branchExiste(p.topo, branch));
          await criarWorktree(p.topo, pastaWorktree, branch, p.inicio);
          criados.push({ topo: p.topo, pasta: pastaWorktree, branchNova });
        }
        // Repositório numa subpasta do git: a tarefa trabalha na mesma subpasta dentro do worktree.
        const dentro = relative(p.topo, p.caminho);
        raizes[p.id] = dentro ? join(pastaWorktree, dentro) : pastaWorktree;
      }
    } catch (erro) {
      for (const c of criados.reverse()) {
        await removerWorktree(c.topo, c.pasta).catch(() => undefined);
        if (c.branchNova) await git(c.topo, ['branch', '-D', '--', branch]);
      }
      if (erro instanceof ErroGit)
        throw new BadRequestException({ mensagem: `Não foi possível criar os worktrees da tarefa: ${erro.message}` });
      throw erro;
    }

    const agora = new Date().toISOString();
    this.banco.transaction((tx) => {
      for (const p of planos) {
        if (p.linha) {
          tx.update(tarefasGit)
            .set({ worktree: raizes[p.id]! })
            .where(and(eq(tarefasGit.tarefaId, tarefa.id), eq(tarefasGit.repoId, p.id)))
            .run();
        } else {
          tx.insert(tarefasGit)
            .values({
              tarefaId: tarefa.id,
              repoId: p.id,
              projetoId: tarefa.projetoId,
              branch,
              base: p.base,
              worktree: raizes[p.id]!,
              repo: p.repo,
              criadoEm: agora,
            })
            .run();
        }
      }
    });
    for (const p of planos) this.avisar(tarefa.projetoId, tarefa.id, p.id);
    this.logger.log(`Worktrees de ${tarefa.codigo} (${planos.map((p) => p.id).join(', ')}): ${branch}.`);
    return { raiz: raizes[alvos[0]!.id]!, raizes, avisos };
  }

  /** Branch pelo modelo do projeto; se o nome já existe (outra tarefa), acrescenta o código da tarefa. */
  private branchNova(topo: string, tarefa: Tarefa, modelo: string): Promise<string> {
    return this.branchEmTodos([topo], tarefa, modelo);
  }

  /** Primeiro nome no padrão de `branchNova` que está livre em todos os repositórios (v0.12). */
  async branchEmTodos(topos: string[], tarefa: Tarefa, modelo: string): Promise<string> {
    const vars = variaveisDaTarefa(tarefa);
    let nome = branchPeloModelo(modelo, vars);
    if (!nome || !branchValida(nome)) nome = branchPeloModelo('bayeux/{codigo}-{slug}', vars);
    const usada = async (n: string) => (await Promise.all(topos.map((t) => branchExiste(t, n)))).some(Boolean);
    if (await usada(nome)) nome = `${nome}-${tarefa.codigo.toLowerCase()}`;
    for (let i = 2; (await usada(nome)) && i < 50; i++) nome = `${nome.replace(/-\d+$/, '')}-${i}`;
    return nome;
  }

  /**
   * O usuário aprovou a entrega: commit convencional, push e PR (ou só push, se o PR já existe). Na tarefa de
   * workspace (v0.12), um commit e um PR em cada repositório que mudou, e os PRs citam uns aos outros.
   * Falha: grava o motivo em `erroPublicacao` e lança (a tarefa fica em Para revisar). Devolve o git de cada
   * repositório (um só no projeto de um repositório).
   */
  publicar(tarefa: Tarefa, opcoes: { rascunho?: boolean; trava?: TravaDaPublicacao } = {}): Promise<GitTarefa[]> {
    return this.fila.rodar(tarefa.id, async () => {
      // A trava (v0.14) confere a aprovação na mesma vez da fila do commit: nada muda entre conferir e publicar.
      const arvores = (await opcoes.trava?.conferir()) ?? null;
      let gits: GitTarefa[];
      if (this.linhasDoWorkspace(tarefa).length) gits = await this.publicarWorkspace(tarefa, opcoes, arvores);
      else {
        const linha = linhaGit(this.banco, tarefa.id);
        if (!linha?.worktree)
          throw new BadRequestException({ mensagem: 'A tarefa não tem worktree.' });
        try {
          gits = [await this.publicarNoWorktree(tarefa, linha.worktree, opcoes, arvores)];
        } catch (erro) {
          if (erro instanceof ConteudoMudouNoCommit) throw erro;
          throw this.falhaAoPublicar(tarefa, '', erro);
        }
      }
      opcoes.trava?.consumir();
      return gits;
    });
  }

  /**
   * "Tentar de novo" (POST /git/publicar): o processo de entrega registra quem publica pela porta única (v0.14);
   * sem ele registrado, publica direto, como antes.
   */
  private republicar: ((tarefa: Tarefa) => Promise<GitTarefa[]>) | null = null;

  definirRepublicar(fn: (tarefa: Tarefa) => Promise<GitTarefa[]>): void {
    this.republicar = fn;
  }

  tentarDeNovo(tarefa: Tarefa): Promise<GitTarefa[]> {
    return this.republicar ? this.republicar(tarefa) : this.publicar(tarefa);
  }

  /** Issues da tarefa no GitHub (`dono/nome#N`): as ligadas (v0.13) e a de origem (v0.9), sem repetir. */
  issuesDaTarefa(tarefa: Pick<Tarefa, 'issues' | 'origem'>): { repo: string; numero: number }[] {
    const todas = [...tarefa.issues.map((i) => ({ repo: i.repo, numero: i.numero })), ...(tarefa.origem ? [{ repo: tarefa.origem.repo, numero: tarefa.origem.numero }] : [])];
    return todas.filter((i, n) => todas.findIndex((x) => x.repo.toLowerCase() === i.repo.toLowerCase() && x.numero === i.numero) === n);
  }

  /** Responsável nas issues da tarefa (v0.14, `atualizar_campos_issue`). */
  async atribuirIssues(tarefa: Pick<Tarefa, 'issues' | 'origem'>, login: string): Promise<void> {
    const issues = this.issuesDaTarefa(tarefa);
    if (!issues.length) throw new BadRequestException({ mensagem: 'A tarefa não tem issue no GitHub para pôr responsável.' });
    const cliente = await this.github.cliente();
    for (const i of issues) await cliente.atribuir(i.repo, i.numero, [login]);
  }

  /** Tira de rascunho o PR aberto de cada repositório da tarefa (v0.14). Devolve o git de cada repositório. */
  tirarRascunho(tarefa: Tarefa, trava?: TravaDaPublicacao): Promise<GitTarefa[]> {
    return this.fila.rodar(tarefa.id, async () => {
      await trava?.conferir();
      const linhas = this.linhasDoWorkspace(tarefa);
      const todas = linhas.length ? linhas : [linhaGit(this.banco, tarefa.id)].filter((l): l is LinhaGit => !!l);
      const abertas = todas.filter((l) => l.repo && l.prNumero && l.prEstado === 'aberto');
      if (!abertas.length) throw new BadRequestException({ mensagem: 'A tarefa não tem PR aberto para tirar de rascunho.' });
      const provedor = await this.github.provedor();
      for (const l of abertas) await provedor.marcarPronto(l.repo!, l.prNumero!);
      trava?.consumir();
      return linhas.length ? this.dosRepositorios(tarefa) : [this.obter(tarefa.id)!];
    });
  }

  /**
   * Assinatura do que a publicação levaria (v0.14, trava de aprovação): por worktree, em ordem de repositório, a
   * árvore de conteúdo que o commit gravaria (`git add -A` com o que o commit deixa de fora, num índice temporário, e
   * `git write-tree`) e o hash do título e da descrição do PR. Não depende do `HEAD`: depois de um commit feito e de
   * um push que falhou, a assinatura é a mesma ("Tentar de novo" não pede aprovação outra vez). Sem worktree: `''`.
   */
  async assinaturaDoWorktree(tarefa: Tarefa): Promise<string> {
    return (await this.estadoDaEntrega(tarefa)).assinatura;
  }

  /**
   * Estado do que a publicação levaria: a `assinatura` (acima), só as árvores (`arvores`, sem o texto do PR) e o
   * `HEAD` de cada worktree que existe (`cabecas`, por repoId), para amarrar também o histórico.
   */
  async estadoDaEntrega(tarefa: Tarefa): Promise<{ assinatura: string; arvores: string; cabecas: Record<string, string>; arvoresPorRepo: Record<string, string> }> {
    const partes: string[] = [];
    const arvores: string[] = [];
    const cabecas: Record<string, string> = {};
    const arvoresPorRepo: Record<string, string> = {};
    for (const p of this.paresDaAssinatura(tarefa)) {
      let arvore: string;
      if (await existe(p.pasta)) {
        const topo = (await raizDoRepositorio(p.pasta)) ?? p.pasta;
        arvore = await arvoreDoConteudo(topo, p.fora, p.id);
        arvoresPorRepo[p.id] = arvore;
        const head = await git(topo, ['rev-parse', '--verify', '--quiet', 'HEAD']);
        if (head.codigo === 0) cabecas[p.id] = head.saida.trim();
      }
      // Repositório de workspace sem worktree: o que iria ao PR é a árvore da branch no repositório principal.
      else if (p.linha) arvore = (await this.arvoreDaBranch(p.projeto, p.linha)) ?? 'sem-worktree';
      else {
        partes.push(`${p.id}:sem-worktree`);
        arvores.push(`${p.id}:sem-worktree`);
        continue;
      }
      const textos = await this.textosDaPublicacao(tarefa, p.raizTextos, p.repo);
      partes.push(`${p.id}:${arvore}:${sha256(`${textos.tituloPr}\0${textos.corpoPr}`)}`);
      arvores.push(`${p.id}:${arvore}`);
    }
    return { assinatura: partes.join('|'), arvores: arvores.join('|'), cabecas, arvoresPorRepo };
  }

  /**
   * O histórico de cada worktree ainda é o da prévia? Vale `HEAD` igual ao de `cabecas`, ou exatamente um commit do
   * Bayeux (feito por esta publicação) em cima dele, com a árvore igual à do worktree (nada fora do commit). Commit
   * do agente, rebase ou reset depois da prévia: não confere. Worktree que sumiu não entra (a publicação recusa uma
   * branch com commits parados). Os commits do Bayeux ficam só em memória: depois de reiniciar, a aprovação volta.
   */
  async historicoConfere(tarefa: Tarefa, cabecas: Record<string, string>): Promise<boolean> {
    for (const p of this.paresDaAssinatura(tarefa)) {
      if (!(await existe(p.pasta))) continue;
      const topo = (await raizDoRepositorio(p.pasta)) ?? p.pasta;
      const esperado = cabecas[p.id];
      const r = await git(topo, ['rev-list', '--parents', '-n', '1', 'HEAD']);
      if (r.codigo !== 0 || !esperado) return false;
      const [head, ...pais] = r.saida.trim().split(/\s+/);
      if (head === esperado) continue;
      if (pais.length !== 1 || pais[0] !== esperado || !this.commitsDoBayeux.has(head!)) return false;
      const arvoreHead = (await git(topo, ['rev-parse', 'HEAD^{tree}'])).saida.trim();
      if (arvoreHead !== (await arvoreDoConteudo(topo, p.fora, p.id))) return false;
    }
    return true;
  }

  /** Commits que a publicação fez (sha), para o "Tentar de novo" depois de um push que falhou. */
  private readonly commitsDoBayeux = new Set<string>();

  private async lembrarCommit(topo: string): Promise<void> {
    const r = await git(topo, ['rev-parse', 'HEAD']);
    if (r.codigo === 0) this.commitsDoBayeux.add(r.saida.trim());
  }

  private paresDaAssinatura(tarefa: Tarefa) {
    const linhas = this.linhasDoWorkspace(tarefa);
    const projeto = buscarProjeto(this.banco, tarefa.projetoId);
    const pares = linhas.length
      ? linhas.filter((l) => l.worktree).map((l) => ({ id: l.repoId, pasta: l.worktree!, fora: this.foraDoCommitDoWorkspace(projeto), raizTextos: projeto.caminho, repo: l.repo, linha: l as LinhaGit | null, projeto }))
      : [linhaGit(this.banco, tarefa.id)]
          .filter((l): l is LinhaGit => !!l?.worktree)
          .map((l) => ({ id: '', pasta: l.worktree!, fora: [dadosDe(this.banco, projeto).tarefas], raizTextos: l.worktree!, repo: l.repo, linha: null as LinhaGit | null, projeto }));
    return pares.sort((a, b) => a.id.localeCompare(b.id));
  }

  /** Grava o motivo da falha na linha do repositório e devolve o erro para lançar. */
  private falhaAoPublicar(tarefa: Tarefa, repoId: string, erro: unknown): BadRequestException {
    const mensagem =
      erro instanceof BadRequestException
        ? ((erro.getResponse() as { mensagem?: string }).mensagem ?? erro.message)
        : (erro as Error).message;
    this.banco
      .update(tarefasGit)
      .set({ erroPublicacao: mensagem })
      .where(and(eq(tarefasGit.tarefaId, tarefa.id), eq(tarefasGit.repoId, repoId)))
      .run();
    this.avisar(tarefa.projetoId, tarefa.id, repoId);
    return new BadRequestException({
      mensagem: `Não foi possível abrir o PR${repoId ? ` de ${repoId}` : ''}: ${mensagem}`,
    });
  }

  /** Commit e PR que a publicação vai usar, a partir dos entregáveis na pasta da tarefa (em `raiz`). */
  private async textosDaPublicacao(
    tarefa: Tarefa,
    raiz: string,
    repo: string | null,
    vinculados: PrVinculado[] = [],
  ) {
    const [entrega, execucao, revisao, textoGit] = await Promise.all([
      lerTexto(raiz, `${tarefa.pasta}/entrega.md`),
      lerTexto(raiz, `${tarefa.pasta}/${ARQUIVO_DA_ETAPA.execucao}`),
      lerTexto(raiz, `${tarefa.pasta}/${ARQUIVO_DA_ETAPA.revisao}`),
      lerTexto(raiz, `${tarefa.pasta}/${ARQUIVO_GIT_ENTREGA}`),
    ]);
    const padroes = this.padroes(tarefa.projetoId);
    // O que o agente mandou na entrega no padrão do projeto (escopo, resumo, título e descrição do PR).
    const doAgente = lerGitDaEntrega(textoGit);
    const vars = variaveisDaTarefa(tarefa, { escopo: doAgente.escopo, resumo: doAgente.resumo });
    const fecha = issuesQueFecha(tarefa, repo);
    const faltam = doAgente.descricaoPr ? fecha.filter((n) => !new RegExp(`#${n}\\b`).test(doAgente.descricaoPr!)) : [];
    const corpoPr = doAgente.descricaoPr
      ? comVinculados(
          `${doAgente.descricaoPr}${faltam.length ? `\n\n${faltam.map((n) => `Closes #${n}`).join('\n')}` : ''}`,
          tarefa.codigo,
          vinculados,
        )
      : corpoDoPr({ codigo: tarefa.codigo, entrega, execucao, revisao, fecha, vinculados });
    return {
      tituloCommit: linhaCurta(aplicarModelo(padroes.modeloCommit, vars), 100),
      corpoCommit: resumoDaEntrega(entrega),
      tituloPr: linhaCurta(doAgente.tituloPr ?? aplicarModelo(padroes.modeloTituloPr, vars), 120),
      corpoPr,
    };
  }

  /**
   * Prévia do que "Aprovar" faz (`previa: null` se a tarefa não trabalha num worktree). Na tarefa de workspace,
   * uma por repositório, em `repositorios`, com os PRs que já existem nos outros em "Parte de:".
   */
  async previa(tarefa: Tarefa): Promise<PreviaDaTarefa> {
    const doWorkspace = this.linhasDoWorkspace(tarefa);
    if (doWorkspace.length) return { previa: null, repositorios: await this.previasDoWorkspace(tarefa, doWorkspace) };
    const linha = linhaGit(this.banco, tarefa.id);
    if (!linha?.worktree || !(await existe(linha.worktree))) return { previa: null, repositorios: [] };
    const textos = await this.textosDaPublicacao(tarefa, linha.worktree, linha.repo);
    return { previa: { ...this.basePrevia(linha), ...textos, semMudancas: false, avisos: [] }, repositorios: [] };
  }

  private basePrevia(linha: LinhaGit) {
    return {
      repoId: linha.repoId,
      branch: linha.branch,
      base: linha.base,
      repo: linha.repo,
      prExistente:
        linha.prNumero && linha.prUrl && linha.prEstado === 'aberto'
          ? { numero: linha.prNumero, url: linha.prUrl }
          : null,
    };
  }

  private async previasDoWorkspace(tarefa: Tarefa, linhas: LinhaGit[]): Promise<PreviaPublicacao[]> {
    const ws = buscarProjeto(this.banco, tarefa.projetoId);
    const fora = this.foraDoCommitDoWorkspace(ws);
    const previas: PreviaPublicacao[] = [];
    for (const l of linhas) {
      if (!l.worktree || !(await existe(l.worktree))) continue;
      const topo = (await raizDoRepositorio(l.worktree)) ?? l.worktree;
      const mudou = (await temMudancaLocal(topo, fora)) || (await this.temCommitsParaEnviar(topo, l));
      const vinculados = linhas.flatMap((o) =>
        o !== l && o.repo && o.prNumero ? [{ repo: o.repo, numero: o.prNumero }] : [],
      );
      const textos = await this.textosDaPublicacao(tarefa, ws.caminho, l.repo, vinculados);
      const deFora = await mudancasEm(topo, fora);
      const avisos = deFora.length
        ? [`Mudanças em ${deFora.map((f) => `${f}/`).join(' e ')} não vão para o PR: o Bayeux nunca põe os arquivos dele nos repositórios do time.`]
        : [];
      previas.push({ ...this.basePrevia(l), ...textos, semMudancas: !mudou && !l.prNumero, avisos });
    }
    return previas;
  }

  /** Commits na branch da tarefa que o `origin` ainda não tem (ou desde a base, se ela nunca foi enviada). */
  private async temCommitsParaEnviar(topo: string, linha: LinhaGit): Promise<boolean> {
    const base = `refs/remotes/origin/${linha.base}`;
    const temBaseRemota = (await git(topo, ['rev-parse', '--verify', '--quiet', base])).codigo === 0;
    return temCommitsNovos(topo, linha.branch, temBaseRemota ? base : linha.base);
  }

  /**
   * Repositório de workspace nunca recebe arquivo do Bayeux: o commit deixa de fora `.bayeux/` e a pasta de
   * dados do workspace, se o agente tiver escrito algo assim dentro do worktree. A pasta da tarefa fica na
   * raiz do workspace, fora dos repositórios.
   */
  private foraDoCommitDoWorkspace(ws: LinhaProjeto): string[] {
    return [...new Set(['.bayeux', dadosDe(this.banco, ws).relativa])];
  }

  /**
   * Depois do commit e antes do push: a árvore do `HEAD` é a que a trava conferiu? Se não, desfaz os commits desta
   * publicação (`reset --soft`, o conteúdo fica no worktree) e lança `ConteudoMudouNoCommit`. Sem trava, nada.
   */
  private async conferirCommit(topo: string, repoId: string, arvores: Record<string, string> | null, feitos: string[]): Promise<void> {
    if (!arvores || !(repoId in arvores)) return;
    const r = await git(topo, ['rev-parse', 'HEAD^{tree}']);
    if (r.codigo === 0 && r.saida.trim() === arvores[repoId]) return;
    for (const pasta of feitos) {
      const head = (await git(pasta, ['rev-parse', 'HEAD'])).saida.trim();
      this.commitsDoBayeux.delete(head);
      await git(pasta, ['reset', '--soft', '-q', 'HEAD^']);
    }
    throw new ConteudoMudouNoCommit();
  }

  private async publicarNoWorktree(tarefa: Tarefa, raiz: string, opcoes: { rascunho?: boolean }, arvores: Record<string, string> | null = null): Promise<GitTarefa> {
    const linha = linhaGit(this.banco, tarefa.id)!;
    if (!linha.repo) throw new Error('O remoto origin não é do GitHub (ou não existe).');
    const provedor = await this.github.provedor();
    const topo = (await raizDoRepositorio(raiz)) ?? raiz;

    const textos = await this.textosDaPublicacao(tarefa, raiz, linha.repo);
    let commitou: boolean;
    try {
      commitou = await commitarTudo(topo, dadosDe(this.banco, buscarProjeto(this.banco, tarefa.projetoId)).tarefas, textos.tituloCommit, textos.corpoCommit);
      if (commitou) await this.lembrarCommit(topo);
    } catch (erro) {
      throw new Error((erro as Error).message, { cause: erro });
    }
    await this.conferirCommit(topo, '', arvores, commitou ? [topo] : []);
    // Nada novo e o PR já existe: só confere o estado.
    const enviarCommits = (await this.temCommitsParaEnviar(topo, linha)) || !linha.prNumero;
    return (await this.enviarAoPr(tarefa, linha, topo, textos, provedor, enviarCommits, opcoes)).git;
  }

  /**
   * Push da branch (quando há commits) e PR: reaproveita o aberto da branch ou cria um. Grava o PR e zera o CI
   * na linha do repositório, avisa e notifica.
   */
  private async enviarAoPr(
    tarefa: Tarefa,
    linha: LinhaGit,
    topo: string,
    textos: { tituloPr: string; corpoPr: string },
    provedor: GitProvider,
    enviarCommits: boolean,
    opcoes: { rascunho?: boolean } = {},
  ): Promise<{ git: GitTarefa; pr: PrRemoto; novo: boolean }> {
    const repo = linha.repo!;
    if (enviarCommits) await enviar(topo, linha.branch, await this.autenticacao(topo));
    const sha = await shaAtual(topo);

    let pr = linha.prNumero ? await provedor.lerPr(repo, linha.prNumero).catch(() => null) : null;
    if (!pr || pr.estado !== 'aberto') pr = await provedor.prDaBranch(repo, linha.branch);
    const novo = !pr || pr.estado !== 'aberto';
    if (novo) {
      pr = await provedor.criarPr(repo, {
        titulo: textos.tituloPr,
        corpo: textos.corpoPr,
        head: linha.branch,
        base: linha.base,
        ...(opcoes.rascunho ? { rascunho: true } : {}),
      });
    }
    const aberto = pr!;
    if (!novo) await this.responderCorrigidos(provedor, repo, aberto.numero, tarefa.id, sha, linha.repoId);
    this.banco
      .update(tarefasGit)
      .set({
        prNumero: aberto.numero,
        prUrl: aberto.url,
        prEstado: aberto.estado,
        sha,
        ciEstado: 'pendente',
        ciChecks: '[]',
        ciVerificadoEm: null,
        ciVoltasSemCheck: 0,
        ciResumo: null,
        erroPublicacao: null,
      })
      .where(and(eq(tarefasGit.tarefaId, tarefa.id), eq(tarefasGit.repoId, linha.repoId)))
      .run();
    const resultado = this.avisar(tarefa.projetoId, tarefa.id, linha.repoId)!;
    this.notificacoes.notificar({
      evento: 'pr-aberto',
      prioridade: 'normal',
      titulo: `${tarefa.codigo} · ${novo ? 'PR aberto' : 'PR atualizado'}${linha.repoId ? ` (${linha.repoId})` : ''}`,
      corpo: `#${aberto.numero} ${tarefa.titulo}`,
      projetoId: tarefa.projetoId,
      tarefaId: tarefa.id,
      url: aberto.url,
    });
    return { git: resultado, pr: aberto, novo };
  }

  /**
   * Tarefa de workspace (v0.12): commit em cada worktree; os repositórios sem mudança ficam sem commit e sem PR
   * (`sem-mudancas`); os outros vão ao PR, como no projeto de um repositório. Confere que todos os que mudaram
   * têm GitHub antes do primeiro push. No fim, cada PR ganha a seção "Parte de:" com os dos outros repositórios.
   */
  private async publicarWorkspace(tarefa: Tarefa, opcoes: { rascunho?: boolean } = {}, arvores: Record<string, string> | null = null): Promise<GitTarefa[]> {
    const feitos: string[] = [];
    const ws = buscarProjeto(this.banco, tarefa.projetoId);
    const fora = this.foraDoCommitDoWorkspace(ws);
    const linhas = this.linhasDoWorkspace(tarefa);
    if (!linhas.some((l) => l.worktree))
      throw new BadRequestException({ mensagem: 'A tarefa não tem worktree.' });
    // Uma tentativa nova começa limpa: quem falhar de novo grava o motivo outra vez (`falhaAoPublicar`).
    this.banco
      .update(tarefasGit)
      .set({ erroPublicacao: null })
      .where(and(eq(tarefasGit.tarefaId, tarefa.id), ne(tarefasGit.repoId, '')))
      .run();
    let atual = '';
    try {
      // 1) Commit local em cada repositório (nada sai da máquina ainda).
      const planos: { linha: LinhaGit; topo: string | null; novos: boolean; textos: Awaited<ReturnType<GitService['textosDaPublicacao']>> }[] = [];
      for (const linha of linhas) {
        atual = linha.repoId;
        const textos = await this.textosDaPublicacao(tarefa, ws.caminho, linha.repo);
        if (!linha.worktree || !(await existe(linha.worktree))) {
          // Sem worktree, a branch não pode ter commits que nunca foram enviados: eles ficariam fora do PR.
          if (await this.branchComCommitsParados(ws, linha))
            throw new Error(
              `O worktree de ${linha.repoId} não existe mais, mas a branch ${linha.branch} tem commits que não foram enviados. Recrie o worktree (rode a tarefa de novo) ou envie a branch pelo git antes de aprovar.`,
            );
          planos.push({ linha, topo: null, novos: false, textos });
          continue;
        }
        const topo = (await raizDoRepositorio(linha.worktree)) ?? linha.worktree;
        if (await commitarTudo(topo, fora, textos.tituloCommit, textos.corpoCommit)) {
          await this.lembrarCommit(topo);
          feitos.push(topo);
        }
        await this.conferirCommit(topo, linha.repoId, arvores, feitos);
        planos.push({ linha, topo, novos: await this.temCommitsParaEnviar(topo, linha), textos });
      }
      const semGithub = planos.find((p) => (p.novos || p.linha.prNumero) && !p.linha.repo);
      if (semGithub) {
        atual = semGithub.linha.repoId;
        throw new Error('O remoto origin não é do GitHub (ou não existe).');
      }

      // 2) Push e PR de cada repositório que mudou.
      const provedor = await this.github.provedor();
      const prs: { linha: LinhaGit; numero: number; corpo: string | null; aberto: boolean }[] = [];
      for (const p of planos) {
        atual = p.linha.repoId;
        if (p.novos && p.topo) {
          const r = await this.enviarAoPr(tarefa, p.linha, p.topo, p.textos, provedor, true, opcoes);
          prs.push({ linha: p.linha, numero: r.pr.numero, corpo: r.novo ? p.textos.corpoPr : null, aberto: true });
        } else if (p.linha.prNumero) {
          // Nada novo neste repositório e o PR já existe: só confere o estado. Um PR fechado sem merge não entra
          // em "Parte de:" (nem nos outros, nem ganha a seção); um mergeado é citado, mas não é editado.
          const pr = await provedor.lerPr(p.linha.repo!, p.linha.prNumero);
          if (pr.estado !== p.linha.prEstado) this.atualizar(tarefa.projetoId, tarefa.id, { prEstado: pr.estado }, p.linha.repoId);
          if (pr.estado !== 'fechado')
            prs.push({ linha: p.linha, numero: p.linha.prNumero, corpo: null, aberto: pr.estado === 'aberto' });
        } else {
          this.banco
            .update(tarefasGit)
            .set({ prEstado: SEM_MUDANCAS, erroPublicacao: null })
            .where(and(eq(tarefasGit.tarefaId, tarefa.id), eq(tarefasGit.repoId, p.linha.repoId)))
            .run();
          this.avisar(tarefa.projetoId, tarefa.id, p.linha.repoId);
        }
      }

      // 3) "Parte de:" em cada PR aberto, com os dos outros repositórios (só troca a seção; o resto da descrição
      // fica). Sem outros (um PR do conjunto fechou sem merge), a seção sai.
      for (const pr of prs.filter((x) => x.aberto)) {
        atual = pr.linha.repoId;
        const outros = prs.filter((o) => o !== pr).map((o) => ({ repo: o.linha.repo!, numero: o.numero }));
        const corpo = pr.corpo ?? (await provedor.cabecalhoPr(pr.linha.repo!, pr.numero)).corpo;
        const novo = comVinculados(corpo, tarefa.codigo, outros);
        if (novo !== corpo) await provedor.atualizarPr(pr.linha.repo!, pr.numero, novo);
      }
    } catch (erro) {
      if (erro instanceof ConteudoMudouNoCommit) throw erro;
      throw this.falhaAoPublicar(tarefa, atual, erro);
    }
    for (const l of linhas) this.avisar(tarefa.projetoId, tarefa.id, l.repoId);
    this.logger.log(`${tarefa.codigo}: entrega publicada nos repositórios ${linhas.map((l) => l.repoId).join(', ')}.`);
    return this.dosRepositorios(tarefa);
  }

  /** Árvore da branch da tarefa no repositório principal do workspace (worktree removido); `null` se não dá para ler. */
  private async arvoreDaBranch(ws: LinhaProjeto, linha: LinhaGit): Promise<string | null> {
    const r = (await this.workspaces.repositorios(ws.id)).find((x) => x.id === linha.repoId);
    const topo = r ? await raizDoRepositorio(buscarProjeto(this.banco, r.projetoId).caminho) : null;
    if (!topo || !branchValida(linha.branch)) return null;
    const a = await git(topo, ['rev-parse', '--verify', '--quiet', `refs/heads/${linha.branch}^{tree}`]);
    return a.codigo === 0 ? a.saida.trim() : null;
  }

  /**
   * Repositório de workspace sem worktree: a branch da tarefa, no repositório principal, tem commits que o
   * `origin` não tem (nem na branch, nem na base)? Sem achar o repositório no workspace, não dá para saber:
   * lança, em vez de tratar como "sem mudanças".
   */
  private async branchComCommitsParados(ws: LinhaProjeto, linha: LinhaGit): Promise<boolean> {
    const r = (await this.workspaces.repositorios(ws.id)).find((x) => x.id === linha.repoId);
    const topo = r ? await raizDoRepositorio(buscarProjeto(this.banco, r.projetoId).caminho) : null;
    if (!topo)
      throw new Error(
        `O worktree de ${linha.repoId} não existe mais e o repositório não está no workspace: não dá para conferir a branch ${linha.branch}.`,
      );
    if (!branchValida(linha.branch) || !(await branchExiste(topo, linha.branch))) return false;
    const existeRef = async (ref: string) => (await git(topo, ['rev-parse', '--verify', '--quiet', ref])).codigo === 0;
    const desde = (await existeRef(`refs/remotes/origin/${linha.branch}`))
      ? `refs/remotes/origin/${linha.branch}`
      : (await existeRef(`refs/remotes/origin/${linha.base}`))
        ? `refs/remotes/origin/${linha.base}`
        : linha.base;
    const c = await git(topo, ['rev-list', '--count', `${desde}..refs/heads/${linha.branch}`]);
    return c.codigo !== 0 || Number(c.saida.trim()) > 0;
  }

  /** Responde "Corrigido em <sha>" nos comentários que o usuário mandou o agente corrigir. */
  private async responderCorrigidos(
    provedor: GitProvider,
    repo: string,
    numero: number,
    tarefaId: string,
    sha: string,
    repoId = '',
  ): Promise<void> {
    const itens = this.prs.tirarAResponder(tarefaId, repoId);
    if (!itens.length) return;
    const texto = `Corrigido em ${sha.slice(0, 7)}.`;
    try {
      for (const i of itens.filter((x) => x.tipo === 'linha'))
        await provedor.responderNoPr(repo, numero, texto, i.id);
      if (itens.some((x) => x.tipo !== 'linha'))
        await provedor.responderNoPr(
          repo,
          numero,
          `${texto} (comentários da conversa e das revisões)`,
        );
    } catch (erro) {
      this.logger.warn(`Respostas no PR #${numero}: ${(erro as Error).message}`);
    }
  }

  /**
   * Remove o worktree (a branch e o PR ficam). Na tarefa de workspace, remove o de cada repositório (a pasta da
   * tarefa, com o pedido e os entregáveis, fica) e devolve o git do primeiro.
   */
  removerWorktree(projetoId: string, tarefaId: string): Promise<GitTarefa> {
    const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
    return this.fila.rodar(tarefaId, async () => {
      const doWorkspace = this.linhasDoWorkspace(tarefa);
      if (doWorkspace.length) {
        for (const l of doWorkspace) await this.removerDoRepositorio(projetoId, l);
        return this.dosRepositorios(tarefa)[0]!;
      }
      const linha = linhaGit(this.banco, tarefaId);
      if (!linha)
        throw new BadRequestException({ mensagem: 'A tarefa não tem branch nem worktree.' });
      if (linha.worktree) {
        const projeto = buscarProjeto(this.banco, projetoId);
        const topo = (await raizDoRepositorio(projeto.caminho)) ?? projeto.caminho;
        const pastaWorktree = (await raizDoRepositorio(linha.worktree)) ?? linha.worktree;
        try {
          await removerWorktree(topo, pastaWorktree);
        } catch (erro) {
          throw new BadRequestException({ mensagem: (erro as Error).message });
        }
        this.banco
          .update(tarefasGit)
          .set({ worktree: null })
          .where(and(eq(tarefasGit.tarefaId, tarefaId), eq(tarefasGit.repoId, '')))
          .run();
      }
      return this.avisar(projetoId, tarefaId)!;
    });
  }

  /**
   * Worktree de um repositório do workspace: sai pelo `git worktree remove` do repositório dono dele (achado
   * pelo próprio worktree, mesmo que o repositório tenha saído do workspace).
   */
  private async removerDoRepositorio(projetoId: string, linha: LinhaGit): Promise<void> {
    if (!linha.worktree) return;
    const pastaWorktree = (await raizDoRepositorio(linha.worktree)) ?? linha.worktree;
    if (await existe(pastaWorktree)) {
      const topo = await repositorioDono(pastaWorktree);
      if (!topo)
        throw new BadRequestException({ mensagem: `O worktree de ${linha.repoId} não é mais um worktree do git: ${pastaWorktree}.` });
      try {
        await removerWorktree(topo, pastaWorktree);
      } catch (erro) {
        throw new BadRequestException({ mensagem: `${linha.repoId}: ${(erro as Error).message}` });
      }
    }
    this.banco
      .update(tarefasGit)
      .set({ worktree: null })
      .where(and(eq(tarefasGit.tarefaId, linha.tarefaId), eq(tarefasGit.repoId, linha.repoId)))
      .run();
    this.avisar(projetoId, linha.tarefaId, linha.repoId);
  }

  /**
   * Polling do CI na tarefa de workspace (v0.12): quando todos os repositórios estão com o PR mergeado ou fechado
   * (ou ficaram sem mudanças), os worktrees saem; a pasta da tarefa fica. Um worktree com algo que não foi
   * commitado fica onde está, com um aviso no log: nada é apagado sem o usuário pedir.
   */
  limparWorkspace(projetoId: string, tarefaId: string): Promise<void> {
    return this.fila.rodar(tarefaId, async () => {
      const linhas = linhasGit(this.banco, tarefaId).filter((l) => l.repoId);
      const terminou = (l: LinhaGit) =>
        l.prEstado === SEM_MUDANCAS || (!!l.prNumero && (l.prEstado === 'mergeado' || l.prEstado === 'fechado'));
      if (!linhas.length || !linhas.every(terminou)) return;
      const projeto = buscarProjeto(this.banco, projetoId);
      for (const l of linhas) {
        if (!l.worktree) continue;
        const pasta = (await raizDoRepositorio(l.worktree)) ?? l.worktree;
        if ((await existe(pasta)) && (await temMudancaLocal(pasta, []))) {
          this.logger.warn(`Worktree de ${l.repoId} ficou (tem mudanças não commitadas): ${pasta}.`);
          continue;
        }
        await this.removerDoRepositorio(projetoId, l).catch((erro: unknown) =>
          this.logger.warn(`Worktree de ${l.repoId} em ${projeto.nome}: ${(erro as Error).message}`),
        );
      }
    });
  }

  /** Atualização vinda do polling do CI (estado, checks, PR mergeado/fechado) na linha do repositório. */
  atualizar(
    projetoId: string,
    tarefaId: string,
    set: Partial<typeof tarefasGit.$inferInsert>,
    repoId = '',
  ): GitTarefa | null {
    this.banco
      .update(tarefasGit)
      .set(set)
      .where(and(eq(tarefasGit.tarefaId, tarefaId), eq(tarefasGit.repoId, repoId)))
      .run();
    return this.avisar(projetoId, tarefaId, repoId);
  }
}

/** Há algo não commitado no worktree (fora dos caminhos em `fora`)? */
async function temMudancaLocal(pasta: string, fora: string[]): Promise<boolean> {
  const r = await git(pasta, [
    'status',
    '--porcelain',
    '--untracked-files=all',
    '--',
    '.',
    ...fora.map((f) => `:(exclude)${f}`),
  ]);
  return r.codigo !== 0 || r.saida.trim() !== '';
}

/** Quais das pastas `fora` têm mudança (arquivo novo, alterado ou apagado) no worktree, para avisar antes do commit. */
async function mudancasEm(pasta: string, fora: string[]): Promise<string[]> {
  const com: string[] = [];
  for (const f of fora) {
    const r = await git(pasta, ['status', '--porcelain', '--untracked-files=all', '--', f]);
    if (r.codigo === 0 && r.saida.trim() !== '') com.push(f);
  }
  return com;
}

/** Pasta do repositório dono de um worktree (`null` se a pasta não é mais um worktree). */
async function repositorioDono(worktree: string): Promise<string | null> {
  const r = await git(worktree, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (r.codigo !== 0) return null;
  const comum = r.saida.trim();
  return posix.basename(comum.split(sep).join('/')) === '.git' ? join(comum, '..') : comum;
}

/**
 * Branch do worktree registrado em `pasta` no repositório (`''` se estiver sem branch); `undefined` se
 * nenhum worktree do repositório está nesse caminho.
 */
async function worktreeRegistrado(topo: string, pasta: string): Promise<string | undefined> {
  const r = await git(topo, ['worktree', 'list', '--porcelain']);
  if (r.codigo !== 0) return undefined;
  const alvo = await realpath(pasta).catch(() => pasta);
  for (const bloco of r.saida.split(/\n\n+/)) {
    const caminho = /^worktree (.+)$/m.exec(bloco)?.[1];
    if (!caminho || (await realpath(caminho).catch(() => caminho)) !== alvo) continue;
    return /^branch refs\/heads\/(.+)$/m.exec(bloco)?.[1] ?? '';
  }
  return undefined;
}

async function existe(caminho: string): Promise<boolean> {
  try {
    return (await lstat(caminho)).isDirectory();
  } catch {
    return false;
  }
}

/** Arquivo da pasta da tarefa com os textos de git da última entrega (fica fora do commit). */
export const ARQUIVO_GIT_ENTREGA = 'git.json';

function lerGitDaEntrega(texto: string | null): NonNullable<EntradaEntrega['git']> {
  if (!texto) return {};
  try {
    return EntradaEntrega.shape.git.unwrap().parse(JSON.parse(texto));
  } catch {
    return {};
  }
}

/** Skills do projeto em `.claude/skills/<nome>/SKILL.md`. */
async function skillsDoProjeto(caminho: string): Promise<string[]> {
  try {
    const itens = await readdir(join(caminho, '.claude', 'skills'), { withFileTypes: true });
    return itens
      .filter((i) => i.isDirectory() && /^[A-Za-z0-9._-]+$/.test(i.name))
      .map((i) => i.name)
      .sort();
  } catch {
    return [];
  }
}
