import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import {
  ARQUIVO_DA_ETAPA,
  EntradaEntrega,
  GitDoProjeto,
  type PadroesGit,
  StatusNaIssue,
  type ConfigGitProjetoPatch,
  type GitTarefa,
  type PreviaPublicacao,
  type Tarefa,
} from '@bayeux/core';
import { eq } from 'drizzle-orm';
import { cp, lstat, mkdir, readdir } from 'node:fs/promises';
import { join, posix, relative, sep } from 'node:path';
import { BANCO, type Banco } from '../banco/banco';
import { projetos, tarefasGit } from '../banco/schema';
import { lerTexto } from '../comum/arquivos';
import { FilaPorChave } from '../comum/fila';
import { git } from '../comum/git';
import { buscarProjeto, type LinhaProjeto } from '../comum/projeto';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { EventosService } from '../eventos/eventos.service';
import { NotificacoesService } from '../notificacoes/notificacoes.service';
import { TarefasService } from '../tarefas/tarefas.service';
import { enderecosGithub } from './github/cliente';
import { GithubService } from './github.service';
import { PrService } from './pr.service';
import type { GitProvider } from './provedores';
import { linhaGit, paraGitTarefa } from './linha';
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

/** Trecho de um entregável no corpo do PR. */
const LIMITE_SECAO = 3000;

export interface PreparoTarefa {
  /** Pasta onde o agente trabalha (worktree ou pasta do projeto). */
  raiz: string;
  /** Avisos para mostrar no chat (ex.: arquivos do Bayeux fora do git). */
  avisos: string[];
}

function cortar(texto: string, max = LIMITE_SECAO): string {
  const limpo = texto.trim();
  return limpo.length > max ? `${limpo.slice(0, max - 1)}…` : limpo;
}

