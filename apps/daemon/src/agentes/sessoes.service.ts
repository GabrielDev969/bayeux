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
} from '@bayeux/core';
import { definirFerramentas, ErroFerramenta, type ContextoFerramentas } from '@bayeux/mcp-server';
import { somarUso, type AIProvider, type EventoAgente, type OpcoesSessao, type RegraPermissao, type UsoAcumulado } from '@bayeux/providers';
import { and, asc, eq, inArray, max, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { BANCO, type Banco } from '../banco/banco';
import { mensagens, perguntas, sessoes, tarefas } from '../banco/schema';
import { gravar } from '../comum/arquivos';
import { buscarProjeto } from '../comum/projeto';
import { ContasService } from '../contas/contas.service';
import { EFFORT } from '../instrucoes/claude-code';
import { InstrucoesService } from '../instrucoes/instrucoes.service';
import { EconomiaService } from '../uso/economia.service';
import { DocsProjetoService } from '../docs/docs-projeto.service';
import { UsoService } from '../uso/uso.service';
import { EventosService } from '../eventos/eventos.service';
import { ARQUIVO_GIT_ENTREGA, GitService } from '../git/git.service';
import { raizDaTarefa } from '../git/linha';
import { tituloDoCommit } from '../git/repositorio';
import { PrService } from '../git/pr.service';
import { TarefasService } from '../tarefas/tarefas.service';
import { ARQUIVO_RESUMO_SESSAO, mensagemInicial, promptDoFluxo } from './fluxo';
import { arquivosAlterados, diffDoArquivo, lerProva, textoDaEntrega, validarProvas } from './entrega';
import { registrarMemoria } from './memoria';
import { PROVEDOR } from './provedor';

type LinhaSessao = typeof sessoes.$inferSelect;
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

const ESPERA_ENCERRAMENTO_MS = 6_000;

/** A entrega para revisão não depende do agente vivo: não expira ao fechar o app nem segura "Aguardando você". */
const NAO_E_ENTREGA = sql`json_extract(${perguntas.conteudo}, '$.tipo') <> 'entrega'`;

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
  /** Conversas sendo compactadas ("Pausar"): não aceitam mensagem até terminar. */
  private readonly compactando = new Set<string>();
  private encerrando = false;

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
  ) {}

  /** Pasta onde a tarefa trabalha: o worktree dela (v0.9) ou a pasta do projeto. */
  private raiz(projetoId: string, tarefaId: string): string {
    return raizDaTarefa(this.banco, tarefaId, buscarProjeto(this.banco, projetoId).caminho);
  }

  /** Último estado do CI visto por tarefa, para contar no chat só as mudanças (não as repetições). */
  private readonly ciVisto = new Map<string, { estado: string | null; resumo: string | null }>();

  /** O resultado do CI do PR aparece na conversa da tarefa (ajuste da v0.9). */
  private aoGitDaTarefa(e: Extract<Evento, { tipo: 'tarefa.git' }>): void {
    const ci = e.git?.ci ?? null;
    const antes = this.ciVisto.get(e.tarefaId);
    this.ciVisto.set(e.tarefaId, { estado: ci?.estado ?? null, resumo: ci?.resumo ?? null });
    // Sem estado anterior nesta execução do daemon: só registra (evita repetir depois de reiniciar).
    if (!antes || !ci || !e.git?.pr) return;
    const linha = this.linhaDaTarefa(e.projetoId, e.tarefaId);
    if (!linha) return;
    const pr = `PR #${e.git.pr.numero}`;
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
      this.gravarMensagem(linha.id, { papel: 'sistema', nivel: 'info', texto: `Resumo da falha do CI (também em ci.md):\n\n${ci.resumo}` });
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
        .where(and(eq(perguntas.sessaoId, s.id), eq(perguntas.estado, 'pendente'), NAO_E_ENTREGA))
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

  obter(projetoId: string, tarefaId: string): SessaoDetalhe {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) throw new NotFoundException({ mensagem: 'A tarefa ainda não tem conversa com o agente.' });
    return this.detalhe(linha);
  }

  /** Uma sessão nova por tarefa, com o prompt da tarefa como primeira mensagem. */
  async iniciar(projetoId: string, tarefaId: string, modo: ModoPermissao = MODO_PADRAO, contaEscolhida?: string): Promise<SessaoDetalhe> {
    const projeto = buscarProjeto(this.banco, projetoId);
    const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
    if (this.linhaDaTarefa(projetoId, tarefaId)) {
      throw new ConflictException({ mensagem: `${tarefa.codigo} já tem uma conversa com o agente. Continue por ela.` });
    }
    if (tarefa.origem?.externa && !tarefa.origem.aprovadaEm) {
      throw new ConflictException({
        mensagem: `${tarefa.codigo} veio de uma issue de @${tarefa.origem.autor}, de fora do repositório. Leia o pedido e aprove a tarefa antes de iniciar o agente.`,
      });
    }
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
    const externa = await this.provedor.iniciarSessao(opts);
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
      await this.provedor.encerrar(externa.id);
      if (this.linhaDaTarefa(projetoId, tarefaId)) {
        throw new ConflictException({ mensagem: `${tarefa.codigo} já tem uma conversa com o agente. Continue por ela.` });
      }
      throw erro;
    }
    this.registradas.add(externa.id);
    const git = this.git.obter(tarefaId);
    if (git?.worktree) {
      this.gravarMensagem(id, { papel: 'sistema', nivel: 'info', texto: `Trabalhando na branch ${git.branch}, num worktree separado (${git.worktree}).` });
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
    else await this.retomarEComecar(linha, texto);
    return this.detalhe(this.linha(linha.id));
  }

  /** "Mandar para o agente" na aba do PR: os comentários vão citados, e a tarefa volta a Trabalhando. */
  async corrigirPeloPr(projetoId: string, tarefaId: string, pedido: CorrigirPeloPr): Promise<SessaoDetalhe> {
    const linha = this.linhaDaTarefa(projetoId, tarefaId);
    if (!linha) throw new NotFoundException({ mensagem: 'A tarefa ainda não tem conversa com o agente. Inicie o agente primeiro.' });
    if (!this.git.obter(tarefaId)?.worktree) {
      throw new ConflictException({ mensagem: 'O worktree da tarefa foi removido (PR mergeado ou fechado): crie uma tarefa nova para corrigir.' });
    }
    const texto = await this.prs.pedidoDeCorrecao(projetoId, tarefaId, pedido);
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
    const tipoEsperado = pergunta.conteudo.tipo === 'plano' || pergunta.conteudo.tipo === 'entrega' ? 'permissao' : pergunta.conteudo.tipo;
    if (tipoEsperado !== resposta.tipo) {
      throw new BadRequestException({ mensagem: 'A resposta não combina com o tipo da pergunta.' });
    }
    if (
      resposta.tipo === 'permissao' &&
      resposta.decisao === 'permitir-sempre' &&
      (pergunta.conteudo.tipo === 'plano' ||
        pergunta.conteudo.tipo === 'entrega' ||
        (pergunta.conteudo.tipo === 'permissao' && !pergunta.conteudo.podeLembrar))
    ) {
      throw new BadRequestException({ mensagem: 'Esta permissão não pode ser lembrada.' });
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
      else await this.retomarEComecar(this.linha(linha.id), texto);
    }
    return this.detalhe(this.linha(linha.id));
  }

  /**
   * Revisão da entrega pelo usuário: aprovar põe Pronto (origem usuário); pedir ajustes põe Trabalhando
   * e devolve ao agente, com o texto, na mesma conversa.
   */
  private async revisar(linha: LinhaSessao, pergunta: Pergunta, aprovada: boolean, motivo: string): Promise<SessaoDetalhe> {
    this.marcarPergunta(pergunta, 'respondida', { tipo: 'permissao', decisao: aprovada ? 'permitir' : 'negar', motivo });
    if (aprovada) {
      // v0.9: com worktree, aprovar faz o commit, o push e abre o PR antes de pôr Pronto.
      if (this.git.obter(linha.tarefaId)?.worktree) {
        const { tarefa } = this.tarefas.obter(linha.projetoId, linha.tarefaId);
        try {
          const git = await this.git.publicar(tarefa);
          await this.tarefas.mudarStatus(linha.projetoId, linha.tarefaId, 'pronto', 'usuario', `Entrega aprovada. PR #${git.pr?.numero ?? ''} aberto.`);
          const previa = { commit: tituloDoCommit(tarefa.tipo, tarefa.codigo, tarefa.titulo) };
          this.gravarMensagem(linha.id, {
            papel: 'sistema',
            nivel: 'info',
            texto: [
              `Entrega aprovada. Commit "${previa.commit}"${git.sha ? ` (${git.sha.slice(0, 7)})` : ''} enviado para ${git.branch}.`,
              `PR #${git.pr?.numero ?? ''}: ${git.pr?.url ?? ''}`,
              'Tarefa em Pronto. O CI é acompanhado e o resultado aparece aqui.',
            ].join('\n'),
          });
        } catch (erro) {
          const mensagem = erro instanceof HttpException ? ((erro.getResponse() as { mensagem?: string }).mensagem ?? erro.message) : (erro as Error).message;
          this.gravarMensagem(linha.id, {
            papel: 'sistema',
            nivel: 'erro',
            texto: `${mensagem} A tarefa continua em Para revisar: corrija e use "Tentar de novo" no detalhe da tarefa.`,
          });
        }
        return this.detalhe(this.linha(linha.id));
      }
      await this.tarefas.mudarStatus(linha.projetoId, linha.tarefaId, 'pronto', 'usuario', 'Entrega aprovada na revisão.');
      this.gravarMensagem(linha.id, { papel: 'sistema', nivel: 'info', texto: 'Entrega aprovada. Tarefa em Pronto.' });
      return this.detalhe(this.linha(linha.id));
    }
    await this.tarefas.mudarStatus(linha.projetoId, linha.tarefaId, 'trabalhando', 'usuario', motivo || 'Ajustes pedidos na revisão.');
    const texto = mensagemDeAjustes(motivo);
    this.gravarMensagem(linha.id, { papel: 'usuario', texto });
    const viva = this.vivas.get(linha.id);
    if (viva) viva.fila.push(texto);
    else await this.retomarEComecar(this.linha(linha.id), texto);
    return this.detalhe(this.linha(linha.id));
  }

  /** Diff de um arquivo listado na entrega (só os da lista). */
  async diffDaEntrega(projetoId: string, tarefaId: string, perguntaId: string, arquivo: string): Promise<DiffArquivo> {
    const { entrega, raiz } = this.entrega(projetoId, tarefaId, perguntaId);
    const alvo = entrega.arquivos.find((a) => a.caminho === arquivo);
    if (!alvo) throw new NotFoundException({ mensagem: 'Arquivo fora da entrega.' });
    return diffDoArquivo(raiz, alvo, this.git.obter(tarefaId)?.base);
  }

  /** Print listado na entrega, em base64. */
  async provaDaEntrega(projetoId: string, tarefaId: string, perguntaId: string, arquivo: string): Promise<ImagemProva> {
    const { entrega, raiz, pasta } = this.entrega(projetoId, tarefaId, perguntaId);
    if (!entrega.provas.some((p) => p.arquivo === arquivo)) throw new NotFoundException({ mensagem: 'Print fora da entrega.' });
    return lerProva(raiz, pasta, arquivo);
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
      const raiz = this.git.obter(linha.tarefaId) ? (await this.git.preparar(tarefa)).raiz : projeto.caminho;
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
    viva.rodando = (async () => {
      let proxima: string | undefined = texto;
      while (proxima !== undefined) {
        await this.rodarVez(sessaoId, proxima, viva);
        // Mensagens que chegaram durante a vez seguem para o agente (a interrupção esvazia a fila antes).
        proxima = this.encerrando ? undefined : viva.fila.shift();
      }
    })()
      .catch((erro: unknown) => this.logger.error(`Sessão ${sessaoId} falhou: ${(erro as Error).message}`))
      .finally(() => {
        if (this.vivas.get(sessaoId) === viva) {
          this.vivas.delete(sessaoId);
          this.emitirAtividade(sessaoId, atividadeParada(sessaoId));
        }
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
      for await (const evento of this.provedor.enviar(linha.sessaoExterna, texto)) {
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
            },
            evento.uso,
            viva?.pesos ?? new Map(),
            etapaDoStatus(tarefa.status),
          );
          viva?.registros.push(...ids);
          if (viva) viva.pesos = new Map();
        }
        this.emitirSessao(linha.id);
        return;
      }
      case 'resposta': {
        const viva = this.vivas.get(linha.id);
        if (!viva) return;
        const { tarefa } = this.tarefas.obter(linha.projetoId, linha.tarefaId);
        const etapa = etapaDoStatus(tarefa.status);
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
      .where(and(eq(perguntas.sessaoId, sessaoId), eq(perguntas.estado, 'pendente'), incluirEntrega ? undefined : NAO_E_ENTREGA))
      .all()
      .filter((p) => incluirEntrega || paraPergunta(p).conteudo.tipo !== 'entrega');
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
  ): Promise<OpcoesSessao> {
    const semArquivos = await this.instrucoes.paraSessao(tarefa.projetoId);
    const projeto = buscarProjeto(this.banco, tarefa.projetoId);
    const esforco = Esforco.safeParse(fixos.esforco);
    return {
      ...(fixos.modelo ? { modelo: fixos.modelo } : {}),
      ...(esforco.success ? { esforco: EFFORT[esforco.data] as OpcoesSessao['esforco'] } : {}),
      usoAcumulado,
      mcpsDesligados: this.economia.desligados(tarefa.projetoId, tarefa.mcps),
      ambiente: await this.contas.ambiente(contaId),
      ...(semArquivos ? { agentes: semArquivos.agentes, plugins: [semArquivos.plugin], configuracoes: semArquivos.settings } : {}),
      cwd: raiz,
      ...(raiz !== projeto.caminho ? { diretoriosAdicionais: [projeto.caminho] } : {}),
      pastaTarefa: tarefa.pasta,
      promptSistema: promptDoFluxo(tarefa, this.git.obter(tarefa.id), this.git.padroes(tarefa.projetoId)),
      ferramentas: definirFerramentas(this.contexto(sessaoId, raiz, tarefa)),
      regrasPermissao: [...regras],
      modo,
    };
  }

  private contexto(sessaoId: string, raiz: string, tarefa: Tarefa): ContextoFerramentas {
    const { projetoId, id: tarefaId, codigo } = tarefa;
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
      concluirEtapa: async (arquivo) => {
        await this.tarefas.concluirEtapa(projetoId, tarefaId, arquivo).catch(comoErroDaFerramenta);
        return `Etapa entregue: ${tarefa.pasta}/${arquivo}.`;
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
        await validarProvas(raiz, tarefa.pasta, entrega.provas).catch(comoErroDaFerramenta);
        const alterados = await arquivosAlterados(raiz, this.git.obter(tarefaId)?.base);
        const data = new Date().toISOString().slice(0, 10);
        await gravar(raiz, `${tarefa.pasta}/entrega.md`, textoDaEntrega(codigo, entrega, alterados, data)).catch(comoErroDaFerramenta);
        // Textos de git no padrão do projeto: o commit e o PR da aprovação usam (fora do commit).
        await gravar(raiz, `${tarefa.pasta}/${ARQUIVO_GIT_ENTREGA}`, `${JSON.stringify(entrega.git ?? {}, null, 2)}\n`).catch(comoErroDaFerramenta);
        // Uma entrega nova substitui a que ainda esperava revisão.
        this.expirarEntregas(sessaoId);
        await this.tarefas.mudarStatus(projetoId, tarefaId, 'para-revisar', 'agente').catch(comoErroDaFerramenta);
        await this.criarPergunta(this.linha(sessaoId), randomUUID(), { tipo: 'entrega', ...entrega, ...alterados }, false);
        const arquivos = alterados.semGit ? 'sem git' : `${alterados.arquivos.length} arquivo(s) alterado(s)`;
        return `Entregue para revisão (${arquivos}; registro em ${tarefa.pasta}/entrega.md). Termine com um resumo curto: o usuário revisa e aprova ou pede ajustes.`;
      },
      registrarMemoria: async (assunto, texto) => {
        try {
          return `Memória registrada em ${await registrarMemoria(raiz, assunto, texto, codigo)}.`;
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
    return this.banco
      .select()
      .from(sessoes)
      .where(and(eq(sessoes.projetoId, projetoId), eq(sessoes.tarefaId, tarefaId)))
      .get();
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
