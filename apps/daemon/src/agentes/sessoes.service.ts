import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type BeforeApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import {
  AGENTE_EXECUTOR_SKILL,
  AGENTE_UNICO,
  atividadeParada,
  type AtividadeSessao,
  type CorrigirPeloPr,
  type Evento,
  ConteudoMensagem,
  ConteudoPergunta,
  EstadoPergunta,
  EstadoSessao,
  ESTADOS_VIVOS,
  MODO_PADRAO,
  ModoPermissao,
  ProvedorId,
  ROTULO_MODO,
  RespostaPergunta,
  Esforco,
  etapaDoStatus,
  rotear,
  type DiffArquivo,
  type EtapaUso,
  type EntradaEntrega,
  type ImagemProva,
  type Mensagem,
  type Pergunta,
  type Sessao,
  type SessaoDetalhe,
  type SessaoResumo,
  type Tarefa,
  NomeEtapa,
  repoDaEtapa,
} from '@bayeux/core';
import { definirFerramentas, ErroFerramenta, type ContextoCamposIssue, type ContextoFerramentas } from '@bayeux/mcp-server';
import { somarUso, type AIProvider, type EventoAgente, type OpcoesSessao, type RegraPermissao, type UsoAcumulado } from '@bayeux/providers';
import { and, asc, desc, eq, inArray, isNull, max, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { join, relative, sep } from 'node:path';
import { BANCO, type Banco } from '../banco/banco';
import { mensagens, orquestracoes, perguntas, sessoes, tarefas } from '../banco/schema';
import { gravar, lerTexto } from '../comum/arquivos';
import { buscarProjeto, dadosDe, vizinhosParaLeitura } from '../comum/projeto';
import { ContasService } from '../contas/contas.service';
import { EFFORT } from '../instrucoes/claude-code';
import { InstrucoesService } from '../instrucoes/instrucoes.service';
import { EconomiaService } from '../uso/economia.service';
import { DocsProjetoService } from '../docs/docs-projeto.service';
import { UsoService } from '../uso/uso.service';
import { EventosService } from '../eventos/eventos.service';
import { ARQUIVO_GIT_ENTREGA, GitService } from '../git/git.service';
import { linhasGit, raizDaTarefa } from '../git/linha';
import { PrService } from '../git/pr.service';
import { recusarAgenteNaRaiz, TarefasService } from '../tarefas/tarefas.service';
import { QuadrosService } from '../quadros/quadros.service';
import { ExecucaoService, type DesfechoPasso } from '../processo/execucao.service';
import { PortaGithubService } from '../processo/porta-github.service';
import { GhLeituraService } from '../gh-leitura/gh-leitura.service';
import { GhSessoesService, type PermitidosGh } from '../gh-leitura/gh-sessoes.service';
import { reposDoProjeto } from '../quadros/repos';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { ferramentasPermitidas, resolverAgente } from './agentes-equipe';
import { ARQUIVO_RESUMO_SESSAO, entregavelDoPasso, mensagemInicial, promptDoFluxo, promptDoPasso } from './fluxo';
import { alteradosDosRepositorios, arquivosAlterados, diffDoArquivo, lerProva, textoDaEntrega, validarProvas } from './entrega';
import { completarProvas } from '../processo/provas';
import { registrarMemoria } from './memoria';
import { PROVEDOR } from './provedor';

export type LinhaSessao = typeof sessoes.$inferSelect;
type LinhaPergunta = typeof perguntas.$inferSelect;

/** O que só existe enquanto o agente está rodando. */
interface Viva {
  /** Mensagens enviadas pelo usuário enquanto o agente trabalhava: vão na próxima vez. */
  fila: string[];
  /** Respostas esperadas por `pedir_ajuda` (a ferramenta só volta quando o usuário responde). */
  ajudas: Map<string, (texto: string) => void>;
  /** A vez atual termina quando esta promessa resolve. */
  rodando: Promise<void>;
  /** Peso das respostas da vez por etapa, para dividir o uso (v0.6). */
  pesos: Map<EtapaUso, number>;
  /** Registros de uso da vez, para marcar o resultado quando ela terminar. */
  registros: string[];
  /** O que o agente faz agora (ajuste da v0.9): ferramenta em andamento, tempo da vez e segundo plano. */
  atividade: AtividadeSessao;
  /** Mensagem de cada ferramenta da vez, pelo id do provedor (para regravar com o resultado). */
  ferramentas: Map<string, Mensagem>;
}

/** Modelo e esforço fixados na conversa (trocar no meio invalida o cache de prompt). */
interface Fixos {
  modelo: string | null;
  esforco: string | null;
}

/**
 * Ganchos do orquestrador das equipes (v0.10), registrados por ele ao iniciar. As sessões de etapa
 * (`sessoes.etapa` preenchida) pedem a ele o prompt e as ferramentas e avisam quando a vez termina.
 */
export interface GanchosEquipe {
  /** Prompt de sistema e ferramentas da sessão de uma etapa (também ao retomar depois de reiniciar). */
  configDaSessao(linha: LinhaSessao, tarefa: Tarefa): Promise<{ promptSistema: string; ferramentasPermitidas?: string[]; maxTurnos?: number; mcps?: string[] }>;
  /** A vez do agente terminou (sem mensagens na fila): o orquestrador decide o próximo passo. */
  aoFimDaVez(sessaoId: string, resultado: 'sucesso' | 'erro' | 'interrompida'): Promise<void>;
  /** "Pedir ajustes" na entrega de uma tarefa com equipe: `true` se o orquestrador assumiu (nova rodada). */
  aoPedirAjustes(linha: LinhaSessao, motivo: string): Promise<boolean>;
  /** O usuário retomou a sessão de uma etapa (mensagem ou resposta): a orquestração volta a rodar. */
  aoRetomar(linha: LinhaSessao): Promise<void>;
  /** Uso novo registrado na tarefa (orçamento). */
  aoUso(linha: LinhaSessao): Promise<void>;
  /** A etapa da sessão julga (`se_reprovar`/`se_falhar`)? E é a última (pode entregar)? */
  papelDaEtapa(linha: LinhaSessao): { julga: boolean; ultima: boolean };
  verQuadro(projetoId: string): Promise<string>;
  enviarMensagem(linha: LinhaSessao, agente: string, texto: string): Promise<string>;
}

/** Parâmetros de uma sessão de etapa (v0.10), montados pelo orquestrador. */
export interface NovaSessaoEtapa {
  /** Chamado com o id da sessão logo depois de gravá-la, antes da primeira vez (o orquestrador marca a da vez). */
  aoCriar?: (sessaoId: string) => void;
  tarefa: Tarefa;
  etapa: NomeEtapa;
  agente: string;
  rodada: number;
  degrau: number;
  modelo: string;
  esforco: string;
  modo: ModoPermissao;
  contaId: string;
  mensagem: string;
  avisos: string[];
}

const ESPERA_ENCERRAMENTO_MS = 6_000;

/** Registro estruturado da entrega na pasta da tarefa (v0.14): a `EntradaEntrega` e os arquivos alterados. Nunca é lido de volta. */
export const ARQUIVO_ENTREGA_JSON = 'entrega.json';

/** A entrega para revisão não depende do agente vivo: não expira ao fechar o app nem segura "Aguardando você". */
const NAO_E_ENTREGA = sql`json_extract(${perguntas.conteudo}, '$.tipo') <> 'entrega'`;
/** Perguntas que expiram com o agente: nem a entrega nem as dos passos do processo (v0.14), que não dependem dele. */
/** Perguntas que expiram com o fim da vez do agente (a da entrega, a do passo do processo e a do GitHub não). */
const EXPIRA_COM_O_AGENTE = sql`(json_extract(${perguntas.conteudo}, '$.tipo') not in ('entrega', 'github') and json_extract(${perguntas.conteudo}, '$.passo') is null)`;
/** Ao reiniciar, também expira a pergunta do GitHub: a escrita que ela segurava ficava só na memória. */
const EXPIRA_AO_REINICIAR = sql`(${EXPIRA_COM_O_AGENTE} or json_extract(${perguntas.conteudo}, '$.tipo') = 'github')`;

const mensagemDeAjustes = (motivo: string) =>
  `Revisei a entrega e preciso de ajustes:\n\n${motivo || '(sem detalhes)'}\n\n` +
  'Faça os ajustes, verifique de novo e entregue outra vez com `entregar_para_revisao`.';

function paraSessao(l: LinhaSessao): Sessao {
  return {
    id: l.id,
    tarefaId: l.tarefaId,
    projetoId: l.projetoId,
    provedor: ProvedorId.parse(l.provedor),
    sessaoExterna: l.sessaoExterna,
    estado: EstadoSessao.parse(l.estado),
    modo: ModoPermissao.parse(l.modo),
    contaId: l.contaId,
    custoUsd: l.custoUsd,
    tokensEntrada: l.tokensEntrada,
    tokensSaida: l.tokensSaida,
    modelo: l.modelo,
    esforco: l.esforco,
    contextoTokens: l.contextoTokens,
    contextoJanela: l.contextoJanela,
    etapa: l.etapa === null ? null : NomeEtapa.parse(l.etapa),
    agente: l.agente,
    rodada: l.rodada,
    degrau: l.degrau,
    criadaEm: l.criadaEm,
    atualizadaEm: l.atualizadaEm,
  };
}

function paraPergunta(l: LinhaPergunta): Pergunta {
  return {
    id: l.id,
    sessaoId: l.sessaoId,
    tarefaId: l.tarefaId,
    conteudo: ConteudoPergunta.parse(JSON.parse(l.conteudo)),
    estado: EstadoPergunta.parse(l.estado),
    resposta: l.resposta ? RespostaPergunta.parse(JSON.parse(l.resposta)) : null,
    criadaEm: l.criadaEm,
    respondidaEm: l.respondidaEm,
  };
}

/** Texto que leva ao agente uma resposta dada depois que o app reiniciou (a pergunta original expirou). */
function respostaComoMensagem(conteudo: ConteudoPergunta, resposta: RespostaPergunta): string {
  if (conteudo.tipo === 'ajuda' && resposta.tipo === 'ajuda') {
    return `O app foi fechado enquanto você esperava a resposta da pergunta "${conteudo.texto}". A resposta é: ${resposta.texto}\n\nContinue a tarefa de onde parou.`;
  }
  if (conteudo.tipo === 'escolha' && resposta.tipo === 'escolha') {
    const linhas = Object.entries(resposta.respostas).map(([p, r]) => `- ${p} → ${r}`);
    return `O app foi fechado enquanto você esperava estas respostas:\n${linhas.join('\n')}\n\nContinue a tarefa de onde parou.`;
  }
  if (conteudo.tipo === 'plano' && resposta.tipo === 'permissao') {
    return resposta.decisao !== 'negar'
      ? `O app foi fechado enquanto você esperava a aprovação do plano. O usuário aprovou este plano:\n\n${conteudo.plano}\n\nExecute-o agora.`
      : `O app foi fechado enquanto você esperava a aprovação do plano. O usuário quer continuar planejando${resposta.motivo ? `: ${resposta.motivo}` : ''}.`;
  }
  if (conteudo.tipo === 'permissao' && resposta.tipo === 'permissao') {
    const permitido = resposta.decisao !== 'negar';
    return permitido
      ? `O app foi fechado enquanto você esperava a permissão para usar ${conteudo.ferramenta} (\`${conteudo.resumo}\`). O usuário permitiu: pode usar. Continue a tarefa de onde parou.`
      : `O app foi fechado enquanto você esperava a permissão para usar ${conteudo.ferramenta} (\`${conteudo.resumo}\`). O usuário negou${resposta.motivo ? `: ${resposta.motivo}` : ''}. Siga sem isso.`;
  }
  return 'Continue a tarefa de onde parou.';
}

/**
 * Conversas do agente com cada tarefa: inicia, envia mensagens, responde perguntas e permissões,
 * interrompe e retoma. Tudo o que o app mostra fica no SQLite; o histórico do agente fica no provedor.
 */
@Injectable()
export class SessoesService implements OnModuleInit, BeforeApplicationShutdown {
  private readonly logger = new Logger('Sessoes');
  private readonly vivas = new Map<string, Viva>();
  /** Sessões que o provedor conhece neste processo (as outras precisam de `retomarSessao`). */
  private readonly registradas = new Set<string>();
  /** `ghLeitura` das opções que o provedor guarda, por sessão (v0.15): o token é trocado nele a cada vez. */
  private readonly ghOpcoes = new Map<string, NonNullable<OpcoesSessao['ghLeitura']>>();
  /** Conversas sendo compactadas ("Pausar"): não aceitam mensagem até terminar. */
  private readonly compactando = new Set<string>();
  private encerrando = false;
  /** Tarefas com o agente único sendo iniciado (dois cliques ao mesmo tempo: o segundo leva 409). */
  private readonly iniciando = new Set<string>();
  private ganchos: GanchosEquipe | null = null;

  /** O orquestrador se registra aqui (evita dependência circular entre os serviços). */
  definirGanchos(g: GanchosEquipe): void {
    this.ganchos = g;
  }

  /** Ganchos só valem para sessões de etapa; as de agente único seguem o fluxo da v0.5. */
  private daEquipe(linha: LinhaSessao): GanchosEquipe | null {
    return linha.etapa ? this.ganchos : null;
  }

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    @Inject(PROVEDOR) private readonly provedor: AIProvider,
    private readonly eventos: EventosService,
    private readonly tarefas: TarefasService,
    private readonly contas: ContasService,
    private readonly instrucoes: InstrucoesService,
    private readonly uso: UsoService,
    private readonly economia: EconomiaService,
    private readonly docs: DocsProjetoService,
    private readonly git: GitService,
    private readonly prs: PrService,
    private readonly quadros: QuadrosService,
    private readonly execucao: ExecucaoService,
    private readonly porta: PortaGithubService,
    private readonly ghLeitura: GhLeituraService,
    private readonly ghSessoes: GhSessoesService,
    private readonly workspaces: WorkspacesService,
  ) {}

  /** Pasta onde a tarefa trabalha: o worktree dela (v0.9) ou a pasta do projeto. */
  private raiz(projetoId: string, tarefaId: string): string {
    return raizDaTarefa(this.banco, tarefaId, buscarProjeto(this.banco, projetoId).caminho);
  }

  /** Último estado do CI visto por tarefa, para contar no chat só as mudanças (não as repetições). */
  private readonly ciVisto = new Map<string, { estado: string | null; resumo: string | null }>();

  /**
   * Sessões de tarefa de workspace (v0.12): troca os caminhos relativos à raiz do workspace (pasta da tarefa,
   * `.bayeux-workspace/`) pelos relativos ao `cwd` (o worktree) em tudo que vai para o agente.
   */
  private readonly paraCwd = new Map<string, (texto: string) => string>();

  private traduzir(sessaoId: string, texto: string): string {
    return this.paraCwd.get(sessaoId)?.(texto) ?? texto;
  }

  /** O resultado do CI do PR aparece na conversa da tarefa (ajuste da v0.9). */
  private aoGitDaTarefa(e: Extract<Evento, { tipo: 'tarefa.git' }>): void {
    const ci = e.git?.ci ?? null;
    // Um estado por repositório (tarefa de workspace, v0.12).
    const chave = `${e.tarefaId}:${e.git?.repoId ?? ''}`;
    const antes = this.ciVisto.get(chave);
    this.ciVisto.set(chave, { estado: ci?.estado ?? null, resumo: ci?.resumo ?? null });
    // Sem estado anterior nesta execução do daemon: só registra (evita repetir depois de reiniciar).
    if (!antes || !ci || !e.git?.pr) return;
    const linha = this.linhaDaTarefa(e.projetoId, e.tarefaId);
    if (!linha) return;
    const pr = `PR #${e.git.pr.numero}${e.git.repoId ? ` (${e.git.repoId})` : ''}`;
    if (antes.estado === 'pendente' && ci.estado === 'passou') {
      this.gravarMensagem(linha.id, { papel: 'sistema', nivel: 'info', texto: `CI do ${pr} passou: ${ci.checks.map((c) => c.nome).join(', ') || 'sem checks'}.` });
    } else if (antes.estado === 'pendente' && ci.estado === 'falhou') {
      const falhos = ci.checks.filter((c) => c.estado === 'falhou').map((c) => c.nome);
      this.gravarMensagem(linha.id, {
        papel: 'sistema',
        nivel: 'erro',
        texto: `CI do ${pr} falhou: ${falhos.join(', ') || 'veja os checks'}. A tarefa foi para Falhou; peça a correção aqui e aprove de novo para enviar ao mesmo PR.`,
      });
    } else if (antes.estado === 'pendente' && ci.estado === 'sem-ci') {
      this.gravarMensagem(linha.id, { papel: 'sistema', nivel: 'info', texto: `O ${pr} não tem CI (nenhum check apareceu).` });
    }
    if (ci.resumo && ci.resumo !== antes.resumo) {
      this.gravarMensagem(linha.id, {
        papel: 'sistema',
        nivel: 'info',
        texto: `Resumo da falha do CI (também em ${e.git.repoId ? `ci-${e.git.repoId}.md` : 'ci.md'}):\n\n${ci.resumo}`,
      });
    }
  }

  /** Revisões e comentários novos no PR aparecem na conversa (o texto é de terceiros: só um trecho, como dado). */
  private aoPrDaTarefa(e: Extract<Evento, { tipo: 'tarefa.pr' }>): void {
    const linha = this.linhaDaTarefa(e.projetoId, e.tarefaId);
    if (!linha) return;
    const linhas = e.novidades.map((n) => {
      const acao =
        n.tipo === 'revisao'
          ? n.estado === 'aprovado'
            ? 'aprovou'
            : n.estado === 'mudancas'
              ? 'pediu mudanças'
              : 'revisou'
          : n.caminho
            ? `comentou em ${n.caminho}`
            : 'comentou';
      return `- @${n.autor} ${acao}${n.trecho ? `: “${n.trecho}”` : ''}`;
    });
    const mudancas = e.novidades.some((n) => n.tipo === 'revisao' && n.estado === 'mudancas');
    this.gravarMensagem(linha.id, {
      papel: 'sistema',
      nivel: mudancas ? 'erro' : 'info',
      texto: `Novidades no PR #${e.numero}:\n${linhas.join('\n')}\nVeja e responda na aba PR da tarefa; “Mandar para o agente” pede a correção aqui.`,
    });
  }

  /** Depois de reiniciar, nada está rodando: o que estava fica interrompido e as perguntas abertas expiram. */
  onModuleInit(): void {
    this.execucao.definirPonte({
      avisar: (sessaoId, texto, nivel) => this.avisar(sessaoId, texto, nivel),
      sessaoDaVez: (projetoId, tarefaId) => this.linhaDaTarefa(projetoId, tarefaId)?.id ?? null,
      temEntregaPendente: (projetoId, tarefaId) => this.temEntregaPendente(projetoId, tarefaId),
      abrirEntrega: (projetoId, tarefaId) => this.abrirEntrega(projetoId, tarefaId),
      perguntarConfirmacao: (projetoId, tarefaId, passo, texto, opcoes) => this.perguntarConfirmacao(projetoId, tarefaId, passo, texto, opcoes),
      fecharConfirmacao: (projetoId, tarefaId, passo, texto) => this.fecharConfirmacao(projetoId, tarefaId, passo, texto),
      devolverAjustes: (projetoId, tarefaId, motivo) => this.devolverAjustes(projetoId, tarefaId, motivo),
      iniciarPasso: (projetoId, tarefaId, passoId, mensagem) => this.iniciarPasso(projetoId, tarefaId, passoId, mensagem),
      sessaoDoPasso: (tarefaId, passoId) =>
        this.banco
          .select({ id: sessoes.id })
          .from(sessoes)
          .where(and(eq(sessoes.tarefaId, tarefaId), eq(sessoes.passo, passoId)))
          .orderBy(desc(sessoes.criadaEm), desc(sql`rowid`))
          .get()?.id ?? null,
      lembrar: (sessaoId, texto) => this.lembrar(sessaoId, texto),
      perguntarGithub: async (projetoId, tarefaId, conteudo) => {
        const linha = this.linhaDaTarefa(projetoId, tarefaId);
        if (!linha) return null;
        const id = randomUUID();
        // Sem mudar o status: a pergunta do GitHub não para o agente (nem vira "Aguardando você" por si).
        await this.criarPergunta(linha, id, conteudo, false);
        return id;
      },
    });
    this.eventos.ouvir((e) => {
      if (e.tipo === 'tarefa.git') this.aoGitDaTarefa(e);
      if (e.tipo === 'tarefa.pr') this.aoPrDaTarefa(e);
    });
    const agora = new Date().toISOString();
    const afetadas = this.banco
      .select()
      .from(sessoes)
      .where(inArray(sessoes.estado, [...ESTADOS_VIVOS]))
      .all();
    for (const s of afetadas) {
      this.banco.update(sessoes).set({ estado: 'interrompida', atualizadaEm: agora }).where(eq(sessoes.id, s.id)).run();
      this.banco
        .update(perguntas)
        .set({ estado: 'expirada' })
        .where(and(eq(perguntas.sessaoId, s.id), eq(perguntas.estado, 'pendente'), EXPIRA_AO_REINICIAR))
        .run();
      this.gravarMensagem(s.id, {
        papel: 'sistema',
        nivel: 'info',
        texto: 'O app foi fechado com o agente trabalhando. Envie uma mensagem (ou responda a pergunta aberta) para continuar.',
      });
    }
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.encerrando = true;
    const rodando = [...this.vivas.entries()].map(([id, viva]) => {
      const linha = this.banco.select().from(sessoes).where(eq(sessoes.id, id)).get();
      this.cancelarAjudas(viva, 'O app foi fechado antes da resposta.');
      this.ghSessoes.revogar(id);
      return Promise.all([linha ? this.provedor.encerrar(linha.sessaoExterna) : undefined, viva.rodando]);
    });
    const tempo = new Promise((ok) => setTimeout(ok, ESPERA_ENCERRAMENTO_MS).unref());
    await Promise.race([Promise.allSettled(rodando), tempo]);
  }

  // ── API ─────────────────────────────────────────────────────────────────────

  listar(filtro: { estado?: string[]; projetoId?: string; contaId?: string }): SessaoResumo[] {
    const condicoes = [];
    if (filtro.estado?.length) condicoes.push(inArray(sessoes.estado, filtro.estado));
    if (filtro.projetoId) condicoes.push(eq(sessoes.projetoId, filtro.projetoId));
    if (filtro.contaId) condicoes.push(eq(sessoes.contaId, filtro.contaId));
    const linhas = this.banco
      .select({ sessao: sessoes, tarefa: tarefas })
      .from(sessoes)
      .innerJoin(tarefas, eq(tarefas.id, sessoes.tarefaId))
      .where(condicoes.length ? and(...condicoes) : undefined)
      .orderBy(asc(sessoes.criadaEm))
      .all();
    return linhas.map(({ sessao, tarefa }) => {
      const t = this.tarefas.obter(tarefa.projetoId, tarefa.id).tarefa;
      return {
        sessao: paraSessao(sessao),
        codigo: t.codigo,
        titulo: t.titulo,
        status: t.status,
        perguntasPendentes: this.contarPendentes(sessao.id, true),
      };
    });
  }

  /** A conversa da vez (a mais recente) ou, com `sessaoId`, a de uma etapa e rodada anteriores. */
  obter(projetoId: string, tarefaId: string, sessaoId?: string): SessaoDetalhe {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) throw new NotFoundException({ mensagem: 'A tarefa ainda não tem conversa com o agente.' });
    if (!sessaoId || sessaoId === linha.id) return this.detalhe(linha);
    const outra = this.banco
      .select()
      .from(sessoes)
      .where(and(eq(sessoes.id, sessaoId), eq(sessoes.tarefaId, tarefaId)))
      .get();
    if (!outra) throw new NotFoundException({ mensagem: 'Conversa não encontrada nesta tarefa.' });
    return this.detalhe(outra);
  }

  /** Todas as conversas da tarefa, da primeira à da vez (equipes: uma por etapa e rodada). */
  listarDaTarefa(projetoId: string, tarefaId: string): Sessao[] {
    this.tarefas.obter(projetoId, tarefaId);
    return this.banco
      .select()
      .from(sessoes)
      .where(and(eq(sessoes.projetoId, projetoId), eq(sessoes.tarefaId, tarefaId)))
      .orderBy(asc(sessoes.criadaEm), asc(sql`rowid`))
      .all()
      .map(paraSessao);
  }

  /** A sessão está rodando (ou esperando resposta) neste processo. */
  viva(sessaoId: string): boolean {
    return this.vivas.has(sessaoId);
  }

  /** Sessão pelo id (orquestrador). */
  sessao(sessaoId: string): Sessao {
    return paraSessao(this.linha(sessaoId));
  }

  /** Mensagem de sistema na conversa (avisos do orquestrador). */
  avisar(sessaoId: string, texto: string, nivel: 'info' | 'erro' = 'info'): void {
    this.gravarMensagem(sessaoId, { papel: 'sistema', nivel, texto });
  }

  /** Manda uma mensagem do Bayeux ao agente da sessão (lembrete do orquestrador), como se fosse do usuário. */
  async lembrar(sessaoId: string, texto: string): Promise<void> {
    const linha = this.linha(sessaoId);
    this.gravarMensagem(linha.id, { papel: 'usuario', texto });
    const viva = this.vivas.get(linha.id);
    if (viva) viva.fila.push(texto);
    else await this.retomarEComecar(linha, texto);
  }

  /**
   * Sessão nova de uma etapa da equipe (v0.10): modelo, esforço, prompt e ferramentas da etapa, com a
   * mensagem do orquestrador como primeira mensagem. A vez começa na hora.
   */
  async iniciarEtapa(n: NovaSessaoEtapa): Promise<Sessao> {
    const id = randomUUID();
    const preparo = await this.git.preparar(n.tarefa);
    const fixos: Fixos = { modelo: n.modelo, esforco: n.esforco };
    const linhaPrevia = { id, etapa: n.etapa, agente: n.agente } as LinhaSessao;
    // Cópia da etapa para um repositório (v0.12): roda no worktree dele; as outras, no primeiro.
    const opts = await this.opcoes(id, raizDaEtapa(preparo, n.etapa), n.tarefa, [], n.modo, n.contaId, fixos, {}, linhaPrevia);
    const externa = await this.provedor.iniciarSessao(opts).catch((erro: unknown) => {
      this.paraCwd.delete(id);
      this.ghSessoes.revogar(id);
      throw erro;
    });
    const agora = new Date().toISOString();
    this.banco
      .insert(sessoes)
      .values({
        id,
        tarefaId: n.tarefa.id,
        projetoId: n.tarefa.projetoId,
        provedor: this.provedor.id,
        sessaoExterna: externa.id,
        estado: 'ociosa',
        modo: n.modo,
        contaId: n.contaId,
        modelo: fixos.modelo,
        esforco: fixos.esforco,
        etapa: n.etapa,
        agente: n.agente,
        rodada: n.rodada,
        degrau: n.degrau,
        criadaEm: agora,
        atualizadaEm: agora,
      })
      .run();
    this.registradas.add(externa.id);
    for (const aviso of [...preparo.avisos, ...n.avisos]) this.gravarMensagem(id, { papel: 'sistema', nivel: 'info', texto: aviso });
    this.gravarMensagem(id, { papel: 'usuario', texto: n.mensagem });
    n.aoCriar?.(id);
    this.comecarVez(id, n.mensagem);
    return paraSessao(this.linha(id));
  }

  /**
   * Conversa nova de um passo `agente` do processo de entrega (v0.14): o agente do passo (padrão: o embutido
   * `executor-de-skill`), com o prompt do passo (skill, provas e o aviso do Bayeux). Antes do `preparar-git`, roda na
   * pasta do projeto só com as ferramentas de leitura e as do Bayeux, sem preparar o git. A vez começa na hora.
   */
  async iniciarPasso(projetoId: string, tarefaId: string, passoId: string, mensagem: string): Promise<string> {
    const projeto = buscarProjeto(this.banco, projetoId);
    const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
    const passo = this.execucao.passoDaTarefa(tarefaId, passoId);
    if (!passo) throw new NotFoundException({ mensagem: `O passo "${passoId}" não existe no processo desta tarefa.` });
    const agente = await resolverAgente(projeto.caminho, dadosDe(this.banco, projeto).relativa, passo.agente ?? AGENTE_EXECUTOR_SKILL);
    if (!agente) throw new BadRequestException({ mensagem: `O agente "${passo.agente}" do passo ${passo.nome} não existe no projeto.` });
    const inicio = this.execucao.inicio(tarefaId);
    const contaId = this.contas.resolver(inicio.contaId, tarefa.contaId, projeto.contaId ?? null);
    const rota = rotear(tarefa.complexidade, tarefa);
    const fixos: Fixos = { modelo: agente.modelo ?? rota.modelo, esforco: agente.esforco ?? rota.esforco };
    const antesDoGit = this.execucao.antesDoGit(tarefaId, passoId);
    const preparo = antesDoGit ? { raiz: projeto.caminho, raizes: {}, avisos: [] as string[] } : await this.git.preparar(tarefa);
    // Antes do git o agente está na pasta do projeto (não num worktree) e tem o terminal: cada comando pede permissão,
    // qualquer que seja o modo com que a tarefa foi iniciada.
    const modo: ModoPermissao = antesDoGit ? 'perguntar' : inicio.modo;
    const id = randomUUID();
    const rodada = this.execucao.rodadaDoPasso(tarefaId, passoId);
    const linhaPrevia = { id, etapa: null, agente: agente.id, passo: passoId } as LinhaSessao;
    const opts = await this.opcoes(id, preparo.raiz, tarefa, [], modo, contaId, fixos, {}, linhaPrevia);
    const externa = await this.provedor.iniciarSessao(opts).catch((erro: unknown) => {
      this.paraCwd.delete(id);
      this.ghSessoes.revogar(id);
      throw erro;
    });
    const agora = new Date().toISOString();
    this.banco
      .insert(sessoes)
      .values({
        id,
        tarefaId,
        projetoId,
        provedor: this.provedor.id,
        sessaoExterna: externa.id,
        estado: 'ociosa',
        modo,
        contaId,
        modelo: fixos.modelo,
        esforco: fixos.esforco,
        agente: agente.id,
        passo: passoId,
        rodada: Math.max(1, rodada),
        criadaEm: agora,
        atualizadaEm: agora,
      })
      .run();
    this.registradas.add(externa.id);
    this.gravarMensagem(id, {
      papel: 'sistema',
      nivel: 'info',
      texto: `Passo ${passo.nome} do processo de entrega${passo.skill ? `, com a skill ${passo.skill}` : ''}.${preparo.raiz === projeto.caminho && this.execucao.antesDoGit(tarefaId, passoId) ? ' Antes do git da tarefa: o agente só lê a pasta do projeto.' : ''}`,
    });
    for (const aviso of preparo.avisos) this.gravarMensagem(id, { papel: 'sistema', nivel: 'info', texto: aviso });
    this.gravarMensagem(id, { papel: 'usuario', texto: mensagem });
    this.comecarVez(id, mensagem);
    return id;
  }

  /** A conversa da vez da tarefa, se houver (resposta do "Iniciar" quando o processo começa por outro passo). */
  detalheDaVez(projetoId: string, tarefaId: string): SessaoDetalhe | null {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    return linha ? this.detalhe(linha) : null;
  }

  /** Nova rodada numa conversa que já existe (retorno que retoma a execução). */
  marcarRodada(sessaoId: string, rodada: number): void {
    this.banco.update(sessoes).set({ rodada, atualizadaEm: new Date().toISOString() }).where(eq(sessoes.id, sessaoId)).run();
    const linha = this.linha(sessaoId);
    this.eventos.emitir({ tipo: 'sessao.atualizada', projetoId: linha.projetoId, sessao: paraSessao(linha) });
  }

  /** Interrompe a sessão da vez de uma tarefa, sem mensagem de sistema extra (orçamento, pausa). */
  async pararSessao(sessaoId: string): Promise<void> {
    const linha = this.linha(sessaoId);
    const viva = this.vivas.get(linha.id);
    if (!viva) return;
    viva.fila.length = 0;
    this.cancelarAjudas(viva, 'O Bayeux parou o agente.');
    // O gh só de leitura da sessão deixa de valer (um processo que o agente deixou rodando perde o acesso).
    this.ghSessoes.revogar(linha.id);
    await this.provedor.interromper(linha.sessaoExterna);
    await viva.rodando;
  }

  /** Uma sessão nova por tarefa, com o prompt da tarefa como primeira mensagem (409 se o processo ainda não abriu uma conversa). */
  async iniciar(projetoId: string, tarefaId: string, modo: ModoPermissao = MODO_PADRAO, contaEscolhida?: string): Promise<SessaoDetalhe> {
    const vez = await this.iniciarOuEsperar(projetoId, tarefaId, modo, contaEscolhida);
    if (!vez) {
      const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
      throw new ConflictException({ mensagem: `${tarefa.codigo} começou pelo processo de entrega; acompanhe os passos na tarefa.` });
    }
    return vez;
  }

  /** Como `iniciar`, mas `null` quando o processo começou sem abrir conversa (passo esperando as ferramentas das provas). */
  async iniciarOuEsperar(projetoId: string, tarefaId: string, modo: ModoPermissao = MODO_PADRAO, contaEscolhida?: string): Promise<SessaoDetalhe | null> {
    const projeto = buscarProjeto(this.banco, projetoId);
    const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
    if (this.linhaDaTarefa(projetoId, tarefaId)) {
      throw new ConflictException({ mensagem: `${tarefa.codigo} já tem uma conversa com o agente. Continue por ela.` });
    }
    recusarAgenteNaRaiz(tarefa);
    if (tarefa.origem?.externa && !tarefa.origem.aprovadaEm) {
      throw new ConflictException({
        mensagem: `${tarefa.codigo} veio de uma issue de @${tarefa.origem.autor}, de fora do repositório. Leia o pedido e aprove a tarefa antes de iniciar o agente.`,
      });
    }
    if (this.iniciando.has(tarefaId)) {
      throw new ConflictException({ mensagem: `${tarefa.codigo} já tem uma conversa com o agente. Continue por ela.` });
    }
    this.iniciando.add(tarefaId);
    try {
      // Processo de entrega (v0.14): congela e começa o primeiro passo. Sendo a equipe, aqui é o agente único; sendo
      // outro, o agente único começa quando o processo chegar no passo `equipe`.
      const comeco = await this.execucao.comecar(projetoId, tarefaId, { equipe: AGENTE_UNICO, modo, ...(contaEscolhida ? { contaId: contaEscolhida } : {}) });
      if (comeco === 'processo') {
        return this.detalheDaVez(projetoId, tarefaId);
      }
      return await this.iniciarAgenteUnico(projeto, tarefa, modo, contaEscolhida);
    } finally {
      this.iniciando.delete(tarefaId);
    }
  }

  /** O passo `equipe` do processo, depois de outro passo, é o agente único (a tarefa já tem conversas de passos). */
  async iniciarEquipeUnica(projetoId: string, tarefaId: string, modo: ModoPermissao, contaEscolhida?: string): Promise<SessaoDetalhe> {
    const projeto = buscarProjeto(this.banco, projetoId);
    const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
    return this.iniciarAgenteUnico(projeto, tarefa, modo, contaEscolhida);
  }

  private async iniciarAgenteUnico(
    projeto: ReturnType<typeof buscarProjeto>,
    tarefa: Tarefa,
    modo: ModoPermissao,
    contaEscolhida: string | undefined,
  ): Promise<SessaoDetalhe> {
    const projetoId = projeto.id;
    const tarefaId = tarefa.id;
    const id = randomUUID();
    if (contaEscolhida && !this.contas.existe(contaEscolhida)) throw new BadRequestException({ mensagem: 'Conta não encontrada.' });
    // Fica gravada na conversa: o histórico do Claude Code mora no perfil da conta.
    const contaId = this.contas.resolver(contaEscolhida, tarefa.contaId, projeto.contaId ?? null);
    // Modelo e esforço pela complexidade (ou a escolha da tarefa), fixados na conversa.
    const rota = rotear(tarefa.complexidade, tarefa);
    const fixos: Fixos = { modelo: rota.modelo, esforco: rota.esforco };
    // v0.9: a tarefa trabalha no worktree dela (branch bayeux/T-xxx), quando o projeto é git.
    const preparo = await this.git.preparar(tarefa);
    const opts = await this.opcoes(id, preparo.raiz, tarefa, [], modo, contaId, fixos, {});
    const externa = await this.provedor.iniciarSessao(opts).catch((erro: unknown) => {
      this.ghSessoes.revogar(id);
      throw erro;
    });
    const agora = new Date().toISOString();
    try {
      this.banco
        .insert(sessoes)
        .values({
          id,
          tarefaId,
          projetoId,
          provedor: this.provedor.id,
          sessaoExterna: externa.id,
          estado: 'ociosa',
          modo,
          contaId,
          modelo: fixos.modelo,
          esforco: fixos.esforco,
          criadaEm: agora,
          atualizadaEm: agora,
        })
        .run();
    } catch (erro) {
      // Dois cliques ao mesmo tempo: o índice único da tarefa barra o segundo.
      this.paraCwd.delete(id);
      this.ghSessoes.revogar(id);
      await this.provedor.encerrar(externa.id);
      if (this.linhaDaTarefa(projetoId, tarefaId)) {
        throw new ConflictException({ mensagem: `${tarefa.codigo} já tem uma conversa com o agente. Continue por ela.` });
      }
      throw erro;
    }
    this.registradas.add(externa.id);
    const git = this.git.obter(tarefaId);
    const doWorkspace = this.git.dosRepositorios(tarefa).filter((g) => g.worktree);
    if (git?.worktree) {
      this.gravarMensagem(id, { papel: 'sistema', nivel: 'info', texto: `Trabalhando na branch ${git.branch}, num worktree separado (${git.worktree}).` });
    } else if (doWorkspace.length) {
      this.gravarMensagem(id, {
        papel: 'sistema',
        nivel: 'info',
        texto: `Trabalhando na branch ${doWorkspace[0]!.branch}, num worktree por repositório (${doWorkspace.map((g) => g.repoId).join(', ')}) dentro de ${tarefa.pasta}.`,
      });
    }
    for (const aviso of preparo.avisos) this.gravarMensagem(id, { papel: 'sistema', nivel: 'info', texto: aviso });
    const texto = mensagemInicial(tarefa);
    this.gravarMensagem(id, { papel: 'usuario', texto });
    this.comecarVez(id, texto);
    return this.detalhe(this.linha(id));
  }

  /** Mensagem do usuário: retoma a conversa ou, com o agente trabalhando, entra na fila para a próxima vez. */
  async enviar(projetoId: string, tarefaId: string, texto: string): Promise<SessaoDetalhe> {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) throw new NotFoundException({ mensagem: 'A tarefa ainda não tem conversa com o agente. Inicie o agente primeiro.' });
    if (!this.contas.existe(linha.contaId)) {
      throw new ConflictException({ mensagem: 'A conta desta conversa foi removida: a conversa fica só para leitura.' });
    }
    if (this.compactando.has(linha.id)) throw new ConflictException({ mensagem: 'A conversa está sendo compactada. Espere terminar.' });
    this.gravarMensagem(linha.id, { papel: 'usuario', texto });
    const viva = this.vivas.get(linha.id);
    if (viva) viva.fila.push(texto);
    else {
      await this.daEquipe(linha)?.aoRetomar(linha);
      await this.retomarEComecar(linha, texto);
    }
    return this.detalhe(this.linha(linha.id));
  }

  /** "Mandar para o agente" na aba do PR: os comentários vão citados, e a tarefa volta a Trabalhando. */
  async corrigirPeloPr(projetoId: string, tarefaId: string, pedido: CorrigirPeloPr): Promise<SessaoDetalhe> {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) throw new NotFoundException({ mensagem: 'A tarefa ainda não tem conversa com o agente. Inicie o agente primeiro.' });
    if (!this.git.temWorktree(tarefaId)) {
      throw new ConflictException({ mensagem: 'O worktree da tarefa foi removido (PR mergeado ou fechado): crie uma tarefa nova para corrigir.' });
    }
    const texto = await this.prs.pedidoDeCorrecao(projetoId, tarefaId, pedido);
    // Processo de entrega (v0.14): com um passo de revisão (gatilho `revisao-no-pr`) esperando ou rodando, os
    // comentários escolhidos (já conferidos e confirmados acima) vão para ele.
    if (await this.execucao.revisaoPeloUsuario(tarefaId, texto)) return this.detalhe(this.linhaDaTarefa(projetoId, tarefaId) ?? linha);
    const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
    if (tarefa.status !== 'trabalhando') {
      await this.tarefas.mudarStatus(projetoId, tarefaId, 'trabalhando', 'usuario', 'Correção pedida pelos comentários do PR.').catch(() => undefined);
    }
    return this.enviar(projetoId, tarefaId, texto);
  }

  async responder(projetoId: string, tarefaId: string, perguntaId: string, resposta: RespostaPergunta): Promise<SessaoDetalhe> {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) throw new NotFoundException({ mensagem: 'A tarefa ainda não tem conversa com o agente.' });
    const p = this.banco
      .select()
      .from(perguntas)
      .where(and(eq(perguntas.id, perguntaId), eq(perguntas.sessaoId, linha.id)))
      .get();
    if (!p) throw new NotFoundException({ mensagem: 'Pergunta não encontrada.' });
    const pergunta = paraPergunta(p);
    if (pergunta.estado === 'respondida') throw new ConflictException({ mensagem: 'Esta pergunta já foi respondida.' });
    // O plano se aprova ou recusa como uma permissão.
    const tipoEsperado = ['plano', 'entrega', 'github'].includes(pergunta.conteudo.tipo) ? 'permissao' : pergunta.conteudo.tipo;
    if (tipoEsperado !== resposta.tipo) {
      throw new BadRequestException({ mensagem: 'A resposta não combina com o tipo da pergunta.' });
    }
    if (
      resposta.tipo === 'permissao' &&
      resposta.decisao === 'permitir-sempre' &&
      (pergunta.conteudo.tipo === 'plano' ||
        pergunta.conteudo.tipo === 'entrega' ||
        pergunta.conteudo.tipo === 'github' ||
        (pergunta.conteudo.tipo === 'permissao' && !pergunta.conteudo.podeLembrar))
    ) {
      throw new BadRequestException({ mensagem: 'Esta permissão não pode ser lembrada.' });
    }

    // Pergunta de um passo `confirmar` do processo (v0.14): a resposta vai ao processo, não ao agente.
    if (pergunta.conteudo.tipo === 'ajuda' && pergunta.conteudo.passo && resposta.tipo === 'ajuda') {
      const passo = pergunta.conteudo.passo;
      if (!this.execucao.respostaValida(tarefaId, passo, resposta.texto)) {
        throw new BadRequestException({ mensagem: `Responda com uma das opções: ${pergunta.conteudo.opcoes.map((o) => o.rotulo).join(', ')}.` });
      }
      this.marcarPergunta(pergunta, 'respondida', resposta);
      if (!this.vivas.has(linha.id) && this.linha(linha.id).estado === 'aguardando') this.mudarEstado(linha.id, 'ociosa');
      await this.execucao.respostaDoPasso(tarefaId, passo, resposta.texto);
      return this.detalhe(this.linhaDaTarefa(projetoId, tarefaId) ?? this.linha(linha.id));
    }

    // Pergunta da porta única (v0.14): o sim faz a escrita no GitHub agora; o não a descarta. Não vai ao agente.
    if (pergunta.conteudo.tipo === 'github' && resposta.tipo === 'permissao') {
      if (pergunta.estado !== 'pendente' || !this.porta.temPendente(pergunta.id)) {
        throw new ConflictException({ mensagem: 'Esta ação no GitHub não espera mais resposta (o app foi fechado depois da pergunta): nada foi enviado.' });
      }
      this.marcarPergunta(pergunta, 'respondida', resposta);
      await this.porta.responder(pergunta.id, resposta.decisao !== 'negar');
      return this.detalhe(this.linha(linha.id));
    }

    if (pergunta.conteudo.tipo === 'entrega' && resposta.tipo === 'permissao') {
      if (pergunta.estado !== 'pendente') {
        throw new ConflictException({ mensagem: 'Esta entrega foi substituída por uma mais nova; revise a última.' });
      }
      return this.revisar(linha, pergunta, resposta.decisao !== 'negar', resposta.motivo);
    }

    // A tarefa sai de "Aguardando você" antes de o agente receber a resposta: a próxima pergunta dele
    // já encontra o status de trabalho e volta a marcar "Aguardando você".
    this.marcarPergunta(pergunta, 'respondida', resposta);
    await this.sairDeAguardando(linha);

    const viva = this.vivas.get(linha.id);
    let entregue = false;
    if (pergunta.estado === 'pendente' && viva) {
      if (pergunta.conteudo.tipo === 'ajuda' && resposta.tipo === 'ajuda') {
        const entregar = viva.ajudas.get(perguntaId);
        if (entregar) {
          viva.ajudas.delete(perguntaId);
          entregar(resposta.texto);
          entregue = true;
        }
      } else {
        entregue = await this.provedor.responderPergunta(linha.sessaoExterna, perguntaId, resposta).then(
          () => true,
          () => false,
        );
      }
    }

    if (!entregue) {
      // A pergunta expirou (o app reiniciou ou o agente parou): a resposta retoma a conversa como mensagem.
      if (resposta.tipo === 'permissao' && resposta.decisao === 'permitir-sempre' && pergunta.conteudo.tipo === 'permissao') {
        // A regra foi calculada da entrada original quando a pergunta foi criada (nunca do resumo de tela).
        if (pergunta.conteudo.regra) this.guardarRegra(linha.id, pergunta.conteudo.regra);
      }
      // Plano aprovado depois de reiniciar: o agente volta já fora do modo plano.
      if (pergunta.conteudo.tipo === 'plano' && resposta.tipo === 'permissao' && resposta.decisao !== 'negar') {
        this.guardarModo(linha.id, 'aceitar-edicoes');
      }
      const texto = respostaComoMensagem(pergunta.conteudo, resposta);
      if (viva) viva.fila.push(texto);
      else {
        await this.daEquipe(linha)?.aoRetomar(linha);
        await this.retomarEComecar(this.linha(linha.id), texto);
      }
    }
    return this.detalhe(this.linha(linha.id));
  }

  /**
   * Revisão da entrega pelo usuário: aprovar põe Pronto (origem usuário); pedir ajustes põe Trabalhando
   * e devolve ao agente, com o texto, na mesma conversa.
   */
  private async revisar(linha: LinhaSessao, pergunta: Pergunta, aprovada: boolean, motivo: string): Promise<SessaoDetalhe> {
    // Com processo, só se aprova a entrega no passo `aprovar-entrega` (409 fora dele, sem marcar a pergunta).
    if (aprovada) {
      this.execucao.conferirAprovacao(linha.tarefaId);
      // O que a pergunta mostrou mudou: a prévia volta (pergunta nova) e o sim não vale (409).
      await this.execucao.conferirPrevia(linha.tarefaId);
    }
    this.marcarPergunta(pergunta, 'respondida', { tipo: 'permissao', decisao: aprovada ? 'permitir' : 'negar', motivo });
    if (aprovada) {
      // Processo de entrega (v0.14): conclui o passo `aprovar-entrega`; o passo `publicar` faz o commit, o push
      // e o PR (v0.9) e põe Pronto, na mesma requisição.
      await this.execucao.aprovado(linha.tarefaId);
      return this.detalhe(this.linha(linha.id));
    }
    // Os passos da equipe em diante voltam a pendente, e a tarefa volta ao trabalho pelo caminho de antes.
    await this.execucao.voltarParaEquipe(linha.tarefaId, motivo);
    return this.detalhe(this.linhaDaTarefa(linha.projetoId, linha.tarefaId) ?? this.linha(linha.id));
  }

  /** Pedir ajustes: com equipe, o orquestrador começa uma rodada nova; sem, a mesma conversa recebe os ajustes. */
  private async devolverAjustes(projetoId: string, tarefaId: string, motivo: string): Promise<void> {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) throw new NotFoundException({ mensagem: 'A tarefa ainda não tem conversa com o agente.' });
    if (await this.daEquipe(linha)?.aoPedirAjustes(linha, motivo || 'Ajustes pedidos na revisão.')) return;
    await this.tarefas.mudarStatus(linha.projetoId, linha.tarefaId, 'trabalhando', 'usuario', motivo || 'Ajustes pedidos na revisão.');
    const texto = mensagemDeAjustes(motivo);
    this.gravarMensagem(linha.id, { papel: 'usuario', texto });
    const viva = this.vivas.get(linha.id);
    if (viva) viva.fila.push(texto);
    else await this.retomarEComecar(this.linha(linha.id), texto);
  }

  private temEntregaPendente(projetoId: string, tarefaId: string): boolean {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) return false;
    return this.banco
      .select()
      .from(perguntas)
      .where(and(eq(perguntas.sessaoId, linha.id), eq(perguntas.estado, 'pendente')))
      .all()
      .some((p) => paraPergunta(p).conteudo.tipo === 'entrega');
  }

  /**
   * Passo `aprovar-entrega` depois de outro passo (v0.14): a entrega gravada (`entrega.json`) vira a pergunta
   * de hoje, na conversa da vez, e a tarefa vai para Para revisar.
   */
  async abrirEntrega(projetoId: string, tarefaId: string): Promise<void> {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) throw new NotFoundException({ mensagem: 'A tarefa ainda não tem conversa com o agente.' });
    // Do banco, nunca da pasta da tarefa (o agente escreve lá); os arquivos alterados são lidos agora, do git.
    const entrega = this.execucao.entregaGuardada(tarefaId);
    if (!entrega) {
      this.avisar(linha.id, 'O processo chegou à aprovação, mas não há entrega gravada nesta tarefa. Peça ao agente para entregar com `entregar_para_revisao`.', 'erro');
      return;
    }
    // A assinatura da prévia antes de ler a lista: o que mudar depois dela invalida o sim.
    await this.execucao.registrarPrevia(tarefaId);
    const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
    const pastaDados = dadosDe(this.banco, buscarProjeto(this.banco, projetoId)).relativa;
    const repos = this.git.dosRepositorios(tarefa).filter((g) => g.worktree);
    const alterados = repos.length
      ? await alteradosDosRepositorios(repos, pastaDados)
      : await arquivosAlterados(this.raiz(projetoId, tarefaId), pastaDados, this.git.obter(tarefaId)?.base);
    // Provas pedidas pelos passos (v0.14): a saída de testes vem da verificação e o que falta vai junto na pergunta.
    const conferidas = await completarProvas(this.raiz(projetoId, tarefaId), tarefa.pasta, entrega.provas, this.execucao.provasPedidas(tarefaId));
    this.expirarEntregas(linha.id);
    await this.tarefas.mudarStatus(projetoId, tarefaId, 'para-revisar', 'sistema');
    await this.criarPergunta(linha, randomUUID(), { tipo: 'entrega', ...entrega, provas: conferidas.provas, faltando: conferidas.faltando, ...alterados }, false);
  }

  /** Passo `confirmar` (v0.14): pergunta com as opções na conversa da vez; a tarefa vai para Aguardando. */
  private async perguntarConfirmacao(projetoId: string, tarefaId: string, passo: string, texto: string, opcoes: string[]): Promise<void> {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) throw new NotFoundException({ mensagem: 'A tarefa ainda não tem conversa com o agente.' });
    await this.criarPergunta(linha, randomUUID(), { tipo: 'ajuda', texto, opcoes: opcoes.map((rotulo) => ({ rotulo, descricao: '' })), multipla: false, passo });
  }

  /** Passo `confirmar` concluído ou pulado pela tela: a pergunta dele não espera mais. */
  private fecharConfirmacao(projetoId: string, tarefaId: string, passo: string, texto: string): void {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) return;
    const abertas = this.banco.select().from(perguntas).where(eq(perguntas.sessaoId, linha.id)).all().map(paraPergunta);
    for (const p of abertas) {
      if (p.estado !== 'respondida' && p.conteudo.tipo === 'ajuda' && p.conteudo.passo === passo) this.marcarPergunta(p, 'respondida', { tipo: 'ajuda', texto });
    }
    if (!this.vivas.has(linha.id) && this.linha(linha.id).estado === 'aguardando') this.mudarEstado(linha.id, 'ociosa');
  }

  /** Diff de um arquivo listado na entrega (só os da lista). */
  async diffDaEntrega(projetoId: string, tarefaId: string, perguntaId: string, arquivo: string): Promise<DiffArquivo> {
    const { entrega, raiz } = this.entrega(projetoId, tarefaId, perguntaId);
    const alvo = entrega.arquivos.find((a) => a.caminho === arquivo);
    if (!alvo) throw new NotFoundException({ mensagem: 'Arquivo fora da entrega.' });
    // Tarefa de workspace (v0.12): o caminho vem com o repositório na frente (`api/src/x.ts`).
    const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
    const repo = this.git.dosRepositorios(tarefa).find((g) => g.worktree && alvo.caminho.startsWith(`${g.repoId}/`));
    if (repo) {
      const d = await diffDoArquivo(repo.worktree!, { ...alvo, caminho: alvo.caminho.slice(repo.repoId.length + 1) }, repo.base);
      return { ...d, caminho: alvo.caminho };
    }
    return diffDoArquivo(raiz, alvo, this.git.obter(tarefaId)?.base);
  }

  /** Print listado na entrega, em base64. */
  async provaDaEntrega(projetoId: string, tarefaId: string, perguntaId: string, arquivo: string): Promise<ImagemProva> {
    const { entrega, raiz, pasta } = this.entrega(projetoId, tarefaId, perguntaId);
    const prova = entrega.provas.find((p) => p.arquivo === arquivo);
    if (!prova) throw new NotFoundException({ mensagem: 'Prova fora da entrega.' });
    return lerProva(raiz, pasta, arquivo, prova.tipo);
  }

  private entrega(projetoId: string, tarefaId: string, perguntaId: string) {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) throw new NotFoundException({ mensagem: 'A tarefa ainda não tem conversa com o agente.' });
    const p = this.banco
      .select()
      .from(perguntas)
      .where(and(eq(perguntas.id, perguntaId), eq(perguntas.sessaoId, linha.id)))
      .get();
    const conteudo = p ? paraPergunta(p).conteudo : null;
    if (!conteudo || conteudo.tipo !== 'entrega') throw new NotFoundException({ mensagem: 'Entrega não encontrada.' });
    const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
    return { entrega: conteudo, raiz: this.raiz(projetoId, tarefaId), pasta: tarefa.pasta };
  }

  /** Troca o modo de permissão; com o agente trabalhando, vale a partir da próxima ação dele. */
  async mudarModo(projetoId: string, tarefaId: string, modo: ModoPermissao): Promise<SessaoDetalhe> {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) throw new NotFoundException({ mensagem: 'A tarefa ainda não tem conversa com o agente.' });
    if (linha.modo === modo) return this.detalhe(linha);
    // Passo de antes do git (v0.14): roda na pasta do projeto com o terminal, então cada comando pergunta.
    if (linha.passo && modo !== 'perguntar' && this.execucao.antesDoGit(linha.tarefaId, linha.passo, false)) {
      throw new ConflictException({ mensagem: 'Este passo roda na pasta do projeto, antes do git da tarefa: cada comando pede permissão.' });
    }
    if (this.registradas.has(linha.sessaoExterna)) {
      await this.provedor.mudarModo(linha.sessaoExterna, modo).catch((erro: unknown) => {
        throw new ConflictException({ mensagem: (erro as Error).message });
      });
    }
    this.guardarModo(linha.id, modo);
    return this.detalhe(this.linha(linha.id));
  }

  /** Para um comando (ou subagente) que o agente deixou em segundo plano. */
  async pararFundo(projetoId: string, tarefaId: string, fundoId: string): Promise<SessaoDetalhe> {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) throw new NotFoundException({ mensagem: 'A tarefa ainda não tem conversa com o agente.' });
    const viva = this.vivas.get(linha.id);
    if (!viva?.atividade.fundo.some((t) => t.id === fundoId)) {
      throw new NotFoundException({ mensagem: 'Esse processo em segundo plano já terminou.' });
    }
    try {
      await this.provedor.pararFundo(linha.sessaoExterna, fundoId);
    } catch (erro) {
      throw new ConflictException({ mensagem: (erro as Error).message });
    }
    return this.detalhe(this.linha(linha.id));
  }

  async interromper(projetoId: string, tarefaId: string): Promise<SessaoDetalhe> {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) throw new NotFoundException({ mensagem: 'A tarefa ainda não tem conversa com o agente.' });
    // O gh só de leitura da sessão deixa de valer; a próxima vez renova o token.
    this.ghSessoes.revogar(linha.id);
    const viva = this.vivas.get(linha.id);
    if (viva) {
      viva.fila.length = 0;
      this.cancelarAjudas(viva, 'O usuário interrompeu o agente antes de responder.');
      await this.provedor.interromper(linha.sessaoExterna);
      await viva.rodando;
    }
    return this.detalhe(this.linha(linha.id));
  }

  /**
   * "Pausar": interrompe o agente se estiver trabalhando, compacta a conversa (`/compact`) e grava o
   * resumo em `resumo-sessao.md` na pasta da tarefa, para retomar sem reler tudo.
   */
  async pausar(projetoId: string, tarefaId: string): Promise<SessaoDetalhe> {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) throw new NotFoundException({ mensagem: 'A tarefa ainda não tem conversa com o agente.' });
    if (this.compactando.has(linha.id)) throw new ConflictException({ mensagem: 'A conversa já está sendo compactada.' });
    this.compactando.add(linha.id);
    try {
      await this.interromper(projetoId, tarefaId);
      await this.registrar(this.linha(linha.id));
      this.renovarGh(linha.id);
      const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
      const r = await this.provedor.compactar(linha.sessaoExterna).catch((erro: unknown) => {
        throw new ConflictException({ mensagem: (erro as Error).message });
      });
      const caminho = `${tarefa.pasta}/${ARQUIVO_RESUMO_SESSAO}`;
      const data = new Date().toISOString().slice(0, 10);
      await gravar(this.raiz(projetoId, tarefaId), caminho, `# Resumo da conversa — ${tarefa.codigo}

_Compactado ao pausar em ${data}._

${r.resumo}
`);

      const atual = this.linha(linha.id);
      const c = somarUso(r.uso);
      this.banco
        .update(sessoes)
        .set({
          custoUsd: atual.custoUsd + c.usd,
          tokensEntrada: atual.tokensEntrada + c.tokensEntrada,
          tokensSaida: atual.tokensSaida + c.tokensSaida,
          usoSdk: JSON.stringify(r.acumulado),
          contextoTokens: 0,
          atualizadaEm: new Date().toISOString(),
        })
        .where(eq(sessoes.id, linha.id))
        .run();
      const ids = this.uso.registrarVez(
        {
          contaId: atual.contaId,
          projetoId,
          tarefaId,
          sessaoId: linha.id,
          tipoTarefa: tarefa.tipo,
          complexidade: tarefa.complexidade,
          esforco: atual.esforco,
        },
        r.uso,
        new Map(),
        'conversa',
      );
      this.uso.marcarResultado(ids, 'sucesso');
      this.gravarMensagem(linha.id, { papel: 'sistema', nivel: 'info', texto: `Conversa pausada e compactada. Resumo em ${caminho}.` });
      this.mudarEstado(linha.id, 'ociosa');
      return this.detalhe(this.linha(linha.id));
    } finally {
      this.compactando.delete(linha.id);
      // A compactação é como uma vez: o gh só de leitura deixa de valer quando ela termina.
      this.ghSessoes.revogar(linha.id);
    }
  }

  // ── Execução ────────────────────────────────────────────────────────────────

  /** Depois de reiniciar, o provedor não conhece a sessão: retoma com as opções de antes. */
  private async registrar(linha: LinhaSessao): Promise<void> {
    if (this.encerrando) throw new ConflictException({ mensagem: 'O app está fechando.' });
    if (!this.contas.existe(linha.contaId)) {
      throw new ConflictException({ mensagem: 'A conta desta conversa foi removida: a conversa fica só para leitura.' });
    }
    if (!this.registradas.has(linha.sessaoExterna)) {
      const projeto = buscarProjeto(this.banco, linha.projetoId);
      const { tarefa } = this.tarefas.obter(linha.projetoId, linha.tarefaId);
      // Conversa de tarefa com branch: retoma no worktree (recriado se foi removido depois do merge).
      // Conversas de antes da v0.9 continuam na pasta do projeto (o Claude Code guarda a sessão por pasta).
      // A cópia de uma etapa para um repositório (v0.12) retoma no worktree dele, onde ela começou.
      // O passo `agente` de antes do `preparar-git` (v0.14) retoma na pasta do projeto, onde começou.
      const antesDoGit = !!linha.passo && this.execucao.antesDoGit(linha.tarefaId, linha.passo, false);
      const raiz = !antesDoGit && linhasGit(this.banco, linha.tarefaId).length ? raizDaEtapa(await this.git.preparar(tarefa), linha.etapa) : projeto.caminho;
      const regras = JSON.parse(linha.regrasPermissao) as RegraPermissao[];
      await this.provedor.retomarSessao(
        linha.sessaoExterna,
        await this.opcoes(
          linha.id,
          raiz,
          tarefa,
          regras,
          ModoPermissao.parse(linha.modo),
          linha.contaId,
          { modelo: linha.modelo, esforco: linha.esforco },
          JSON.parse(linha.usoSdk) as UsoAcumulado,
          linha,
        ),
      );
      this.registradas.add(linha.sessaoExterna);
    }
  }

  private async retomarEComecar(linha: LinhaSessao, texto: string): Promise<void> {
    await this.registrar(linha);
    this.comecarVez(linha.id, texto);
  }

  /** Roda uma vez do agente em segundo plano; ao terminar, envia as mensagens que chegaram no meio. */
  private comecarVez(sessaoId: string, texto: string): void {
    this.renovarGh(sessaoId);
    const viva: Viva = {
      fila: [],
      ajudas: new Map(),
      rodando: Promise.resolve(),
      pesos: new Map(),
      registros: [],
      atividade: { ...atividadeParada(sessaoId), vezDesde: new Date().toISOString() },
      ferramentas: new Map(),
    };
    this.vivas.set(sessaoId, viva);
    this.mudarEstado(sessaoId, 'rodando');
    this.emitirAtividade(sessaoId, viva.atividade);
    let resultado: 'sucesso' | 'erro' | 'interrompida' = 'sucesso';
    viva.rodando = (async () => {
      let proxima: string | undefined = texto;
      while (proxima !== undefined) {
        resultado = await this.rodarVez(sessaoId, proxima, viva);
        // Mensagens que chegaram durante a vez seguem para o agente (a interrupção esvazia a fila antes).
        proxima = this.encerrando ? undefined : viva.fila.shift();
      }
    })()
      .catch((erro: unknown) => this.logger.error(`Sessão ${sessaoId} falhou: ${(erro as Error).message}`))
      .finally(() => {
        if (this.vivas.get(sessaoId) === viva) {
          this.vivas.delete(sessaoId);
          // O gh só de leitura vale só durante a vez (sucesso, erro ou interrupção): um processo que o agente deixou
          // rodando perde o acesso. A próxima vez renova o token (`renovarGh`).
          this.ghSessoes.revogar(sessaoId);
          this.emitirAtividade(sessaoId, atividadeParada(sessaoId));
        }
        // Equipes: com a vez encerrada, o orquestrador passa o bastão (ou devolve a tarefa).
        const linha = this.banco.select().from(sessoes).where(eq(sessoes.id, sessaoId)).get();
        const ganchos = linha && !this.encerrando ? this.daEquipe(linha) : null;
        // Processo de entrega (v0.14): se o agente entregou nesta vez e a equipe não está rodando (agente único,
        // ou conversa com a equipe já concluída), o passo `equipe` termina aqui.
        const peloProcesso = () => {
          if (!linha || this.encerrando || this.vivas.has(sessaoId)) return;
          // Conversa de um passo `agente` (v0.14): o processo decide pelo desfecho (concluiu, entregou ou nada).
          if (linha.passo) {
            this.execucao
              .aoFimDaVezDoPasso(linha.tarefaId, linha.passo, (linha.resultado as DesfechoPasso) ?? null, resultado)
              .catch((erro: unknown) => this.logger.error(`Processo: ${(erro as Error).message}`));
            return;
          }
          if (resultado !== 'sucesso') return;
          const orq = this.banco.select({ estado: orquestracoes.estado }).from(orquestracoes).where(eq(orquestracoes.tarefaId, linha.tarefaId)).get();
          if (linha.etapa && orq?.estado === 'rodando') return;
          this.execucao.aoFimDaVez(linha.projetoId, linha.tarefaId).catch((erro: unknown) => this.logger.error(`Processo: ${(erro as Error).message}`));
        };
        if (ganchos) {
          ganchos
            .aoFimDaVez(sessaoId, resultado)
            .catch((erro: unknown) => this.logger.error(`Orquestrador: ${(erro as Error).message}`))
            .finally(peloProcesso);
        } else peloProcesso();
      });
  }

  private async rodarVez(sessaoId: string, texto: string, viva: Viva): Promise<'sucesso' | 'erro' | 'interrompida'> {
    const linha = this.linha(sessaoId);
    this.mudarEstado(sessaoId, 'rodando');
    viva.pesos = new Map();
    viva.registros = [];
    viva.ferramentas = new Map();
    this.mudarAtividade(viva, { vezDesde: new Date().toISOString(), ferramenta: null, fundo: [] });
    let fim: Extract<EventoAgente, { tipo: 'fim' }> | null = null;
    try {
      for await (const evento of this.provedor.enviar(linha.sessaoExterna, this.traduzir(sessaoId, texto))) {
        if (evento.tipo === 'fim') fim = evento;
        else await this.tratar(linha, evento);
      }
    } catch (erro) {
      fim = { tipo: 'fim', resultado: 'erro', mensagem: (erro as Error).message };
    }
    fim ??= { tipo: 'fim', resultado: 'erro', mensagem: 'O agente parou sem avisar.' };
    this.uso.marcarResultado(viva.registros, fim.resultado);
    this.mudarAtividade(viva, { ferramenta: null, fundo: [] });
    this.cancelarAjudas(viva, 'O agente parou antes da resposta.');
    this.expirarPendentes(sessaoId);

    if (fim.resultado === 'sucesso') {
      this.mudarEstado(sessaoId, viva.fila.length > 0 && !this.encerrando ? 'rodando' : 'ociosa');
    } else if (fim.resultado === 'interrompida') {
      this.mudarEstado(sessaoId, 'interrompida');
      this.gravarMensagem(sessaoId, {
        papel: 'sistema',
        nivel: 'info',
        texto: this.encerrando ? 'O app foi fechado com o agente trabalhando. Envie uma mensagem para continuar.' : 'Agente interrompido. Envie uma mensagem para continuar.',
      });
    } else {
      this.mudarEstado(sessaoId, 'erro');
      this.gravarMensagem(sessaoId, { papel: 'sistema', nivel: 'erro', texto: fim.mensagem ?? 'O agente falhou.' });
      if (!this.encerrando) {
        await this.tarefas.mudarStatus(linha.projetoId, linha.tarefaId, 'falhou', 'sistema', fim.mensagem).catch(() => undefined);
      }
    }
    return fim.resultado;
  }

  private async tratar(linha: LinhaSessao, evento: Exclude<EventoAgente, { tipo: 'fim' }>): Promise<void> {
    switch (evento.tipo) {
      case 'delta':
        this.eventos.emitir({
          tipo: 'sessao.delta',
          projetoId: linha.projetoId,
          tarefaId: linha.tarefaId,
          sessaoId: linha.id,
          texto: evento.texto,
        });
        return;
      case 'texto':
        this.gravarMensagem(linha.id, { papel: 'agente', texto: evento.texto });
        return;
      case 'ferramenta': {
        const mensagem = this.gravarMensagem(linha.id, {
          papel: 'ferramenta',
          nome: evento.nome,
          resumo: evento.resumo,
          ...(evento.id ? { ferramentaId: evento.id } : {}),
        });
        const viva = this.vivas.get(linha.id);
        if (viva && evento.id) {
          viva.ferramentas.set(evento.id, mensagem);
          this.mudarAtividade(viva, { ferramenta: { id: evento.id, nome: evento.nome, resumo: evento.resumo, desde: mensagem.em } });
        }
        return;
      }
      case 'ferramenta-fim': {
        const viva = this.vivas.get(linha.id);
        const mensagem = viva?.ferramentas.get(evento.id);
        if (!viva || !mensagem || mensagem.conteudo.papel !== 'ferramenta') return;
        viva.ferramentas.delete(evento.id);
        this.regravarMensagem(mensagem, {
          ...mensagem.conteudo,
          fim: new Date().toISOString(),
          erro: evento.erro,
          ...(evento.saida ? { saida: evento.saida } : {}),
        });
        if (viva.atividade.ferramenta?.id === evento.id) {
          // Volta para a anterior ainda rodando (ferramentas em paralelo), se houver.
          const anterior = [...viva.ferramentas.values()].at(-1);
          const c = anterior?.conteudo;
          this.mudarAtividade(viva, {
            ferramenta:
              anterior && c?.papel === 'ferramenta' && c.ferramentaId
                ? { id: c.ferramentaId, nome: c.nome, resumo: c.resumo, desde: anterior.em }
                : null,
          });
        }
        return;
      }
      case 'fundo': {
        const viva = this.vivas.get(linha.id);
        if (!viva) return;
        const agora = new Date().toISOString();
        const antes = new Map(viva.atividade.fundo.map((t) => [t.id, t.desde]));
        this.mudarAtividade(viva, { fundo: evento.tarefas.map((t) => ({ ...t, desde: antes.get(t.id) ?? agora })) });
        return;
      }
      case 'pergunta':
        await this.criarPergunta(linha, evento.id, evento.conteudo);
        return;
      case 'pergunta-cancelada': {
        const p = this.banco.select().from(perguntas).where(eq(perguntas.id, evento.id)).get();
        if (p && p.estado === 'pendente') {
          this.marcarPergunta(paraPergunta(p), 'expirada', null);
          await this.sairDeAguardando(this.linha(linha.id));
        }
        return;
      }
      case 'regra-permissao':
        this.guardarRegra(linha.id, evento.regra);
        return;
      case 'modo':
        if (this.linha(linha.id).modo !== evento.modo) {
          this.guardarModo(linha.id, evento.modo);
          this.gravarMensagem(linha.id, { papel: 'sistema', texto: `Modo: ${ROTULO_MODO[evento.modo]}.`, nivel: 'info' });
        }
        return;
      case 'uso': {
        const atual = this.linha(linha.id);
        const c = somarUso(evento.uso);
        this.banco
          .update(sessoes)
          .set({
            custoUsd: atual.custoUsd + c.usd,
            tokensEntrada: atual.tokensEntrada + c.tokensEntrada,
            tokensSaida: atual.tokensSaida + c.tokensSaida,
            usoSdk: JSON.stringify(evento.acumulado),
            atualizadaEm: new Date().toISOString(),
          })
          .where(eq(sessoes.id, linha.id))
          .run();
        if (evento.uso.length) {
          const viva = this.vivas.get(linha.id);
          const { tarefa } = this.tarefas.obter(linha.projetoId, linha.tarefaId);
          const ids = this.uso.registrarVez(
            {
              contaId: atual.contaId,
              projetoId: linha.projetoId,
              tarefaId: linha.tarefaId,
              sessaoId: linha.id,
              tipoTarefa: tarefa.tipo,
              complexidade: tarefa.complexidade,
              esforco: atual.esforco,
              agente: atual.agente,
            },
            evento.uso,
            viva?.pesos ?? new Map(),
            this.etapaDoUso(atual, tarefa.status),
          );
          viva?.registros.push(...ids);
          if (viva) viva.pesos = new Map();
          await this.daEquipe(atual)?.aoUso(atual);
        }
        this.emitirSessao(linha.id);
        return;
      }
      case 'resposta': {
        const viva = this.vivas.get(linha.id);
        if (!viva) return;
        const { tarefa } = this.tarefas.obter(linha.projetoId, linha.tarefaId);
        const etapa = this.etapaDoUso(linha, tarefa.status);
        viva.pesos.set(etapa, (viva.pesos.get(etapa) ?? 0) + evento.peso);
        return;
      }
      case 'limites':
        this.uso.registrarLimites(this.linha(linha.id).contaId, evento.janelas, 'sessao');
        return;
      case 'contexto': {
        const atual = this.linha(linha.id);
        const janela = evento.janela > 0 ? evento.janela : atual.contextoJanela;
        if (atual.contextoTokens === evento.tokens && atual.contextoJanela === janela) return;
        this.banco.update(sessoes).set({ contextoTokens: evento.tokens, contextoJanela: janela }).where(eq(sessoes.id, linha.id)).run();
        this.emitirSessao(linha.id);
        return;
      }
      case 'mcps':
        this.economia.registrarVistos(linha.projetoId, evento.servidores);
        return;
    }
  }

  /** Etapa do registro de uso: a da sessão de equipe ou, no agente único, a do status da tarefa. */
  private etapaDoUso(linha: LinhaSessao, status: string): EtapaUso {
    if (linha.etapa === 'seguranca') return 'revisao';
    return (linha.etapa as EtapaUso | null) ?? etapaDoStatus(status);
  }

  /** Pergunta nova: fica pendente, a sessão e a tarefa passam a "Aguardando você" e o app notifica. */
  private async criarPergunta(linha: LinhaSessao, id: string, conteudo: ConteudoPergunta, aguardar = true): Promise<void> {
    const agora = new Date().toISOString();
    this.banco
      .insert(perguntas)
      .values({ id, sessaoId: linha.id, tarefaId: linha.tarefaId, conteudo: JSON.stringify(conteudo), estado: 'pendente', criadaEm: agora })
      .run();
    this.gravarMensagem(linha.id, { papel: 'pergunta', perguntaId: id });
    if (aguardar) this.mudarEstado(linha.id, 'aguardando');
    const { tarefa } = this.tarefas.obter(linha.projetoId, linha.tarefaId);
    const p = paraPergunta(this.banco.select().from(perguntas).where(eq(perguntas.id, id)).get()!);
    this.eventos.emitir({ tipo: 'sessao.pergunta', projetoId: linha.projetoId, codigo: tarefa.codigo, titulo: tarefa.titulo, pergunta: p });
    if (aguardar && tarefa.status !== 'aguardando') {
      await this.tarefas.mudarStatus(linha.projetoId, linha.tarefaId, 'aguardando', 'agente').catch(() => undefined);
    }
  }

  /** Sem perguntas pendentes, a sessão volta a rodar e a tarefa volta ao status de antes de "Aguardando você". */
  private async sairDeAguardando(linha: LinhaSessao): Promise<void> {
    if (this.contarPendentes(linha.id, true) > 0) return;
    const atual = this.linha(linha.id);
    if (atual.estado === 'aguardando') this.mudarEstado(linha.id, 'rodando');
    const { tarefa, historico } = this.tarefas.obter(linha.projetoId, linha.tarefaId);
    if (tarefa.status !== 'aguardando') return;
    const anterior = [...historico].reverse().find((h) => h.para === 'aguardando')?.de;
    if (anterior && anterior !== 'aguardando') {
      await this.tarefas.mudarStatus(linha.projetoId, linha.tarefaId, anterior, 'sistema').catch(() => undefined);
    }
  }

  private expirarPendentes(sessaoId: string, incluirEntrega = false): void {
    const abertas = this.banco
      .select()
      .from(perguntas)
      .where(and(eq(perguntas.sessaoId, sessaoId), eq(perguntas.estado, 'pendente'), incluirEntrega ? undefined : EXPIRA_COM_O_AGENTE))
      .all()
      .filter((p) => {
        const c = paraPergunta(p).conteudo;
        return incluirEntrega || (c.tipo !== 'entrega' && c.tipo !== 'github' && !(c.tipo === 'ajuda' && c.passo));
      });
    for (const p of abertas) this.marcarPergunta(paraPergunta(p), 'expirada', null);
  }

  private expirarEntregas(sessaoId: string): void {
    const abertas = this.banco
      .select()
      .from(perguntas)
      .where(and(eq(perguntas.sessaoId, sessaoId), eq(perguntas.estado, 'pendente')))
      .all()
      .map(paraPergunta)
      .filter((p) => p.conteudo.tipo === 'entrega');
    for (const p of abertas) this.marcarPergunta(p, 'expirada', null);
  }

  private cancelarAjudas(viva: Viva, texto: string): void {
    for (const entregar of viva.ajudas.values()) entregar(texto);
    viva.ajudas.clear();
  }

  // ── Ferramentas MCP ─────────────────────────────────────────────────────────

  private async opcoes(
    sessaoId: string,
    raiz: string,
    tarefa: Tarefa,
    regras: RegraPermissao[],
    modo: ModoPermissao,
    contaId: string,
    fixos: Fixos,
    usoAcumulado: UsoAcumulado,
    linha?: Pick<LinhaSessao, 'id' | 'etapa' | 'agente'> & Partial<LinhaSessao>,
  ): Promise<OpcoesSessao> {
    const semArquivos = await this.instrucoes.paraSessao(tarefa.projetoId);
    const projeto = buscarProjeto(this.banco, tarefa.projetoId);
    const esforco = Esforco.safeParse(fixos.esforco);
    // Tarefa de workspace (v0.12): o agente trabalha no worktree de um repositório; os outros e a pasta da
    // tarefa (na raiz do workspace, fora dos repositórios) entram como diretórios adicionais, e os caminhos
    // do prompt são relativos ao `cwd` (`..`).
    const worktrees = projeto.tipo === 'workspace' ? this.git.dosRepositorios(tarefa).flatMap((g) => (g.worktree ? [g.worktree] : [])) : [];
    const doWorkspace = worktrees.includes(raiz);
    const pastaDaTarefa = join(projeto.caminho, tarefa.pasta);
    const pastaTarefa = doWorkspace ? relative(raiz, pastaDaTarefa).split(sep).join('/') : tarefa.pasta;
    const vista = doWorkspace ? { ...tarefa, pasta: pastaTarefa } : tarefa;
    const pastaDados = dadosDe(this.banco, projeto).relativa;
    // Skills, agentes e hooks do workspace chegam pelo plugin da sessão (`instrucoes.paraSessao`): o `.claude/`
    // da raiz fica fora do `cwd` e o Claude Code não o carregaria.
    const adicionais = doWorkspace
      ? [...worktrees.filter((w) => w !== raiz), pastaDaTarefa, join(projeto.caminho, pastaDados)]
      : raiz !== projeto.caminho
        ? [projeto.caminho]
        : [];
    // Repositório de workspace aberto sozinho com os vizinhos ligados: os outros repositórios entram só para leitura
    // (regras `Read` e negação de escrita e comandos no provedor), nunca como diretórios de trabalho.
    const vizinhos = vizinhosParaLeitura(this.banco, projeto).filter((v) => !adicionais.includes(v));
    if (doWorkspace) this.paraCwd.set(sessaoId, tradutorParaCwd(projeto.caminho, raiz, [tarefa.pasta, pastaDados, '.claude/skills']));
    else this.paraCwd.delete(sessaoId);
    const equipe = linha?.etapa && this.ganchos ? await this.ganchos.configDaSessao(linha as LinhaSessao, vista) : linha?.passo ? await this.configDoPasso(linha.passo, linha.agente ?? null, tarefa, vista, raiz) : null;
    return {
      ...(linha?.etapa ? { etapa: linha.etapa, ...(linha.agente ? { agente: linha.agente } : {}) } : {}),
      ...(linha?.passo ? { passo: linha.passo, ...(linha.agente ? { agente: linha.agente } : {}) } : {}),
      ...(equipe?.ferramentasPermitidas ? { ferramentasPermitidas: equipe.ferramentasPermitidas } : {}),
      ...(equipe?.maxTurnos ? { maxTurnos: equipe.maxTurnos } : {}),
      ...(fixos.modelo ? { modelo: fixos.modelo } : {}),
      ...(esforco.success ? { esforco: EFFORT[esforco.data] as OpcoesSessao['esforco'] } : {}),
      usoAcumulado,
      mcpsDesligados: this.economia.desligados(tarefa.projetoId, equipe?.mcps ?? tarefa.mcps),
      ambiente: await this.contas.ambiente(contaId),
      ...(semArquivos ? { agentes: semArquivos.agentes, plugins: [semArquivos.plugin], configuracoes: semArquivos.settings } : {}),
      ...(vizinhos.length ? { vizinhosSomenteLeitura: vizinhos } : {}),
      // Push e `gh` que escreve são sempre do Bayeux; com processo próprio, também commit, worktree e branch (v0.14).
      negarGithub: { comProcesso: this.execucao.comProcesso(tarefa.id) },
      // `gh` só de leitura (v0.15): sem credencial na sessão; o gh do PATH repassa ao daemon, com o token desta sessão.
      ghLeitura: this.ghDaSessao(sessaoId, this.ghSessoes.registrar(sessaoId, await this.permitidosGh(tarefa, projeto, raiz, worktrees, pastaDaTarefa))),
      cwd: raiz,
      ...(adicionais.length ? { diretoriosAdicionais: adicionais } : {}),
      pastaTarefa,
      promptSistema: this.traduzir(sessaoId, equipe?.promptSistema ?? promptDoFluxo(vista, this.git.doPrompt(tarefa), this.git.padroes(tarefa.projetoId), this.quadros.nomesDasColunas(tarefa.projetoId, tarefa.id))),
      // Entregáveis e memória ficam na pasta da tarefa (raiz do workspace); o diff da entrega, no worktree.
      ferramentas: definirFerramentas(this.contexto(sessaoId, doWorkspace ? projeto.caminho : raiz, tarefa, raiz)),
      regrasPermissao: [...regras],
      // Passo de antes do git (v0.14), também ao retomar ou depois de trocar o modo: sempre pergunta.
      modo: (equipe as { semprePerguntar?: boolean } | null)?.semprePerguntar ? 'perguntar' : modo,
    };
  }

  /**
   * `ghLeitura` das opções da sessão. O provedor guarda as opções e lê o `ghLeitura` a cada vez (o ambiente do
   * processo do agente é montado no `enviar`): a renovação troca o token neste mesmo objeto, sem retomar a sessão.
   */
  private ghDaSessao(sessaoId: string, token: string): NonNullable<OpcoesSessao['ghLeitura']> {
    const gh = this.ghLeitura.paraSessao(token);
    this.ghOpcoes.set(sessaoId, gh);
    return gh;
  }

  /** Começo de uma vez: sem token valendo (a vez anterior terminou), a sessão ganha um token novo. */
  private renovarGh(sessaoId: string): void {
    if (this.ghSessoes.ativo(sessaoId)) return;
    const gh = this.ghOpcoes.get(sessaoId);
    const token = this.ghSessoes.renovar(sessaoId);
    if (gh && token) gh.token = token;
  }

  /**
   * O que o `gh` só de leitura da sessão alcança (v0.15), segundo o banco: o repositório de cada worktree da tarefa
   * (antes do git, o de cada pasta do projeto), mais os repositórios das issues dela. As pastas são o `cwd`, os
   * worktrees, a pasta da tarefa e as pastas com repositório; o comando sem repositório usa o da pasta, nunca o remote
   * que o agente pode mudar.
   */
  private async permitidosGh(tarefa: Tarefa, projeto: Pick<ReturnType<typeof buscarProjeto>, 'id' | 'tipo' | 'caminho'>, raiz: string, worktrees: string[], pastaDaTarefa: string): Promise<PermitidosGh> {
    const repoPorPasta: Record<string, string> = {};
    const linhas = projeto.tipo === 'workspace' ? this.git.dosRepositorios(tarefa) : [this.git.obter(tarefa.id)].filter((l) => !!l);
    for (const l of linhas) if (l.worktree && l.repo) repoPorPasta[l.worktree] = l.repo;
    // Antes do git (nenhum worktree ainda), o repositório de cada pasta do projeto.
    if (!linhas.some((l) => l.worktree)) {
      for (const r of await reposDoProjeto(this.banco, this.workspaces, projeto.id)) {
        if (!r.repo || r.indisponivel || (projeto.tipo === 'workspace' && !tarefa.repositorios.includes(r.repoId))) continue;
        repoPorPasta[buscarProjeto(this.banco, r.projetoId).caminho] = r.repo;
      }
    }
    // Projeto de um repositório só: o `cwd`, a pasta do projeto e a da tarefa são todos desse repositório.
    const unico = projeto.tipo !== 'workspace' ? Object.values(repoPorPasta)[0] : undefined;
    if (unico) for (const p of [raiz, projeto.caminho, pastaDaTarefa]) repoPorPasta[p] ??= unico;
    return {
      repos: [...Object.values(repoPorPasta), ...this.git.issuesDaTarefa(tarefa).map((i) => i.repo)],
      pastas: [raiz, ...worktrees, pastaDaTarefa, ...Object.keys(repoPorPasta)],
      repoPorPasta,
    };
  }

  /**
   * Prompt e ferramentas da conversa de um passo `agente` (v0.14). Na pasta do projeto (antes do `preparar-git`), só as
   * ferramentas de leitura do agente; no worktree, as de escrita. As do Bayeux ficam sempre.
   */
  private async configDoPasso(passoId: string, agenteId: string | null, tarefa: Tarefa, vista: Tarefa, raiz: string): Promise<{ promptSistema: string; ferramentasPermitidas?: string[]; maxTurnos?: number; mcps?: string[]; semprePerguntar?: boolean }> {
    const passo = this.execucao.passoDaTarefa(tarefa.id, passoId);
    if (!passo) throw new NotFoundException({ mensagem: `O passo "${passoId}" não existe no processo desta tarefa.` });
    const projeto = buscarProjeto(this.banco, tarefa.projetoId);
    const agente = await resolverAgente(projeto.caminho, dadosDe(this.banco, projeto).relativa, agenteId ?? passo.agente ?? AGENTE_EXECUTOR_SKILL);
    const naPasta = raiz === projeto.caminho && this.execucao.antesDoGit(tarefa.id, passoId, false);
    // Antes do git: leitura, mais o terminal (para ler a issue com `gh`; escrever no GitHub segue negado e cada comando
    // pede permissão) e a ferramenta Skill (skills globais). Nada de Edit/Write. `FERRAMENTAS_DO_TIPO.leitura` não muda:
    // as etapas de leitura das equipes usam a mesma lista.
    const permitidas = naPasta
      ? [...((agente && ferramentasPermitidas('leitura', agente)) ?? ['Read', 'Grep', 'Glob']), 'Bash', 'Skill']
      : agente
        ? ferramentasPermitidas('escrita', agente)
        : undefined;
    const prompt = promptDoPasso(vista, passo, naPasta ? null : this.git.doPrompt(tarefa), this.git.padroes(tarefa.projetoId), this.quadros.nomesDasColunas(tarefa.projetoId, tarefa.id));
    return {
      semprePerguntar: naPasta,
      promptSistema: agente?.instrucoes ? `${prompt}\n\n## Instruções do agente\n${agente.instrucoes}\n` : prompt,
      ...(permitidas ? { ferramentasPermitidas: permitidas } : {}),
    };
  }

  private contexto(sessaoId: string, raiz: string, tarefa: Tarefa, raizCodigo = raiz): ContextoFerramentas & ContextoCamposIssue {
    const { projetoId, id: tarefaId, codigo } = tarefa;
    const pastaDados = dadosDe(this.banco, buscarProjeto(this.banco, projetoId)).relativa;
    const comoErroDaFerramenta = (erro: unknown): never => {
      if (erro instanceof HttpException) {
        const corpo = erro.getResponse() as { mensagem?: string };
        throw new ErroFerramenta(corpo.mensagem ?? erro.message);
      }
      throw erro;
    };
    return {
      atualizarStatus: async (status, motivo) => {
        const d = await this.tarefas.mudarStatus(projetoId, tarefaId, status, 'agente', motivo).catch(comoErroDaFerramenta);
        return `Status de ${codigo}: ${d.tarefa.status}.`;
      },
      atualizarCamposIssue: async (campos) => {
        const { responsavel, ...locais } = campos;
        const nomes = Object.keys(campos).filter((k) => campos[k as keyof typeof campos] !== undefined);
        const issues = this.git.issuesDaTarefa(this.tarefas.obter(projetoId, tarefaId).tarefa);
        const alvo = issues.length ? issues.map((i) => `${i.repo}#${i.numero}`).join(', ') : `tarefa ${codigo}`;
        const lista = nomes.map((n) => `${n}: ${JSON.stringify(campos[n as keyof typeof campos])}`).join(', ');
        const previa = `vai mudar ${lista} em ${alvo}`;
        const fazer = async () => {
          if (Object.keys(locais).length) this.tarefas.editarCampos(projetoId, tarefaId, locais, 'agente');
          if (responsavel) await this.git.atribuirIssues(this.tarefas.obter(projetoId, tarefaId).tarefa, responsavel);
        };
        const r = await this.porta.escreverNaVez(tarefaId, 'campos', alvo, previa, fazer, nomes).catch(comoErroDaFerramenta);
        if (r === 'feito') return `Campos atualizados (${lista}).`;
        if (r === 'pergunta') return `Pedi a aprovação do usuário para mudar ${lista}; o Bayeux aplica com o sim. Siga com o resto do trabalho.`;
        throw new ErroFerramenta('Este campo precisa da aprovação do usuário e a tarefa não tem conversa para perguntar.');
      },
      moverColuna: async (coluna) => {
        try {
          // Coluna inexistente erra já, com a lista; a mudança passa pela porta (v0.14): no processo próprio, só a
          // coluna que o passo da vez declara segue sem a aprovação do usuário.
          const nome = this.quadros.nomeDaColunaParaMover(projetoId, tarefaId, coluna);
          const issues = this.git.issuesDaTarefa(this.tarefas.obter(projetoId, tarefaId).tarefa);
          const alvo = issues.length ? issues.map((i) => `${i.repo}#${i.numero}`).join(', ') : `tarefa ${codigo}`;
          const r = await this.porta.moverColuna(tarefaId, nome, alvo, async () => {
            this.quadros.moverPorNome(projetoId, tarefaId, nome);
          });
          if (r === 'feito') return `Tarefa em ${nome}.`;
          if (r === 'pergunta') return `Pedi a aprovação do usuário para mover a tarefa para ${nome}; o Bayeux move com o sim. Siga com o resto do trabalho.`;
          throw new ErroFerramenta('Mudar a coluna precisa da aprovação do usuário e a tarefa não tem conversa para perguntar.');
        } catch (erro) {
          return comoErroDaFerramenta(erro);
        }
      },
      concluirEtapa: async (arquivo, extra) => {
        const linha = this.linha(sessaoId);
        // Passo `agente` do processo (v0.14): o entregável é `passo-<id>.md`, na pasta da tarefa.
        if (linha.passo) {
          const esperado = entregavelDoPasso(linha.passo);
          if (arquivo.replace(/^.*\//, '') !== esperado) throw new ErroFerramenta(`Você roda o passo ${linha.passo} do processo: conclua com ${esperado}.`);
          const caminho = `${tarefa.pasta}/${esperado}`;
          if (extra.conteudo?.trim()) await gravar(raiz, caminho, extra.conteudo.endsWith('\n') ? extra.conteudo : `${extra.conteudo}\n`).catch(comoErroDaFerramenta);
          if (!(await lerTexto(raiz, caminho))?.trim()) throw new ErroFerramenta(`Escreva o entregável em ${caminho} (ou mande \`conteudo\`) antes de concluir o passo.`);
          // Entregar vale mais que concluir: a entrega já substituiu a gravada.
          if (linha.resultado !== 'entregue') this.banco.update(sessoes).set({ resultado: 'concluido' }).where(eq(sessoes.id, sessaoId)).run();
          return this.traduzir(sessaoId, `Passo concluído: ${caminho}. Termine sua vez com um resumo curto: o Bayeux segue para o próximo passo do processo.`);
        }
        const papel = this.daEquipe(linha)?.papelDaEtapa(linha) ?? null;
        const etapaDaSessao = linha.etapa === null ? null : NomeEtapa.parse(linha.etapa);
        // Tarefa com vários repositórios (v0.12): o julgamento diz quais reprovou.
        const desconhecidos = (extra.repositorios ?? []).filter((r) => !tarefa.repositorios.includes(r));
        if (desconhecidos.length) {
          throw new ErroFerramenta(
            tarefa.repositorios.length > 1
              ? `Repositório fora da tarefa: ${desconhecidos.join(', ')}. Use ${tarefa.repositorios.join(', ')}.`
              : 'Esta tarefa tem um repositório só: não mande `repositorios`.',
          );
        }
        await this.tarefas
          .concluirEtapa(projetoId, tarefaId, arquivo, {
            ...extra,
            etapaDaSessao,
            julga: papel?.julga ?? false,
          })
          .catch(comoErroDaFerramenta);
        if (linha.etapa) {
          const julgou = papel?.julga || extra.resultado;
          this.banco
            .update(sessoes)
            .set({
              resultado: julgou ? (extra.resultado ?? null) : null,
              motivo: extra.motivo?.trim() || null,
              repositorios: extra.resultado === 'reprovado' && extra.repositorios?.length ? JSON.stringify([...new Set(extra.repositorios)]) : null,
            })
            .where(eq(sessoes.id, sessaoId))
            .run();
        }
        if (!papel) return `Etapa entregue: ${tarefa.pasta}/${arquivo}.`;
        if (extra.resultado === 'reprovado') return `Etapa entregue: ${tarefa.pasta}/${arquivo}, reprovada. Termine sua vez com um resumo curto: o Bayeux devolve a tarefa com o seu motivo.`;
        return papel.ultima
          ? `Etapa entregue: ${tarefa.pasta}/${arquivo}. Agora chame \`entregar_para_revisao\`.`
          : `Etapa entregue: ${tarefa.pasta}/${arquivo}. Termine sua vez com um resumo curto: o Bayeux acorda o agente da próxima etapa.`;
      },
      verQuadro: () => (this.ganchos ? this.ganchos.verQuadro(projetoId) : Promise.resolve('Quadro indisponível.')),
      enviarMensagem: async (agente, texto) => {
        if (!this.ganchos) throw new ErroFerramenta('Mensagens entre agentes indisponíveis.');
        return this.ganchos.enviarMensagem(this.linha(sessaoId), agente, texto).catch(comoErroDaFerramenta);
      },
      pedirAjuda: (texto, opcoes, multipla) => {
        const viva = this.vivas.get(sessaoId);
        if (!viva) return Promise.reject(new ErroFerramenta('A sessão não está rodando.'));
        const id = randomUUID();
        return new Promise<string>((entregar) => {
          viva.ajudas.set(id, entregar);
          this.criarPergunta(this.linha(sessaoId), id, { tipo: 'ajuda', texto, opcoes, multipla }).catch((erro: unknown) => {
            viva.ajudas.delete(id);
            entregar(`Não foi possível perguntar ao usuário: ${(erro as Error).message}`);
          });
        });
      },
      entregarParaRevisao: async (entrega: EntradaEntrega) => {
        const linhaAtual = this.linha(sessaoId);
        const papel = this.daEquipe(linhaAtual)?.papelDaEtapa(linhaAtual);
        if (papel && !papel.ultima) {
          throw new ErroFerramenta('Só a última etapa da equipe entrega para revisão. Conclua a sua etapa com `concluir_etapa`.');
        }
        await validarProvas(raiz, tarefa.pasta, entrega.provas).catch(comoErroDaFerramenta);
        // Foto do worktree antes de ler a lista: a prévia só vale se a lista e a assinatura são do mesmo instante.
        const foto = await this.execucao.fotoDaPrevia(tarefaId);
        // Tarefa de workspace (v0.12): as mudanças de todos os repositórios, cada caminho com o repositório na frente.
        const repos = this.git.dosRepositorios(tarefa).filter((g) => g.worktree);
        const alterados = repos.length
          ? await alteradosDosRepositorios(repos, pastaDados)
          : await arquivosAlterados(raizCodigo, pastaDados, this.git.obter(tarefaId)?.base);
        const data = new Date().toISOString().slice(0, 10);
        const pedidas = this.execucao.provasPedidas(tarefaId);
        const { faltando } = await completarProvas(raiz, tarefa.pasta, entrega.provas, pedidas).catch(comoErroDaFerramenta);
        await gravar(raiz, `${tarefa.pasta}/entrega.md`, textoDaEntrega(codigo, entrega, alterados, data, pastaDados, faltando)).catch(comoErroDaFerramenta);
        // Textos de git no padrão do projeto: o commit e o PR da aprovação usam (fora do commit).
        await gravar(raiz, `${tarefa.pasta}/${ARQUIVO_GIT_ENTREGA}`, `${JSON.stringify(entrega.git ?? {}, null, 2)}\n`).catch(comoErroDaFerramenta);
        // Cópia estruturada (v0.14), só como registro: a pergunta do passo `aprovar-entrega` sai do banco, nunca daqui.
        await gravar(raiz, `${tarefa.pasta}/${ARQUIVO_ENTREGA_JSON}`, `${JSON.stringify({ ...entrega, ...alterados }, null, 2)}\n`).catch(comoErroDaFerramenta);
        // Processo de entrega (v0.14): a entrega fica no banco; se o processo não está na aprovação, ela só fica
        // gravada (sem pergunta) e o processo segue.
        await this.execucao.lembrarArquivos(tarefaId).catch(() => undefined);
        const decisao = this.execucao.aoEntregar(tarefaId, entrega);
        // Conversa de um passo `agente` (v0.14): a entrega termina o passo no fim da vez.
        if (linhaAtual.passo) this.banco.update(sessoes).set({ resultado: 'entregue' }).where(eq(sessoes.id, sessaoId)).run();
        if (!decisao.vaiAoUsuario) return this.traduzir(sessaoId, decisao.texto);
        // O sim vale para o que esta prévia mostra (o worktree da foto e o texto do PR de agora).
        await this.execucao.registrarPrevia(tarefaId, foto).catch(comoErroDaFerramenta);
        // Uma entrega nova substitui a que ainda esperava revisão.
        this.expirarEntregas(sessaoId);
        await this.tarefas.mudarStatus(projetoId, tarefaId, 'para-revisar', 'agente').catch(comoErroDaFerramenta);
        const conferidas = await completarProvas(raiz, tarefa.pasta, entrega.provas, pedidas).catch(comoErroDaFerramenta);
        await this.criarPergunta(this.linha(sessaoId), randomUUID(), { tipo: 'entrega', ...entrega, provas: conferidas.provas, faltando: conferidas.faltando, ...alterados }, false);
        const arquivos = alterados.semGit ? 'sem git' : `${alterados.arquivos.length} arquivo(s) alterado(s)`;
        return this.traduzir(
          sessaoId,
          `Entregue para revisão (${arquivos}; registro em ${tarefa.pasta}/entrega.md). Termine com um resumo curto: o usuário revisa e aprova ou pede ajustes.`,
        );
      },
      registrarMemoria: async (assunto, texto) => {
        try {
          return this.traduzir(sessaoId, `Memória registrada em ${await registrarMemoria(raiz, pastaDados, assunto, texto, codigo)}.`);
        } catch (erro) {
          if (erro instanceof HttpException) return comoErroDaFerramenta(erro);
          throw new ErroFerramenta((erro as Error).message);
        }
      },
      // Documentação versionada (v0.8): a versão de cada lib vem das dependências do projeto da tarefa.
      resolverLib: (nome, versao) => this.docs.resolver({ nome, ...(versao ? { versao } : {}), projetoId }).catch(comoErroDaFerramenta),
      buscarDocs: (lib, tema, limite, versao) =>
        this.docs.buscar({ nome: lib, tema, limite, ...(versao ? { versao } : {}), projetoId }).catch(comoErroDaFerramenta),
      lerResumo: (lib, versao) => this.docs.lerResumo({ nome: lib, ...(versao ? { versao } : {}), projetoId }).catch(comoErroDaFerramenta),
      exemploTestado: (entrada) => this.docs.exemploTestado(projetoId, codigo, entrada).catch(comoErroDaFerramenta),
    };
  }

  // ── Banco e eventos ─────────────────────────────────────────────────────────

  private linha(id: string): LinhaSessao {
    const l = this.banco.select().from(sessoes).where(eq(sessoes.id, id)).get();
    if (!l) throw new NotFoundException({ mensagem: 'Sessão não encontrada.' });
    return l;
  }

  private linhaDaTarefa(projetoId: string, tarefaId: string): LinhaSessao | undefined {
    this.tarefas.obter(projetoId, tarefaId); // 404 se a tarefa não existir
    const ultima = this.banco
      .select()
      .from(sessoes)
      .where(and(eq(sessoes.projetoId, projetoId), eq(sessoes.tarefaId, tarefaId)))
      .orderBy(desc(sessoes.criadaEm), desc(sql`rowid`))
      .get();
    // Processo de entrega (v0.14): fora da vez da equipe, a conversa mais recente de um passo `agente` é a da vez.
    if (ultima?.passo && !this.execucao.equipeNaVez(tarefaId)) return ultima;
    // Com equipe, a da vez é a que o orquestrador marcou (um retorno pode retomar uma conversa mais antiga).
    const vez = this.banco.select({ id: orquestracoes.sessaoId }).from(orquestracoes).where(eq(orquestracoes.tarefaId, tarefaId)).get()?.id;
    if (vez) {
      const l = this.banco.select().from(sessoes).where(eq(sessoes.id, vez)).get();
      if (l) return l;
    }
    if (!ultima?.passo) return ultima;
    // Na vez da equipe (agente único), a conversa dela, não a de um passo.
    return (
      this.banco
        .select()
        .from(sessoes)
        .where(and(eq(sessoes.projetoId, projetoId), eq(sessoes.tarefaId, tarefaId), isNull(sessoes.passo)))
        .orderBy(desc(sessoes.criadaEm), desc(sql`rowid`))
        .get() ?? ultima
    );
  }

  private detalhe(linha: LinhaSessao): SessaoDetalhe {
    return {
      sessao: paraSessao(linha),
      atividade: this.vivas.get(linha.id)?.atividade ?? atividadeParada(linha.id),
      mensagens: this.banco
        .select()
        .from(mensagens)
        .where(eq(mensagens.sessaoId, linha.id))
        .orderBy(asc(mensagens.ordem))
        .all()
        .map((m) => ({ id: m.id, sessaoId: m.sessaoId, ordem: m.ordem, em: m.em, conteudo: ConteudoMensagem.parse(JSON.parse(m.conteudo)) })),
      perguntas: this.banco
        .select()
        .from(perguntas)
        .where(eq(perguntas.sessaoId, linha.id))
        .orderBy(asc(perguntas.criadaEm))
        .all()
        .map(paraPergunta),
    };
  }

  /** Perguntas pendentes; `semEntrega` conta só as que seguram "Aguardando você". */
  private contarPendentes(sessaoId: string, semEntrega = false): number {
    return (
      this.banco
        .select({ n: sql<number>`count(*)` })
        .from(perguntas)
        .where(and(eq(perguntas.sessaoId, sessaoId), eq(perguntas.estado, 'pendente'), semEntrega ? NAO_E_ENTREGA : undefined))
        .get()?.n ?? 0
    );
  }

  private gravarMensagem(sessaoId: string, conteudo: ConteudoMensagem): Mensagem {
    const sessao = this.linha(sessaoId);
    const ordem = (this.banco.select({ n: max(mensagens.ordem) }).from(mensagens).where(eq(mensagens.sessaoId, sessaoId)).get()?.n ?? 0) + 1;
    const mensagem: Mensagem = { id: randomUUID(), sessaoId, ordem, em: new Date().toISOString(), conteudo };
    this.banco
      .insert(mensagens)
      .values({ id: mensagem.id, sessaoId, ordem, papel: conteudo.papel, conteudo: JSON.stringify(conteudo), em: mensagem.em })
      .run();
    this.eventos.emitir({ tipo: 'sessao.mensagem', projetoId: sessao.projetoId, tarefaId: sessao.tarefaId, mensagem });
    return mensagem;
  }

  /** Regrava uma mensagem (a ferramenta terminou) e avisa a tela com o mesmo id. */
  private regravarMensagem(mensagem: Mensagem, conteudo: ConteudoMensagem): void {
    const sessao = this.linha(mensagem.sessaoId);
    this.banco.update(mensagens).set({ conteudo: JSON.stringify(conteudo) }).where(eq(mensagens.id, mensagem.id)).run();
    this.eventos.emitir({ tipo: 'sessao.mensagem', projetoId: sessao.projetoId, tarefaId: sessao.tarefaId, mensagem: { ...mensagem, conteudo } });
  }

  private mudarAtividade(viva: Viva, mudanca: Partial<Omit<AtividadeSessao, 'sessaoId'>>): void {
    viva.atividade = { ...viva.atividade, ...mudanca };
    this.emitirAtividade(viva.atividade.sessaoId, viva.atividade);
  }

  private emitirAtividade(sessaoId: string, atividade: AtividadeSessao): void {
    const linha = this.linha(sessaoId);
    this.eventos.emitir({ tipo: 'sessao.atividade', projetoId: linha.projetoId, tarefaId: linha.tarefaId, atividade });
  }

  private marcarPergunta(pergunta: Pergunta, estado: EstadoPergunta, resposta: RespostaPergunta | null): void {
    this.banco
      .update(perguntas)
      .set({
        estado,
        ...(resposta ? { resposta: JSON.stringify(resposta), respondidaEm: new Date().toISOString() } : {}),
      })
      .where(eq(perguntas.id, pergunta.id))
      .run();
    const sessao = this.linha(pergunta.sessaoId);
    const atual = paraPergunta(this.banco.select().from(perguntas).where(eq(perguntas.id, pergunta.id)).get()!);
    this.eventos.emitir({ tipo: 'sessao.pergunta.atualizada', projetoId: sessao.projetoId, pergunta: atual });
  }

  private guardarModo(sessaoId: string, modo: ModoPermissao): void {
    this.banco.update(sessoes).set({ modo, atualizadaEm: new Date().toISOString() }).where(eq(sessoes.id, sessaoId)).run();
    this.emitirSessao(sessaoId);
  }

  private guardarRegra(sessaoId: string, regra: RegraPermissao): void {
    const regras = JSON.parse(this.linha(sessaoId).regrasPermissao) as RegraPermissao[];
    if (regras.some((r) => r.ferramenta === regra.ferramenta && r.conteudo === regra.conteudo)) return;
    this.banco
      .update(sessoes)
      .set({ regrasPermissao: JSON.stringify([...regras, regra]) })
      .where(eq(sessoes.id, sessaoId))
      .run();
  }

  private mudarEstado(sessaoId: string, estado: EstadoSessao): void {
    const atual = this.linha(sessaoId);
    if (atual.estado === estado) return;
    this.banco.update(sessoes).set({ estado, atualizadaEm: new Date().toISOString() }).where(eq(sessoes.id, sessaoId)).run();
    this.emitirSessao(sessaoId);
  }

  private emitirSessao(sessaoId: string): void {
    const linha = this.linha(sessaoId);
    this.eventos.emitir({ tipo: 'sessao.atualizada', projetoId: linha.projetoId, sessao: paraSessao(linha) });
  }
}

/** Pasta da sessão de uma etapa: a cópia para um repositório (`execucao@api`) roda no worktree dele. */
function raizDaEtapa(preparo: { raiz: string; raizes: Record<string, string> }, etapa: string | null | undefined): string {
  const repo = etapa ? repoDaEtapa(etapa) : null;
  return (repo && preparo.raizes[repo]) || preparo.raiz;
}

/**
 * Troca caminhos relativos à raiz do workspace (`tarefas/T-001-x`, `.bayeux-workspace`) pelos relativos ao
 * `cwd` da sessão (`..`, `../../../.bayeux-workspace`). Só casa o caminho inteiro, no começo de um trecho
 * (não dentro de outro caminho, nem um já traduzido).
 */
export function tradutorParaCwd(raizWorkspace: string, cwd: string, caminhos: string[]): (texto: string) => string {
  const trocas = caminhos.map((de) => {
    const escapado = de.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
    const para = relative(cwd, join(raizWorkspace, de)).split(sep).join('/') || '.';
    return { de: new RegExp(`(?<![\\w./-])${escapado}(?![\\w.-])`, 'g'), para };
  });
  return (texto) => trocas.reduce((t, { de, para }) => t.replace(de, () => para), texto);
}