/** Corpo do PR: resumo da entrega, `execucao.md`, `revisao.md` e `Closes #N` (issue de origem). */
export function corpoDoPr(dados: {
  codigo: string;
  entrega: string | null;
  execucao: string | null;
  revisao: string | null;
  fecha: number | null;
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
  if (dados.fecha) partes.push(`Closes #${dados.fecha}`);
  return partes.join('\n\n');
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
    buscarProjeto(this.banco, projetoId);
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

  private avisar(projetoId: string, tarefaId: string): GitTarefa | null {
    const git = this.obter(tarefaId);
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
      const linha = linhaGit(this.banco, tarefa.id);
      if (linha?.worktree && (await existe(linha.worktree)))
        return { raiz: linha.worktree, avisos: [] };

      const topo = await raizDoRepositorio(projeto.caminho);
      const usar = projeto.usarWorktree ?? !!topo;
      // Projeto sem git (ou opção desligada) e tarefa que nunca teve worktree: como até a v0.8.
      if (!topo || (!usar && !linha)) return { raiz: projeto.caminho, avisos: [] };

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
          .where(eq(tarefasGit.tarefaId, tarefa.id))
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
      for (const caminho of ['AGENTS.md', '.bayeux/grafo'])
        if (!(await rastreadoNaBase(topo, inicio, `${prefixo}${caminho}`))) faltando.push(caminho);
      if (faltando.length) {
        avisos.push(
          `${faltando.join(' e ')} não ${faltando.length > 1 ? 'estão commitados' : 'está commitado'} em ${base}: no worktree o agente não ${faltando.length > 1 ? 'os' : 'o'} vê pelo caminho normal (lê da pasta do projeto, só como contexto). Commite os arquivos do Bayeux para as próximas tarefas.`,
        );
      }
      this.logger.log(`Worktree de ${tarefa.codigo}: ${branch} a partir de ${inicio}.`);
      return { raiz, avisos };
    });
  }

  /** Branch pelo modelo do projeto; se o nome já existe (outra tarefa), acrescenta o código da tarefa. */
  private async branchNova(topo: string, tarefa: Tarefa, modelo: string): Promise<string> {
    const vars = variaveisDaTarefa(tarefa);
    let nome = branchPeloModelo(modelo, vars);
    if (!nome || !branchValida(nome)) nome = branchPeloModelo('bayeux/{codigo}-{slug}', vars);
    if (await branchExiste(topo, nome)) nome = `${nome}-${tarefa.codigo.toLowerCase()}`;
    for (let i = 2; (await branchExiste(topo, nome)) && i < 50; i++)
      nome = `${nome.replace(/-\d+$/, '')}-${i}`;
    return nome;
  }

  /**
   * O usuário aprovou a entrega: commit convencional, push e PR (ou só push, se o PR já existe).
   * Falha: grava o motivo em `erroPublicacao` e lança (a tarefa fica em Para revisar).
   */
  publicar(tarefa: Tarefa): Promise<GitTarefa> {
    return this.fila.rodar(tarefa.id, async () => {
      const linha = linhaGit(this.banco, tarefa.id);
      if (!linha?.worktree)
        throw new BadRequestException({ mensagem: 'A tarefa não tem worktree.' });
      try {
        const resultado = await this.publicarNoWorktree(tarefa, linha.worktree);
        return resultado;
      } catch (erro) {
        const mensagem =
          erro instanceof BadRequestException
            ? ((erro.getResponse() as { mensagem?: string }).mensagem ?? erro.message)
            : (erro as Error).message;
        this.banco
          .update(tarefasGit)
          .set({ erroPublicacao: mensagem })
          .where(eq(tarefasGit.tarefaId, tarefa.id))
          .run();
        this.avisar(tarefa.projetoId, tarefa.id);
        throw new BadRequestException({ mensagem: `Não foi possível abrir o PR: ${mensagem}` });
      }
    });
  }

  /** Commit e PR que a publicação vai usar, a partir dos entregáveis no worktree. */
  private async textosDaPublicacao(tarefa: Tarefa, raiz: string, repo: string | null) {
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
    const fecha = repo && tarefa.origem?.repo === repo ? tarefa.origem.numero : null;
    const corpoPr = doAgente.descricaoPr
      ? `${doAgente.descricaoPr}${fecha && !new RegExp(`#${fecha}\\b`).test(doAgente.descricaoPr) ? `\n\nCloses #${fecha}` : ''}`
      : corpoDoPr({ codigo: tarefa.codigo, entrega, execucao, revisao, fecha });
    return {
      tituloCommit: linhaCurta(aplicarModelo(padroes.modeloCommit, vars), 100),
      corpoCommit: resumoDaEntrega(entrega),
      tituloPr: linhaCurta(doAgente.tituloPr ?? aplicarModelo(padroes.modeloTituloPr, vars), 120),
      corpoPr,
    };
  }

  /** Prévia do que "Aprovar" faz; `null` se a tarefa não trabalha num worktree. */
  async previa(tarefa: Tarefa): Promise<PreviaPublicacao | null> {
    const linha = linhaGit(this.banco, tarefa.id);
    if (!linha?.worktree || !(await existe(linha.worktree))) return null;
    const textos = await this.textosDaPublicacao(tarefa, linha.worktree, linha.repo);
    const prAberto =
      linha.prNumero && linha.prUrl && linha.prEstado === 'aberto'
        ? { numero: linha.prNumero, url: linha.prUrl }
        : null;
    return {
      branch: linha.branch,
      base: linha.base,
      repo: linha.repo,
      ...textos,
      prExistente: prAberto,
    };
  }

  private async publicarNoWorktree(tarefa: Tarefa, raiz: string): Promise<GitTarefa> {
    const linha = linhaGit(this.banco, tarefa.id)!;
    if (!linha.repo) throw new Error('O remoto origin não é do GitHub (ou não existe).');
    const provedor = await this.github.provedor();
    const topo = (await raizDoRepositorio(raiz)) ?? raiz;

    const textos = await this.textosDaPublicacao(tarefa, raiz, linha.repo);
    try {
      await commitarTudo(topo, textos.tituloCommit, textos.corpoCommit);
    } catch (erro) {
      throw new Error((erro as Error).message, { cause: erro });
    }
    const base = `refs/remotes/origin/${linha.base}`;
    const temBaseRemota =
      (await git(topo, ['rev-parse', '--verify', '--quiet', base])).codigo === 0;
    if (
      !(await temCommitsNovos(topo, linha.branch, temBaseRemota ? base : linha.base)) &&
      linha.prNumero
    ) {
      // Nada novo e o PR já existe: só confere o estado.
    } else {
      await enviar(topo, linha.branch, await this.autenticacao(topo));
    }
    const sha = await shaAtual(topo);

    let pr = linha.prNumero
      ? await provedor.lerPr(linha.repo, linha.prNumero).catch(() => null)
      : null;
    if (!pr || pr.estado !== 'aberto') pr = await provedor.prDaBranch(linha.repo, linha.branch);
    const novo = !pr || pr.estado !== 'aberto';
    if (novo) {
      pr = await provedor.criarPr(linha.repo, {
        titulo: textos.tituloPr,
        corpo: textos.corpoPr,
        head: linha.branch,
        base: linha.base,
      });
    }
    const aberto = pr!;
    if (!novo) await this.responderCorrigidos(provedor, linha.repo, aberto.numero, tarefa.id, sha);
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
      .where(eq(tarefasGit.tarefaId, tarefa.id))
      .run();
    const resultado = this.avisar(tarefa.projetoId, tarefa.id)!;
    this.notificacoes.notificar({
      evento: 'pr-aberto',
      prioridade: 'normal',
      titulo: `${tarefa.codigo} · ${novo ? 'PR aberto' : 'PR atualizado'}`,
      corpo: `#${aberto.numero} ${tarefa.titulo}`,
      projetoId: tarefa.projetoId,
      tarefaId: tarefa.id,
      url: aberto.url,
    });
    return resultado;
  }

  /** Responde "Corrigido em <sha>" nos comentários que o usuário mandou o agente corrigir. */
  private async responderCorrigidos(
    provedor: GitProvider,
    repo: string,
    numero: number,
    tarefaId: string,
    sha: string,
  ): Promise<void> {
    const itens = this.prs.tirarAResponder(tarefaId);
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

  /** Remove o worktree (a branch e o PR ficam). */
  removerWorktree(projetoId: string, tarefaId: string): Promise<GitTarefa> {
    this.tarefas.obter(projetoId, tarefaId);
    return this.fila.rodar(tarefaId, async () => {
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
          .where(eq(tarefasGit.tarefaId, tarefaId))
          .run();
      }
      return this.avisar(projetoId, tarefaId)!;
    });
  }

  /** Atualização vinda do polling do CI (estado, checks, PR mergeado/fechado). */
  atualizar(
    projetoId: string,
    tarefaId: string,
    set: Partial<typeof tarefasGit.$inferInsert>,
  ): GitTarefa | null {
    this.banco.update(tarefasGit).set(set).where(eq(tarefasGit.tarefaId, tarefaId)).run();
    return this.avisar(projetoId, tarefaId);
  }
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
