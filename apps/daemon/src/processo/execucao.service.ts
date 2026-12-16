import { ConflictException, HttpException, NotFoundException, Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { etapaRoda, type AndamentoProcesso, type EntradaEntrega, type Evento, type GitTarefa, type NovidadePr, type PassoProcesso, type Tarefa, type TipoProva } from '@bayeux/core';
import { and, eq, inArray } from 'drizzle-orm';
import { arquivosAlterados } from '../agentes/entrega';
import { mensagemDoPasso, textoDaRevisao, type ItemRevisao } from '../agentes/fluxo';
import { BANCO, type Banco } from '../banco/banco';
import { nos, tarefas } from '../banco/schema';
import { FilaPorChave } from '../comum/fila';
import { buscarProjeto, dadosDe } from '../comum/projeto';
import { EventosService } from '../eventos/eventos.service';
import { GitService } from '../git/git.service';
import { raizDaTarefa } from '../git/linha';
import { caminhoSeguro, loginSeguro } from '../git/pr.service';
import { tituloDoCommit } from '../git/repositorio';
import { QuadrosService } from '../quadros/quadros.service';
import { EconomiaService } from '../uso/economia.service';
import { TarefasService } from '../tarefas/tarefas.service';
import { PedidoService } from '../tarefas/pedido.service';
import { EntregaMudou, PortaGithubService, type PontePorta } from './porta-github.service';
import { ProcessoService, type InicioDaTarefa } from './processo.service';
import { avisoDasProvas, ferramentasQueFaltam, temPlaywrightNoProjeto, type ProvaSemFerramenta } from './provas';

/**
 * O que a execução pede às sessões (registrado pelo `SessoesService` ao iniciar, como os ganchos do
 * orquestrador: evita a dependência circular entre os serviços).
 */
export interface PonteSessoes extends PontePorta {
  /** Mensagem de sistema na conversa. */
  avisar(sessaoId: string, texto: string, nivel?: 'info' | 'erro'): void;
  /** A conversa da vez da tarefa (a mais recente, ou a que o orquestrador marcou); `null` se não houver. */
  sessaoDaVez(projetoId: string, tarefaId: string): string | null;
  /** Há uma pergunta `entrega` esperando o usuário na tarefa. */
  temEntregaPendente(projetoId: string, tarefaId: string): boolean;
  /** Pergunta `entrega` a partir da entrega guardada no banco (passo `aprovar-entrega` depois de outro passo). */
  abrirEntrega(projetoId: string, tarefaId: string): Promise<void>;
  /** Pergunta `ajuda` do passo `confirmar`, na conversa da vez; a tarefa vai para Aguardando. */
  perguntarConfirmacao(projetoId: string, tarefaId: string, passo: string, texto: string, opcoes: string[]): Promise<void>;
  /** O passo `confirmar` foi concluído pela tela: a pergunta dele (aberta ou expirada) fica respondida com `texto`. */
  fecharConfirmacao(projetoId: string, tarefaId: string, passo: string, texto: string): void;
  /** Devolve a tarefa ao trabalho com os ajustes: pelo `aoPedirAjustes` do orquestrador, ou à conversa do agente único. */
  devolverAjustes(projetoId: string, tarefaId: string, motivo: string): Promise<void>;
  /** Conversa nova do passo `agente` (v0.14), com `mensagem` como a primeira; a vez começa na hora. Devolve o id. */
  iniciarPasso(projetoId: string, tarefaId: string, passoId: string, mensagem: string): Promise<string>;
  /** A conversa mais recente do passo; `null` se não houver. */
  sessaoDoPasso(tarefaId: string, passoId: string): string | null;
  /** Mensagem do Bayeux à conversa (na fila, se o agente está trabalhando). */
  lembrar(sessaoId: string, texto: string): Promise<void>;
}

/** Começa a equipe (orquestrador ou agente único) quando o processo chega no passo `equipe` depois de outro passo. */
export type IniciarEquipe = (projetoId: string, tarefaId: string, inicio: InicioDaTarefa) => Promise<void>;

/** Como a conversa de um passo `agente` terminou a vez: concluiu (`concluir_etapa`), entregou ou nenhum dos dois. */
export type DesfechoPasso = 'concluido' | 'entregue' | null;

const ACAO_DA_NOVIDADE = (n: NovidadePr): string =>
  n.tipo === 'revisao' ? (n.estado === 'aprovado' ? 'aprovou' : n.estado === 'mudancas' ? 'pediu mudanças' : 'revisou') : 'comentou';

const ESTADOS_NA_VEZ = ['rodando', 'aguardando-usuario', 'esperando-gatilho'];
export const AVISO_NAO_SUPORTADO = 'Passo ainda não suportado nesta versão do Bayeux.';
/** Passo do Bayeux que estava rodando quando o app fechou (conciliado ao reiniciar). */
export const AVISO_FECHADO_NO_MEIO = 'O Bayeux foi fechado no meio deste passo. Use Continuar.';

/**
 * Execução do processo de entrega (v0.14, D-026): anda pelos passos da cópia congelada na tarefa. O passo
 * `equipe` é o orquestrador (ou o agente único) de hoje, sem mudança por dentro; `aprovar-entrega` é a
 * pergunta de entrega de hoje; `publicar` é o commit, push e PR de hoje. Tarefa sem andamento (de antes da
 * v0.14) segue o fluxo de antes.
 */
@Injectable()
export class ExecucaoService implements OnModuleInit, OnModuleDestroy, OnApplicationBootstrap {
  private readonly logger = new Logger('Processo');
  private ponte: PonteSessoes | null = null;
  private iniciarEquipe: IniciarEquipe | null = null;
  private parar: (() => void) | null = null;
  /** Gatilhos e PR fechado, um de cada vez por tarefa. */
  private readonly fila = new FilaPorChave();
  /** Arquivos já alterados por tarefa (condições `caminhos`), lidos depois de cada passo que escreve. */
  private readonly alterados = new Map<string, string[]>();
  /** Revisão do gatilho que chegou quando o passo ficou esperando as ferramentas das provas (por `tarefa:passo`). */
  private readonly revisoesRetidas = new Map<string, string>();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly processo: ProcessoService,
    private readonly tarefas: TarefasService,
    private readonly pedido: PedidoService,
    private readonly git: GitService,
    private readonly porta: PortaGithubService,
    private readonly quadros: QuadrosService,
    private readonly eventos: EventosService,
    private readonly economia: EconomiaService,
  ) {}

  definirPonte(p: PonteSessoes): void {
    this.ponte = p;
    this.porta.definirPonte(p);
  }

  /** Registrado pelo orquestrador: começa a equipe da tarefa (ou o agente único) quando o processo chega nela. */
  definirIniciarEquipe(fn: IniciarEquipe): void {
    this.iniciarEquipe = fn;
  }

  /**
   * "Tentar de novo" (rota do git) publica pela porta e atualiza o passo `publicar` do processo. Revisão nova no PR
   * acorda o passo com o gatilho `revisao-no-pr`; PR mesclado ou fechado conclui o passo que espera.
   */
  onModuleInit(): void {
    this.git.definirRepublicar((tarefa) => this.tentarDeNovo(tarefa));
    this.parar = this.eventos.ouvir((e) => this.aoEvento(e));
  }

  onModuleDestroy(): void {
    this.parar?.();
  }

  /** Tarefa com processo próprio (`processo.yaml`): o agente tem negados também commit, worktree e branch nova. */
  comProcesso(tarefaId: string): boolean {
    return this.processo.andamento(tarefaId)?.padrao === false;
  }

  private get sessoes(): PonteSessoes {
    if (!this.ponte) throw new Error('Execução do processo sem as sessões registradas.');
    return this.ponte;
  }

  // ── Leitura ─────────────────────────────────────────────────────────────────

  private projetoDe(tarefaId: string): string {
    const l = this.banco.select({ projetoId: tarefas.projetoId }).from(tarefas).where(eq(tarefas.id, tarefaId)).get();
    if (!l) throw new Error(`Tarefa ${tarefaId} não encontrada.`);
    return l.projetoId;
  }

  private passoDe(a: AndamentoProcesso, id: string): PassoProcesso {
    const p = a.processo.passos.find((x) => x.id === id);
    if (!p) throw new Error(`Passo "${id}" fora do processo.`);
    return p;
  }

  private estadoDe(a: AndamentoProcesso, id: string) {
    return a.passos.find((x) => x.id === id)!;
  }

  private passoEquipe(a: AndamentoProcesso): PassoProcesso | undefined {
    return a.processo.passos.find((p) => p.quem === 'equipe');
  }

  /** Condição `quando` do passo pela tarefa: complexidade, tipo e `caminhos` (lugares da tarefa e arquivos já alterados). */
  private roda(tarefaId: string, passo: PassoProcesso): { roda: true } | { roda: false; motivo: string } {
    const { tarefa } = this.tarefas.obter(this.projetoDe(tarefaId), tarefaId);
    const arquivos = passo.quando?.caminhos ? [...new Set([...this.arquivosDosLocais(tarefa), ...(this.alterados.get(tarefaId) ?? [])])] : [];
    return etapaRoda(passo, { complexidade: tarefa.complexidade, tipo: tarefa.tipo, arquivos });
  }

  /** Arquivos dos lugares escolhidos no formulário (pelos nós do grafo de cada projeto). */
  private arquivosDosLocais(tarefa: Tarefa): string[] {
    if (!tarefa.locais.length) return [];
    const porDono = new Map<string, string[]>();
    for (const l of tarefa.locais) {
      const dono = l.projetoId ?? tarefa.projetoId;
      porDono.set(dono, [...(porDono.get(dono) ?? []), l.noId]);
    }
    return [...porDono].flatMap(([dono, ids]) =>
      this.banco
        .select({ arquivos: nos.arquivos })
        .from(nos)
        .where(and(eq(nos.projetoId, dono), inArray(nos.id, ids)))
        .all()
        .flatMap((l) => (JSON.parse(l.arquivos) as { caminho: string }[]).map((a) => a.caminho)),
    );
  }

  /**
   * Lê os arquivos que a tarefa já mudou (para as condições `caminhos`): no worktree da tarefa ou, no workspace, em
   * cada repositório (com e sem o repositório na frente, como nas equipes).
   */
  async lembrarArquivos(tarefaId: string): Promise<void> {
    // Só o processo com alguma condição `caminhos` precisa (o padrão e a maioria não leem o git aqui).
    if (!this.processo.andamento(tarefaId)?.processo.passos.some((p) => p.quando?.caminhos)) return;
    const projetoId = this.projetoDe(tarefaId);
    const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
    const projeto = buscarProjeto(this.banco, projetoId);
    const pastaDados = dadosDe(this.banco, projeto).relativa;
    const vazio = { arquivos: [] as { caminho: string }[] };
    const repos = this.git.dosRepositorios(tarefa).filter((g) => g.worktree);
    const caminhos: string[] = [];
    if (repos.length) {
      for (const g of repos) {
        const { arquivos } = await arquivosAlterados(g.worktree!, pastaDados, g.base).catch(() => vazio);
        for (const a of arquivos) caminhos.push(`${g.repoId}/${a.caminho}`, a.caminho);
      }
    } else if (this.git.temWorktree(tarefaId)) {
      const raiz = raizDaTarefa(this.banco, tarefaId, projeto.caminho);
      const { arquivos } = await arquivosAlterados(raiz, pastaDados, this.git.obter(tarefaId)?.base).catch(() => vazio);
      caminhos.push(...arquivos.map((a) => a.caminho));
    }
    this.alterados.set(tarefaId, [...new Set(caminhos)]);
  }

  /** O primeiro passo pendente depois do índice `i` cuja condição bate. */
  private proximoDepois(tarefaId: string, a: AndamentoProcesso, i: number): PassoProcesso | null {
    for (const p of a.processo.passos.slice(i + 1)) {
      if (this.estadoDe(a, p.id).estado !== 'pendente') continue;
      if (this.roda(tarefaId, p).roda) return p;
    }
    return null;
  }

  /** O próximo passo que roda depois do atual (ou do último que já andou). */
  proximoQueRoda(tarefaId: string): PassoProcesso | null {
    const a = this.processo.andamento(tarefaId);
    if (!a) return null;
    const ref = a.passoAtual ?? [...a.passos].reverse().find((p) => p.estado !== 'pendente')?.id ?? null;
    return this.proximoDepois(tarefaId, a, ref === null ? -1 : a.passos.findIndex((p) => p.id === ref));
  }

  /**
   * A entrega vira a pergunta de hoje? Sim sem andamento (tarefa de antes da v0.14); com andamento, só quando
   * o passo da vez é o `aprovar-entrega` esperando o usuário (a pergunta aberta é trocada, como hoje) ou é a
   * equipe e o próximo que roda é `aprovar-entrega`. Sem passo na vez (processo parado ou no fim), a entrega
   * abre uma rodada nova da equipe e vale a mesma regra.
   */
  entregaVaiAoUsuario(tarefaId: string): boolean {
    const a = this.processo.andamento(tarefaId);
    if (!a) return true;
    const equipe = this.passoEquipe(a);
    const atualId = a.passoAtual ?? equipe?.id ?? null;
    if (!atualId) return true;
    const atual = this.passoDe(a, atualId);
    if (atual.acao === 'aprovar-entrega') return this.estadoDe(a, atual.id).estado === 'aguardando-usuario';
    if (atual.quem !== 'equipe') return false;
    // Equipe na vez (ou rodada nova): o que vier depois dela, com os passos seguintes de volta a pendente.
    const passos = a.processo.passos.slice(a.processo.passos.indexOf(atual) + 1);
    const prox = passos.find((p) => (a.passoAtual ? this.estadoDe(a, p.id).estado === 'pendente' : true) && this.roda(tarefaId, p).roda);
    return prox?.acao === 'aprovar-entrega';
  }

  /**
   * A ferramenta `entregar_para_revisao` rodou: guarda a entrega no banco e decide se ela vira a pergunta.
   * Sem passo na vez, a entrega abre uma rodada nova da equipe (ex.: correção pedida depois do PR). Quando não
   * vira pergunta e a equipe está na vez, o fim da vez fecha o passo `equipe` (a marca fica no banco).
   */
  aoEntregar(tarefaId: string, entrega: EntradaEntrega): { vaiAoUsuario: boolean; texto: string } {
    let a = this.processo.andamento(tarefaId);
    if (!a) return { vaiAoUsuario: true, texto: '' };
    this.processo.gravarEntrega(tarefaId, entrega);
    // O passo com gatilho espera a revisão no PR e a correção chegou por outra conversa (ex.: a da vez, do `portoes`):
    // como o fim de uma rodada com entrega, ela vai à aprovação (e o `publicar` seguinte a manda ao mesmo PR).
    const gatilho = a.passoAtual ? this.passoDe(a, a.passoAtual) : null;
    if (gatilho?.gatilho && this.estadoDe(a, gatilho.id).estado === 'esperando-gatilho' && this.levarEntregaDoGatilhoAAprovacao(tarefaId, a, gatilho)) {
      return { vaiAoUsuario: true, texto: '' };
    }
    const equipe = this.passoEquipe(a);
    if (!a.passoAtual && equipe) {
      this.reabrirDesde(tarefaId, a, a.processo.passos.indexOf(equipe));
      this.iniciarPasso(tarefaId, equipe.id, 'rodando');
      a = this.processo.andamento(tarefaId)!;
    }
    if (this.entregaVaiAoUsuario(tarefaId)) return { vaiAoUsuario: true, texto: '' };
    if (equipe && a.passoAtual === equipe.id) this.processo.marcarEntregaGravada(tarefaId, true);
    const prox = this.proximoQueRoda(tarefaId);
    return { vaiAoUsuario: false, texto: prox ? `Entrega gravada; o processo segue para o passo ${prox.nome}.` : 'Entrega gravada; o processo termina aqui.' };
  }

  /**
   * Como `fimDaRodadaDoGatilho('entregue')`, sem esperar: o passo com gatilho conclui e o `aprovar-entrega` seguinte
   * (ou, sem um, o último antes dele, com os passos dali em diante de volta a pendente) espera o usuário. Quem chamou
   * abre a pergunta da entrega. `false` se não há aprovação para onde levar a entrega.
   */
  private levarEntregaDoGatilhoAAprovacao(tarefaId: string, a: AndamentoProcesso, gatilho: PassoProcesso): boolean {
    const i = a.processo.passos.indexOf(gatilho);
    const seguinte = this.proximoDepois(tarefaId, a, i);
    const j = seguinte?.acao === 'aprovar-entrega' ? a.processo.passos.indexOf(seguinte) : a.processo.passos.slice(0, i).map((p) => p.acao).lastIndexOf('aprovar-entrega');
    if (j < 0) return false;
    this.processo.marcar(tarefaId, gatilho.id, { estado: 'concluido', terminadoEm: new Date().toISOString(), retida: undefined });
    if (j < i) this.reabrirDesde(tarefaId, this.processo.andamento(tarefaId)!, j);
    else this.pularAte(tarefaId, this.processo.andamento(tarefaId)!, i, a.processo.passos[j]!);
    this.iniciarPasso(tarefaId, a.processo.passos[j]!.id, 'aguardando-usuario');
    return true;
  }

  /** A última entrega guardada no banco (nunca a da pasta da tarefa). */
  entregaGuardada(tarefaId: string): EntradaEntrega | null {
    return this.processo.entrega(tarefaId);
  }

  temEntregaGravada(tarefaId: string): boolean {
    return this.processo.temEntregaGravada(tarefaId);
  }

  /** A equipe entregou sem pergunta nesta vez (consome a marca guardada no banco). */
  consumirEntregaGravada(tarefaId: string): boolean {
    if (!this.processo.temEntregaGravada(tarefaId)) return false;
    this.processo.marcarEntregaGravada(tarefaId, false);
    return true;
  }

  /**
   * Depois de reiniciar: o passo do Bayeux (preparar-git, publicar, tirar-rascunho) que ficou rodando quando o app
   * fechou vira `falhou` com o aviso, e "Continuar" o refaz (o `publicar` pela trava, que confere a aprovação). A
   * equipe que entregou sem pergunta e não teve a vez fechada termina o passo agora e o processo segue. Nenhuma
   * sessão está viva neste momento.
   */
  async onApplicationBootstrap(): Promise<void> {
    for (const tarefaId of this.processo.tarefasComProcesso()) {
      const a = this.processo.andamento(tarefaId);
      for (const passo of a?.processo.passos ?? []) {
        if (passo.quem !== 'bayeux' || this.estadoDe(a!, passo.id).estado !== 'rodando') continue;
        // Como a falha de cada um: o `publicar` só marca o passo (o status fica); os outros param a tarefa em Aguardando.
        if (passo.acao === 'publicar') this.processo.marcar(tarefaId, passo.id, { estado: 'falhou', aviso: AVISO_FECHADO_NO_MEIO, terminadoEm: new Date().toISOString() });
        else await this.falhar(tarefaId, passo, AVISO_FECHADO_NO_MEIO).catch((e: unknown) => this.logger.error(`Processo de ${tarefaId}: ${(e as Error).message}`));
      }
    }
    for (const tarefaId of this.processo.comEntregaGravada()) {
      const a = this.processo.andamento(tarefaId);
      const equipe = a && this.passoEquipe(a);
      this.processo.marcarEntregaGravada(tarefaId, false);
      if (!a || !equipe || this.estadoDe(a, equipe.id).estado !== 'rodando') continue;
      await this.aoFimDoPasso(tarefaId, equipe.id, 'concluido').catch((e: unknown) => this.logger.error(`Processo de ${tarefaId}: ${(e as Error).message}`));
    }
  }

  // ── Andamento ───────────────────────────────────────────────────────────────

  /**
   * Começo da tarefa (Iniciar): congela o processo atual do projeto (de novo, se a tarefa já tinha começado
   * antes), guarda como a tarefa foi iniciada e começa o primeiro passo que roda. `equipe`: o passo é a equipe, que
   * quem chamou roda em seguida (como antes da v0.14). `processo`: outro passo começou (um agente com skill, o
   * Bayeux, o usuário); a equipe começa quando o processo chegar nela, com o mesmo `inicio`.
   */
  async comecar(projetoId: string, tarefaId: string, inicio: InicioDaTarefa = { modo: 'aceitar-edicoes' }): Promise<'equipe' | 'processo'> {
    await this.exigirPedidoAceito(projetoId, tarefaId);
    const a = await this.processo.recongelar(projetoId, tarefaId);
    this.processo.gravarInicio(tarefaId, inicio);
    this.alterados.delete(tarefaId);
    const primeiro = this.proximoDepois(tarefaId, a, -1);
    this.pularAte(tarefaId, a, -1, primeiro);
    if (!primeiro) return 'equipe';
    if (primeiro.quem === 'equipe') {
      // Provas do passo (v0.14): sem a ferramenta, a equipe não começa; o andamento traz o aviso e o "Começar assim mesmo".
      if (primeiro.provas.some((p) => p !== 'nenhuma')) {
        const faltam = await this.provasSemFerramenta(projetoId, tarefaId, primeiro);
        if (faltam.length) {
          await this.esperarFerramentas(projetoId, tarefaId, primeiro, faltam);
          return 'processo';
        }
      }
      this.iniciarPasso(tarefaId, primeiro.id, 'rodando');
      return 'equipe';
    }
    await this.comecarPasso(tarefaId, primeiro);
    return 'processo';
  }

  /** Com `pedidoAceito` no processo do projeto, a tarefa só começa depois de aceitar o pedido (proposta aceita ou "está bom"). */
  private async exigirPedidoAceito(projetoId: string, tarefaId: string): Promise<void> {
    const { processo } = await this.processo.doProjeto(projetoId).catch(() => ({ processo: null }));
    if (!processo?.pedidoAceito) return;
    if (await this.pedido.aceitaEm(projetoId, tarefaId)) return;
    throw new ConflictException({ mensagem: 'Converse sobre o pedido e aceite antes de iniciar' });
  }

  /** O passo começa (rodada nova) e a tarefa vai para a coluna que ele declara. */
  private iniciarPasso(tarefaId: string, passoId: string, estado: 'rodando' | 'aguardando-usuario'): void {
    const a = this.processo.andamento(tarefaId)!;
    const atual = this.estadoDe(a, passoId);
    this.processo.marcar(tarefaId, passoId, { estado, rodadas: atual.rodadas + 1, iniciadoEm: new Date().toISOString(), terminadoEm: null, aviso: null, retida: undefined });
    const passo = this.passoDe(a, passoId);
    if (passo.coluna) this.porNaColuna(tarefaId, passo, passo.coluna);
  }

  /**
   * Coluna do passo (`coluna` ao começar, `colunaAoTerminar` ao terminar), autorizada ao aprovar o processo: muda no
   * quadro da tarefa (e no board, pela sincronização) com origem `sistema`. Coluna que não existe vira aviso no passo.
   */
  private porNaColuna(tarefaId: string, passo: PassoProcesso, nome: string): void {
    try {
      this.quadros.moverPorNome(this.projetoDe(tarefaId), tarefaId, nome, 'sistema');
    } catch (erro) {
      const mensagem = erro instanceof HttpException ? ((erro.getResponse() as { mensagem?: string }).mensagem ?? erro.message) : (erro as Error).message;
      this.processo.marcar(tarefaId, passo.id, { aviso: `A coluna "${nome}" não foi posta: ${mensagem}` });
    }
  }

  /** O passo falhou: a tarefa espera o usuário com o aviso ("Continuar" refaz o passo). */
  private async falhar(tarefaId: string, passo: PassoProcesso, aviso: string): Promise<void> {
    this.processo.marcar(tarefaId, passo.id, { estado: 'falhou', aviso, terminadoEm: new Date().toISOString() });
    await this.tarefas.mudarStatus(this.projetoDe(tarefaId), tarefaId, 'aguardando', 'sistema', `${passo.nome}: ${aviso}`).catch(() => undefined);
  }

  /** Marca como pulados os passos pendentes entre `i` (exclusivo) e `ate` cuja condição não bate. */
  private pularAte(tarefaId: string, a: AndamentoProcesso, i: number, ate: PassoProcesso | null): void {
    const j = ate ? a.processo.passos.indexOf(ate) : a.processo.passos.length;
    for (const p of a.processo.passos.slice(i + 1, j)) {
      const r = this.roda(tarefaId, p);
      if (!r.roda && this.estadoDe(a, p.id).estado === 'pendente') this.processo.marcar(tarefaId, p.id, { estado: 'pulado', aviso: `Pulado: ${r.motivo}.` });
    }
  }

  /** Um passo terminou: guarda o resultado e começa o próximo que roda (ou fecha o processo). */
  async aoFimDoPasso(tarefaId: string, passoId: string, resultado: 'concluido' | 'falhou', aviso?: string): Promise<void> {
    // Passo que escreve: os arquivos mudados contam nas condições `caminhos` dos próximos. Lidos antes de marcar o fim,
    // para o fim deste passo e o começo do próximo não terem uma espera no meio (a aprovação pode chegar nela).
    const antes = this.processo.andamento(tarefaId);
    const escreve = antes?.processo.passos.find((p) => p.id === passoId);
    if (resultado === 'concluido' && (escreve?.quem === 'equipe' || escreve?.quem === 'agente')) await this.lembrarArquivos(tarefaId).catch(() => undefined);
    const a = this.processo.andamento(tarefaId);
    if (!a) return;
    // Só o passo da vez termina (o fim da equipe pode chegar depois de o usuário já ter aprovado).
    if (!ESTADOS_NA_VEZ.includes(this.estadoDe(a, passoId).estado)) return;
    // Sem aviso novo, fica o desta rodada (ex.: a coluna que não existe no quadro).
    this.processo.marcar(tarefaId, passoId, { estado: resultado, terminadoEm: new Date().toISOString(), aviso: aviso ?? this.estadoDe(a, passoId).aviso, retida: undefined });
    if (resultado === 'falhou') return;
    const passo = this.passoDe(a, passoId);
    if (passo.colunaAoTerminar) this.porNaColuna(tarefaId, passo, passo.colunaAoTerminar);
    await this.seguir(tarefaId, a.processo.passos.findIndex((p) => p.id === passoId));
  }

  private async seguir(tarefaId: string, i: number): Promise<void> {
    const a = this.processo.andamento(tarefaId)!;
    const prox = this.proximoDepois(tarefaId, a, i);
    this.pularAte(tarefaId, a, i, prox);
    if (prox) return this.comecarPasso(tarefaId, prox);
    // Fim do processo: a tarefa fica Pronto (o `publicar` já põe; sem ele, põe aqui).
    const projetoId = this.projetoDe(tarefaId);
    if (this.tarefas.obter(projetoId, tarefaId).tarefa.status !== 'pronto') {
      await this.tarefas.mudarStatus(projetoId, tarefaId, 'pronto', 'sistema', 'Processo de entrega concluído.').catch(() => undefined);
    }
  }

  /** `forcado`: o usuário escolheu "Começar assim mesmo": as ferramentas das provas não são conferidas de novo. */
  private async comecarPasso(tarefaId: string, passo: PassoProcesso, revisao?: string, forcado = false): Promise<void> {
    const projetoId = this.projetoDe(tarefaId);
    // Gatilho `revisao-no-pr`: o passo espera a revisão de outra pessoa no PR (o polling do PR o acorda).
    if (passo.gatilho && !revisao) {
      this.processo.marcar(tarefaId, passo.id, { estado: 'esperando-gatilho', terminadoEm: null, aviso: null });
      return;
    }
    // Provas do passo (v0.14): sem a ferramenta para gerá-las, o passo não começa; o usuário decide.
    if (!forcado && (passo.quem === 'agente' || passo.quem === 'equipe') && passo.provas.some((p) => p !== 'nenhuma')) {
      const faltam = await this.provasSemFerramenta(projetoId, tarefaId, passo);
      if (faltam.length) return this.esperarFerramentas(projetoId, tarefaId, passo, faltam, revisao);
    }
    if (passo.quem === 'equipe') {
      // A equipe depois de outro passo: o orquestrador (ou o agente único) começa como o usuário a iniciou.
      if (!this.iniciarEquipe) return this.naoSuportado(projetoId, tarefaId, passo);
      this.iniciarPasso(tarefaId, passo.id, 'rodando');
      try {
        await this.iniciarEquipe(projetoId, tarefaId, this.processo.inicio(tarefaId));
      } catch (erro) {
        await this.falhar(tarefaId, passo, this.mensagemDe(erro));
      }
      return;
    }
    if (passo.quem === 'agente') {
      this.iniciarPasso(tarefaId, passo.id, 'rodando');
      const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
      if (tarefa.status !== 'trabalhando') await this.tarefas.mudarStatus(projetoId, tarefaId, 'trabalhando', 'sistema', `Passo ${passo.nome}.`).catch(() => undefined);
      try {
        await this.sessoes.iniciarPasso(projetoId, tarefaId, passo.id, mensagemDoPasso(tarefa, revisao));
      } catch (erro) {
        await this.falhar(tarefaId, passo, this.mensagemDe(erro));
      }
      return;
    }
    if (passo.quem === 'bayeux' && passo.acao === 'preparar-git') {
      this.iniciarPasso(tarefaId, passo.id, 'rodando');
      let aviso: string | undefined;
      try {
        // Branch pelo `modeloBranch` e worktree na pasta da tarefa (ou um por repositório, no workspace).
        const preparo = await this.git.preparar(this.tarefas.obter(projetoId, tarefaId).tarefa);
        const sessaoId = this.sessoes.sessaoDaVez(projetoId, tarefaId);
        if (sessaoId) for (const a of preparo.avisos) this.sessoes.avisar(sessaoId, a);
        if (!this.git.temWorktree(tarefaId)) aviso = 'O projeto não usa git (ou o worktree está desligado): a tarefa segue na pasta do projeto.';
      } catch (erro) {
        await this.falhar(tarefaId, passo, this.mensagemDe(erro));
        return;
      }
      return this.aoFimDoPasso(tarefaId, passo.id, 'concluido', aviso);
    }
    if (passo.quem === 'bayeux' && passo.acao === 'tirar-rascunho') {
      this.iniciarPasso(tarefaId, passo.id, 'rodando');
      try {
        // Pela porta: com a trava ligada, só com a aprovação ainda valendo (a mesma regra do `publicar`).
        await this.porta.tirarRascunho(this.tarefas.obter(projetoId, tarefaId).tarefa, passo);
      } catch (erro) {
        if (erro instanceof EntregaMudou) throw erro;
        await this.falhar(tarefaId, passo, this.mensagemDe(erro));
        return;
      }
      return this.aoFimDoPasso(tarefaId, passo.id, 'concluido');
    }
    if (passo.quem === 'usuario' && passo.acao === 'aprovar-entrega') {
      this.iniciarPasso(tarefaId, passo.id, 'aguardando-usuario');
      // A entrega da equipe já virou pergunta quando este é o passo logo depois dela.
      if (!this.sessoes.temEntregaPendente(projetoId, tarefaId)) await this.sessoes.abrirEntrega(projetoId, tarefaId);
      return;
    }
    if (passo.quem === 'usuario' && passo.acao === 'confirmar') {
      this.iniciarPasso(tarefaId, passo.id, 'aguardando-usuario');
      const a = this.processo.andamento(tarefaId)!;
      const anterior = a.processo.passos[a.processo.passos.indexOf(this.passoDe(a, passo.id)) - 1];
      const opcoes = ['Feito', ...(anterior ? [`Voltar ao passo ${anterior.id}`] : [])];
      // Sem conversa ainda (o processo começa por aqui): nenhuma pergunta; o passo espera o "Feito" do andamento.
      if (!this.sessoes.sessaoDaVez(projetoId, tarefaId)) {
        await this.tarefas.mudarStatus(projetoId, tarefaId, 'aguardando', 'sistema', `${passo.nome}: ${passo.texto ?? 'confirme o passo.'}`).catch(() => undefined);
        return;
      }
      await this.sessoes.perguntarConfirmacao(projetoId, tarefaId, passo.id, passo.texto ?? `Confirme o passo ${passo.nome}.`, opcoes);
      return;
    }
    if (passo.quem === 'bayeux' && passo.acao === 'publicar') {
      this.iniciarPasso(tarefaId, passo.id, 'rodando');
      const erro = await this.publicar(projetoId, tarefaId, passo);
      return this.aoFimDoPasso(tarefaId, passo.id, erro ? 'falhou' : 'concluido', erro ?? undefined);
    }
    return this.naoSuportado(projetoId, tarefaId, passo);
  }

  /** Provas do passo cuja ferramenta falta nesta tarefa (MCP ligados, Playwright no projeto, verificação confirmada). */
  private async provasSemFerramenta(projetoId: string, tarefaId: string, passo: PassoProcesso): Promise<ProvaSemFerramenta[]> {
    const projeto = buscarProjeto(this.banco, projetoId);
    const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
    const ligados = this.economia.ligados(projetoId, tarefa.mcps);
    return ferramentasQueFaltam(passo.provas, {
      mcp: ligados ?? this.economia.mcps(projetoId).vistos,
      temPlaywright: await temPlaywrightNoProjeto(projeto.caminho),
      verificacaoConfirmada: !!projeto.verificacaoConfirmadaEm,
    });
  }

  private async esperarFerramentas(projetoId: string, tarefaId: string, passo: PassoProcesso, faltam: ProvaSemFerramenta[], revisao?: string): Promise<void> {
    const aviso = avisoDasProvas(faltam);
    if (revisao) this.revisoesRetidas.set(`${tarefaId}:${passo.id}`, revisao);
    this.processo.marcar(tarefaId, passo.id, { estado: 'aguardando-usuario', terminadoEm: null, aviso });
    await this.tarefas.mudarStatus(projetoId, tarefaId, 'aguardando', 'sistema', `${passo.nome}: ${aviso}`).catch(() => undefined);
  }

  /**
   * "Começar assim mesmo" (rota do passo): o passo que esperava as ferramentas das provas começa, e o histórico da
   * tarefa guarda que o usuário o começou sem elas. Só o usuário força (nunca o Bay).
   */
  async forcar(projetoId: string, tarefaId: string, passoId: string): Promise<void> {
    const a = this.processo.andamento(tarefaId);
    const passo = a?.processo.passos.find((p) => p.id === passoId);
    if (!a || !passo) throw new NotFoundException({ mensagem: 'Passo não encontrado nesta tarefa.' });
    if (this.estadoDe(a, passoId).estado !== 'aguardando-usuario' || (passo.quem !== 'agente' && passo.quem !== 'equipe')) {
      throw new ConflictException({ mensagem: 'Este passo não está esperando as ferramentas das provas.' });
    }
    // A tarefa da URL é a do projeto da URL (a nota vai para a tarefa, nunca para outro projeto).
    if (this.projetoDe(tarefaId) !== projetoId) throw new NotFoundException({ mensagem: 'Tarefa não encontrada.' });
    const faltam = await this.provasSemFerramenta(projetoId, tarefaId, passo).catch(() => [] as ProvaSemFerramenta[]);
    const sem = faltam.length ? faltam.map((f) => f.falta).join('; ') : passo.provas.filter((p) => p !== 'nenhuma').join(', ');
    this.tarefas.anotarNoHistorico(projetoId, tarefaId, 'sistema', `Você começou o passo ${passo.nome} sem ${sem}.`);
    const chave = `${tarefaId}:${passoId}`;
    const revisao = this.revisoesRetidas.get(chave);
    this.revisoesRetidas.delete(chave);
    await this.comecarPasso(tarefaId, passo, revisao, true);
  }

  private passoDaRota(projetoId: string, tarefaId: string, passoId: string): { a: AndamentoProcesso; passo: PassoProcesso } {
    const a = this.processo.andamento(tarefaId);
    const passo = a?.processo.passos.find((p) => p.id === passoId);
    if (!a || !passo || this.projetoDe(tarefaId) !== projetoId) throw new NotFoundException({ mensagem: 'Passo não encontrado nesta tarefa.' });
    return { a, passo };
  }

  /** "Feito" na tela: conclui o passo `confirmar` que espera (vale também depois de reiniciar o app, sem pergunta viva). */
  async feito(projetoId: string, tarefaId: string, passoId: string): Promise<void> {
    const { a, passo } = this.passoDaRota(projetoId, tarefaId, passoId);
    if (passo.quem !== 'usuario' || passo.acao !== 'confirmar' || this.estadoDe(a, passoId).estado !== 'aguardando-usuario') {
      throw new ConflictException({ mensagem: 'Este passo não está esperando a sua confirmação.' });
    }
    this.sessoes.fecharConfirmacao(projetoId, tarefaId, passoId, 'Feito');
    await this.aoFimDoPasso(tarefaId, passoId, 'concluido');
  }

  /** "Pular passo": só passos `agente` e `confirmar` que falharam ou esperam o usuário (nunca `aprovar-entrega`). */
  async pular(projetoId: string, tarefaId: string, passoId: string): Promise<void> {
    const { a, passo } = this.passoDaRota(projetoId, tarefaId, passoId);
    const estado = this.estadoDe(a, passoId).estado;
    const pulavel = passo.quem === 'agente' || (passo.quem === 'usuario' && passo.acao === 'confirmar');
    if (!pulavel || (estado !== 'falhou' && estado !== 'aguardando-usuario')) {
      throw new ConflictException({ mensagem: 'Este passo não pode ser pulado agora.' });
    }
    if (passo.quem === 'usuario') this.sessoes.fecharConfirmacao(projetoId, tarefaId, passoId, 'Pulado');
    // Pulou um passo que esperava as ferramentas das provas: a revisão guardada para ele não vale mais.
    this.revisoesRetidas.delete(`${tarefaId}:${passoId}`);
    this.processo.marcar(tarefaId, passoId, { estado: 'pulado', terminadoEm: new Date().toISOString(), aviso: 'Pulado por você.', retida: undefined });
    this.tarefas.anotarNoHistorico(projetoId, tarefaId, 'sistema', `Você pulou o passo ${passo.nome}.`);
    await this.seguir(tarefaId, a.processo.passos.indexOf(passo));
  }

  /** "Continuar": refaz o passo que falhou (o `publicar` pela porta, como o "Tentar de novo" do git). */
  async continuar(projetoId: string, tarefaId: string, passoId: string): Promise<void> {
    const { a, passo } = this.passoDaRota(projetoId, tarefaId, passoId);
    if (this.estadoDe(a, passoId).estado !== 'falhou' || passo.quem === 'usuario') {
      throw new ConflictException({ mensagem: 'Este passo não falhou: não há o que continuar.' });
    }
    if (passo.acao === 'publicar') {
      await this.tentarDeNovo(this.tarefas.obter(projetoId, tarefaId).tarefa, passoId);
      return;
    }
    await this.comecarPasso(tarefaId, passo);
  }

  /** Provas que os passos de antes da aprovação pedem (só os que rodaram): a entrega é conferida contra elas. */
  provasPedidas(tarefaId: string): TipoProva[] {
    const a = this.processo.andamento(tarefaId);
    if (!a) return [];
    const aprovar = a.processo.passos.findIndex((p) => p.acao === 'aprovar-entrega');
    const antes = aprovar < 0 ? a.processo.passos : a.processo.passos.slice(0, aprovar);
    const tipos = antes.filter((p) => this.estadoDe(a, p.id).estado !== 'pulado').flatMap((p) => p.provas);
    return [...new Set(tipos)].filter((p) => p !== 'nenhuma');
  }

  private mensagemDe(erro: unknown): string {
    return erro instanceof HttpException ? ((erro.getResponse() as { mensagem?: string }).mensagem ?? erro.message) : (erro as Error).message;
  }

  /** Passo que esta versão não sabe rodar: a tarefa espera o usuário com o aviso. */
  private async naoSuportado(projetoId: string, tarefaId: string, passo: PassoProcesso): Promise<void> {
    this.processo.marcar(tarefaId, passo.id, { estado: 'falhou', aviso: AVISO_NAO_SUPORTADO, terminadoEm: new Date().toISOString() });
    await this.tarefas.mudarStatus(projetoId, tarefaId, 'aguardando', 'sistema', `${passo.nome}: ${AVISO_NAO_SUPORTADO}`).catch(() => undefined);
  }

  /** O passo `aprovar-entrega` que a aprovação conclui agora (`null` sem andamento); 409 fora dele. */
  private alvoDaAprovacao(tarefaId: string): { alvo: PassoProcesso; comEquipe: PassoProcesso | null } | null {
    const a = this.processo.andamento(tarefaId);
    if (!a) return null;
    const esperando = a.processo.passos.find((p) => p.acao === 'aprovar-entrega' && this.estadoDe(a, p.id).estado === 'aguardando-usuario');
    if (esperando) return { alvo: esperando, comEquipe: null };
    // A aprovação chegou antes de a vez da equipe acabar: a equipe conclui junto.
    const equipe = this.passoEquipe(a);
    const prox = equipe && this.estadoDe(a, equipe.id).estado === 'rodando' ? this.proximoDepois(tarefaId, a, a.processo.passos.indexOf(equipe)) : null;
    if (equipe && prox?.acao === 'aprovar-entrega') return { alvo: prox, comEquipe: equipe };
    const atual = a.passoAtual ? this.passoDe(a, a.passoAtual) : ([...a.processo.passos].reverse().find((p) => this.estadoDe(a, p.id).estado !== 'pendente') ?? a.processo.passos[0]!);
    throw new ConflictException({ mensagem: `O processo está no passo ${atual.nome}: a entrega não pode ser aprovada agora.` });
  }

  /** Confere, sem mudar nada, que a entrega pode ser aprovada agora (409 se o processo está em outro passo). */
  conferirAprovacao(tarefaId: string): void {
    this.alvoDaAprovacao(tarefaId);
  }

  /** Foto do worktree antes de ler a lista de arquivos da prévia (`null` sem andamento). */
  async fotoDaPrevia(tarefaId: string): Promise<{ arvores: string } | null> {
    if (!this.processo.andamento(tarefaId)) return null;
    const { tarefa } = this.tarefas.obter(this.projetoDe(tarefaId), tarefaId);
    return this.git.estadoDaEntrega(tarefa);
  }

  /**
   * A pergunta da entrega vai abrir (v0.14): grava a assinatura do que ela mostra (árvore de conteúdo e texto do PR)
   * e o `HEAD` de cada worktree. O sim vale para isso. Com `antes` (foto tirada antes de ler a lista de arquivos), o
   * worktree tem de ser o mesmo da foto: a lista e a assinatura são do mesmo instante. Sem andamento, nada.
   */
  async registrarPrevia(tarefaId: string, antes?: { arvores: string } | null): Promise<void> {
    if (!this.processo.andamento(tarefaId)) return;
    const { tarefa } = this.tarefas.obter(this.projetoDe(tarefaId), tarefaId);
    const agora = await this.git.estadoDaEntrega(tarefa);
    if (antes && antes.arvores !== agora.arvores) {
      throw new ConflictException({ mensagem: 'O worktree mudou enquanto a entrega era preparada. Entregue de novo.' });
    }
    this.processo.gravarPrevia(tarefaId, agora.assinatura, agora.cabecas);
  }

  /**
   * Antes de marcar o sim: o que a pergunta mostrou ainda é o que está no worktree? Se mudou, a prévia volta (pergunta
   * nova, com a lista de agora) e lança 409, sem aprovar.
   */
  async conferirPrevia(tarefaId: string): Promise<void> {
    const previa = this.processo.previa(tarefaId);
    if (previa === null) return;
    const projetoId = this.projetoDe(tarefaId);
    const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
    const cabecas = this.processo.cabecasDaPrevia(tarefaId);
    const historico = cabecas ? await this.git.historicoConfere(tarefa, cabecas) : true;
    if (historico && (await this.git.assinaturaDoWorktree(tarefa)) === previa) return;
    await this.sessoes.abrirEntrega(projetoId, tarefaId);
    throw new EntregaMudou('A entrega mudou depois da prévia.');
  }

  /**
   * O usuário aprovou a entrega: conclui o `aprovar-entrega` da vez e anda (o `publicar` roda na mesma
   * requisição). Se a aprovação chega antes de a vez da equipe acabar, a equipe conclui junto. Só sem
   * andamento (tarefa de antes da v0.14) publica sem passo, como antes.
   */
  async aprovado(tarefaId: string): Promise<void> {
    const projetoId = this.projetoDe(tarefaId);
    const r = this.alvoDaAprovacao(tarefaId);
    if (!r) {
      await this.publicar(projetoId, tarefaId, null);
      return;
    }
    // A aprovação vale para o que a prévia mostrou (a porta confere antes de publicar, na vez da fila do commit).
    // Sem prévia gravada (pergunta de antes desta versão), vale o worktree de agora.
    const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
    const previa = this.processo.previa(tarefaId);
    if (previa !== null) this.processo.gravarAprovacao(tarefaId, { em: new Date().toISOString(), assinatura: previa });
    else {
      const estado = await this.git.estadoDaEntrega(tarefa);
      this.processo.gravarAprovacao(tarefaId, { em: new Date().toISOString(), assinatura: estado.assinatura, cabecas: estado.cabecas });
    }
    if (r.comEquipe) {
      const a = this.processo.andamento(tarefaId)!;
      this.processo.marcarEntregaGravada(tarefaId, false);
      this.processo.marcar(tarefaId, r.comEquipe.id, { estado: 'concluido', terminadoEm: new Date().toISOString() });
      this.pularAte(tarefaId, a, a.processo.passos.indexOf(r.comEquipe), r.alvo);
      this.iniciarPasso(tarefaId, r.alvo.id, 'aguardando-usuario');
    }
    await this.aoFimDoPasso(tarefaId, r.alvo.id, 'concluido');
  }

  /**
   * "Pedir ajustes" (ou "Voltar ao passo" da equipe): os passos da equipe em diante voltam a pendente, a
   * equipe começa uma rodada nova e a tarefa volta ao trabalho pelo caminho de hoje.
   */
  async voltarParaEquipe(tarefaId: string, motivo: string): Promise<void> {
    const projetoId = this.projetoDe(tarefaId);
    const a = this.processo.andamento(tarefaId);
    const equipe = a && this.passoEquipe(a);
    if (a && equipe) {
      this.processo.marcarEntregaGravada(tarefaId, false);
      this.reabrirDesde(tarefaId, a, a.processo.passos.indexOf(equipe));
      this.iniciarPasso(tarefaId, equipe.id, 'rodando');
    }
    await this.sessoes.devolverAjustes(projetoId, tarefaId, motivo);
  }

  private reabrirDesde(tarefaId: string, a: AndamentoProcesso, i: number): void {
    for (const p of a.processo.passos.slice(i)) {
      if (this.estadoDe(a, p.id).estado !== 'pendente') this.processo.marcar(tarefaId, p.id, { estado: 'pendente', terminadoEm: null, aviso: null });
    }
  }

  /** Resposta à pergunta do passo `confirmar`: "Feito" conclui; "Voltar ao passo X" refaz dali em diante. */
  async respostaDoPasso(tarefaId: string, passoId: string, texto: string): Promise<void> {
    const a = this.processo.andamento(tarefaId);
    if (!a) return;
    const passo = this.passoDe(a, passoId);
    const voltar = /^Voltar ao passo (.+)$/.exec(texto.trim())?.[1];
    if (!voltar) return this.aoFimDoPasso(tarefaId, passoId, 'concluido');
    const alvo = this.passoDe(a, voltar);
    if (alvo.quem === 'equipe') return this.voltarParaEquipe(tarefaId, `O usuário pediu para voltar ao passo ${alvo.nome} na confirmação "${passo.nome}".`);
    this.reabrirDesde(tarefaId, a, a.processo.passos.indexOf(alvo));
    await this.comecarPasso(tarefaId, alvo);
  }

  /** Respostas que a pergunta do passo `confirmar` aceita. */
  respostaValida(tarefaId: string, passoId: string, texto: string): boolean {
    const a = this.processo.andamento(tarefaId);
    if (!a) return false;
    const i = a.processo.passos.findIndex((p) => p.id === passoId);
    const anterior = a.processo.passos[i - 1];
    return texto.trim() === 'Feito' || (!!anterior && texto.trim() === `Voltar ao passo ${anterior.id}`);
  }

  /** Fim de uma vez fora da equipe rodando (agente único, ou conversa depois da equipe): se entregou, o passo `equipe` termina. */
  async aoFimDaVez(projetoId: string, tarefaId: string): Promise<void> {
    const a = this.processo.andamento(tarefaId);
    const equipe = a && this.passoEquipe(a);
    if (!a || !equipe || this.estadoDe(a, equipe.id).estado !== 'rodando') return;
    const gravada = this.consumirEntregaGravada(tarefaId);
    if (!gravada && this.tarefas.obter(projetoId, tarefaId).tarefa.status !== 'para-revisar') return;
    await this.aoFimDoPasso(tarefaId, equipe.id, 'concluido');
  }

  /** Fim da equipe (o orquestrador marcou a orquestração como concluída). */
  async aoFimDaEquipe(tarefaId: string): Promise<void> {
    const a = this.processo.andamento(tarefaId);
    const equipe = a && this.passoEquipe(a);
    if (equipe) await this.aoFimDoPasso(tarefaId, equipe.id, 'concluido');
  }

  // ── Passos `agente` (v0.14) ─────────────────────────────────────────────────

  /** O passo do processo congelado na tarefa (para a conversa do passo montar o prompt). */
  passoDaTarefa(tarefaId: string, passoId: string): PassoProcesso | null {
    const a = this.processo.andamento(tarefaId);
    return a?.processo.passos.find((p) => p.id === passoId) ?? null;
  }

  /** Rodada do passo (1 na primeira vez que ele roda). */
  rodadaDoPasso(tarefaId: string, passoId: string): number {
    return Math.max(1, this.processo.andamento(tarefaId)?.passos.find((p) => p.id === passoId)?.rodadas ?? 1);
  }

  /** Como a tarefa foi iniciada (modo e conta da conversa do passo). */
  inicio(tarefaId: string): InicioDaTarefa {
    return this.processo.inicio(tarefaId);
  }

  /**
   * O passo roda antes do `preparar-git` (há um depois dele) e a tarefa ainda não tem worktree: a conversa fica na pasta
   * do projeto, só lendo, e o git da tarefa não é preparado.
   */
  antesDoGit(tarefaId: string, passoId: string, conferirWorktree = true): boolean {
    const a = this.processo.andamento(tarefaId);
    if (!a || (conferirWorktree && this.git.temWorktree(tarefaId))) return false;
    const i = a.processo.passos.findIndex((p) => p.id === passoId);
    return i >= 0 && a.processo.passos.slice(i + 1).some((p) => p.acao === 'preparar-git');
  }

  /** A equipe (ou o agente único) é a vez do processo: a conversa da vez é a dela, não a de um passo `agente`. */
  equipeNaVez(tarefaId: string): boolean {
    const a = this.processo.andamento(tarefaId);
    const equipe = a && this.passoEquipe(a);
    return !a || !equipe || this.estadoDe(a, equipe.id).estado === 'rodando';
  }

  /**
   * A vez da conversa de um passo `agente` terminou. Concluiu ou entregou: o passo termina e o processo segue (o passo
   * com gatilho volta a esperar a próxima revisão, ou leva a correção à aprovação). Sem concluir: o passo falha e a
   * tarefa espera o usuário; uma mensagem na conversa faz o agente continuar, e o fim dessa vez conclui o passo.
   */
  async aoFimDaVezDoPasso(tarefaId: string, passoId: string, desfecho: DesfechoPasso, resultado: 'sucesso' | 'erro' | 'interrompida'): Promise<void> {
    const a = this.processo.andamento(tarefaId);
    const passo = a?.processo.passos.find((p) => p.id === passoId);
    if (!a || !passo) return;
    const i = a.processo.passos.indexOf(passo);
    // Um passo seguinte já andou: esta conversa ficou para trás.
    if (a.passos.slice(i + 1).some((p) => p.estado !== 'pendente' && p.estado !== 'pulado')) return;
    const estado = this.estadoDe(a, passoId).estado;
    if (estado !== 'rodando' && !(estado === 'falhou' && desfecho && resultado === 'sucesso')) return;
    if (resultado !== 'sucesso' || !desfecho) {
      if (resultado === 'erro') this.processo.marcar(tarefaId, passoId, { estado: 'falhou', aviso: 'O agente falhou.', terminadoEm: new Date().toISOString() });
      else if (estado === 'rodando') {
        await this.falhar(
          tarefaId,
          passo,
          resultado === 'interrompida'
            ? 'O agente foi interrompido. Envie uma mensagem na conversa para ele continuar o passo.'
            : 'O agente terminou a vez sem concluir o passo (`concluir_etapa` ou `entregar_para_revisao`). Envie uma mensagem na conversa para ele continuar.',
        );
      }
      return;
    }
    if (estado === 'falhou') this.processo.marcar(tarefaId, passoId, { estado: 'rodando', aviso: null, terminadoEm: null });
    if (passo.gatilho) return this.fimDaRodadaDoGatilho(tarefaId, passo, desfecho);
    await this.aoFimDoPasso(tarefaId, passoId, 'concluido');
  }

  /**
   * Fim de uma rodada do passo com gatilho: com correção entregue, ela vai ao `aprovar-entrega` seguinte ou, sem um,
   * ao último antes dele (o `publicar` depois dele manda a correção ao mesmo PR, e o passo volta a esperar). Sem
   * correção, o passo espera a próxima revisão; com o PR já fechado, conclui.
   */
  private async fimDaRodadaDoGatilho(tarefaId: string, passo: PassoProcesso, desfecho: DesfechoPasso): Promise<void> {
    const a = this.processo.andamento(tarefaId)!;
    const i = a.processo.passos.indexOf(this.passoDe(a, passo.id));
    if (desfecho === 'entregue') {
      if (this.proximoDepois(tarefaId, a, i)?.acao === 'aprovar-entrega') return this.aoFimDoPasso(tarefaId, passo.id, 'concluido');
      const j = a.processo.passos.slice(0, i).map((p) => p.acao).lastIndexOf('aprovar-entrega');
      if (j >= 0) {
        this.processo.marcar(tarefaId, passo.id, { estado: 'concluido', terminadoEm: new Date().toISOString() });
        await this.lembrarArquivos(tarefaId).catch(() => undefined);
        this.reabrirDesde(tarefaId, this.processo.andamento(tarefaId)!, j);
        return this.comecarPasso(tarefaId, a.processo.passos[j]!);
      }
    }
    const projetoId = this.projetoDe(tarefaId);
    if (!this.temPrAberto(this.tarefas.obter(projetoId, tarefaId).tarefa)) return this.aoFimDoPasso(tarefaId, passo.id, 'concluido');
    this.processo.marcar(tarefaId, passo.id, { estado: 'esperando-gatilho', terminadoEm: new Date().toISOString() });
    if (this.tarefas.obter(projetoId, tarefaId).tarefa.status !== 'pronto') {
      await this.tarefas.mudarStatus(projetoId, tarefaId, 'pronto', 'sistema', `${passo.nome}: o processo espera a próxima revisão no PR.`).catch(() => undefined);
    }
  }

  private temPrAberto(tarefa: Tarefa): boolean {
    return [this.git.obter(tarefa.id), ...this.git.dosRepositorios(tarefa)].some((g) => g?.pr?.estado === 'aberto');
  }

  private aoEvento(e: Evento): void {
    if (e.tipo === 'pr.revisao-nova') {
      this.fila.rodar(e.tarefaId, () => this.aoRevisaoNova(e)).catch((erro: unknown) => this.logger.error(`Gatilho do PR: ${(erro as Error).message}`));
    } else if (e.tipo === 'tarefa.git' && e.git.pr && e.git.pr.estado !== 'aberto') {
      this.fila.rodar(e.tarefaId, () => this.aoPrFechado(e.tarefaId)).catch((erro: unknown) => this.logger.error(`PR fechado: ${(erro as Error).message}`));
    }
  }

  /** O passo com o gatilho `revisao-no-pr` que espera ou roda agora; `null` se não houver. */
  private passoDoGatilho(a: AndamentoProcesso): PassoProcesso | null {
    return a.processo.passos.find((p) => p.gatilho === 'revisao-no-pr' && ['esperando-gatilho', 'rodando'].includes(this.estadoDe(a, p.id).estado)) ?? null;
  }

  /** O texto vai ao passo do gatilho: começa o que espera, ou vai para a conversa do que já roda (sem abrir outra). */
  private async levarAoGatilho(tarefaId: string, passo: PassoProcesso, texto: string): Promise<void> {
    const a = this.processo.andamento(tarefaId)!;
    if (this.estadoDe(a, passo.id).estado === 'rodando') {
      this.processo.marcar(tarefaId, passo.id, { retida: undefined });
      const sessaoId = this.sessoes.sessaoDoPasso(tarefaId, passo.id);
      if (sessaoId) await this.sessoes.lembrar(sessaoId, texto);
      return;
    }
    await this.comecarPasso(tarefaId, passo, texto);
  }

  /**
   * Revisão ou comentário novo de outra pessoa no PR (o `pr.service` já filtrou os do Bayeux). Só os de confiança
   * (gente do repositório, sem trechos suspeitos de instrução) acordam o passo sozinhos, citados como dado; os outros
   * ficam retidos (mesma regra do "Mandar para o agente"): o usuário é avisado na conversa e decide pela aba do PR.
   * Mudança vinda do board nunca chega aqui (D-024).
   */
  private async aoRevisaoNova(e: Extract<Evento, { tipo: 'pr.revisao-nova' }>): Promise<void> {
    const a = this.processo.andamento(e.tarefaId);
    if (!a) return;
    const passo = this.passoDoGatilho(a);
    if (!passo) return;
    const confiaveis = e.itens.filter((i) => !i.externo && !i.achados);
    const retidos = e.itens.filter((i) => i.externo || i.achados);
    if (retidos.length) {
      const itens = retidos.map((i) => ({
        tipo: i.novidade.tipo,
        id: i.novidade.id,
        autor: loginSeguro(i.novidade.autor),
        motivo: i.externo && i.achados ? 'não é do repositório e tem trechos suspeitos de instrução' : i.externo ? 'não é do repositório' : 'tem trechos suspeitos de instrução',
      }));
      const projetoId = this.projetoDe(e.tarefaId);
      const sessaoId = this.sessoes.sessaoDaVez(projetoId, e.tarefaId);
      if (sessaoId) {
        this.sessoes.avisar(
          sessaoId,
          [
            `Revisão no PR #${e.numero} retida: o passo ${passo.nome} não foi acordado por ela.`,
            ...itens.map((i) => `- @${i.autor}: ${i.motivo}`),
            'Leia na aba PR da tarefa e, se quiser, use “Mandar para o agente”: o passo começa só com a sua confirmação.',
          ].join('\n'),
          'erro',
        );
      }
      this.processo.marcar(e.tarefaId, passo.id, { retida: { numero: e.numero, itens } });
      this.eventos.emitir({ tipo: 'processo.revisao-retida', projetoId, tarefaId: e.tarefaId, passo: passo.id, numero: e.numero, itens });
    }
    if (!confiaveis.length) return;
    const itens: ItemRevisao[] = confiaveis.map((i) => ({
      autor: loginSeguro(i.novidade.autor),
      acao: ACAO_DA_NOVIDADE(i.novidade),
      caminho: i.novidade.caminho ? caminhoSeguro(i.novidade.caminho) : null,
      corpo: i.corpo,
    }));
    await this.levarAoGatilho(e.tarefaId, passo, textoDaRevisao(e.numero, itens));
  }

  /**
   * "Mandar para o agente" na aba do PR (comentários já conferidos e, se de fora ou suspeitos, confirmados pelo
   * usuário): com um passo de gatilho esperando ou rodando, o pedido vai para ele. `false` se não há esse passo.
   */
  revisaoPeloUsuario(tarefaId: string, texto: string): Promise<boolean> {
    return this.fila.rodar(tarefaId, async () => {
      const a = this.processo.andamento(tarefaId);
      const passo = a && this.passoDoGatilho(a);
      if (!passo) return false;
      await this.levarAoGatilho(tarefaId, passo, texto);
      return true;
    });
  }

  /** PR mesclado ou fechado (todos os da tarefa): o passo que espera o gatilho termina. O que está rodando termina no fim da vez. */
  private async aoPrFechado(tarefaId: string): Promise<void> {
    const a = this.processo.andamento(tarefaId);
    if (!a) return;
    if (this.temPrAberto(this.tarefas.obter(this.projetoDe(tarefaId), tarefaId).tarefa)) return;
    for (const p of a.processo.passos) {
      if (p.gatilho && this.estadoDe(this.processo.andamento(tarefaId)!, p.id).estado === 'esperando-gatilho') await this.aoFimDoPasso(tarefaId, p.id, 'concluido');
    }
  }

  // ── Passo `publicar` ────────────────────────────────────────────────────────

  /**
   * Commit, push e PR da tarefa (no workspace, um PR em cada repositório que mudou) e Pronto, com as mesmas
   * mensagens da aprovação de antes da v0.14. Devolve a mensagem do erro, se não publicou.
   */
  private async publicar(projetoId: string, tarefaId: string, passo: PassoProcesso | null): Promise<string | null> {
    const sessaoId = this.sessoes.sessaoDaVez(projetoId, tarefaId);
    const avisar = (texto: string, nivel: 'info' | 'erro') => {
      if (sessaoId) this.sessoes.avisar(sessaoId, texto, nivel);
    };
    if (!this.git.temWorktree(tarefaId)) {
      await this.tarefas.mudarStatus(projetoId, tarefaId, 'pronto', 'usuario', 'Entrega aprovada na revisão.');
      avisar('Entrega aprovada. Tarefa em Pronto.', 'info');
      return null;
    }
    const { tarefa } = this.tarefas.obter(projetoId, tarefaId);
    try {
      const gits = await this.porta.publicar(tarefa, passo);
      const comPr = gits.filter((g) => g.pr);
      await this.tarefas.mudarStatus(
        projetoId,
        tarefaId,
        'pronto',
        'usuario',
        comPr.length > 1
          ? `Entrega aprovada. PRs ${comPr.map((g) => `#${g.pr!.numero}`).join(', ')} abertos.`
          : comPr.length
            ? `Entrega aprovada. PR #${comPr[0]!.pr!.numero} aberto.`
            : 'Entrega aprovada. Nenhum repositório mudou: nada foi enviado.',
      );
      const commit = tituloDoCommit(tarefa.tipo, tarefa.codigo, tarefa.titulo);
      const git = gits[0]!;
      avisar(
        git.repoId
          ? [
              `Entrega aprovada. Branch ${git.branch} em cada repositório:`,
              ...gits.map((g) =>
                g.pr
                  ? `- ${g.repoId}: commit${g.sha ? ` ${g.sha.slice(0, 7)}` : ''}, PR #${g.pr.numero}: ${g.pr.url}`
                  : `- ${g.repoId}: sem mudanças, sem commit nem PR.`,
              ),
              comPr.length > 1 ? 'Os PRs citam uns aos outros ("Parte de:").' : '',
              'Tarefa em Pronto. O CI de cada PR é acompanhado e o resultado aparece aqui.',
            ]
              .filter(Boolean)
              .join('\n')
          : [
              `Entrega aprovada. Commit "${commit}"${git.sha ? ` (${git.sha.slice(0, 7)})` : ''} enviado para ${git.branch}.`,
              `PR #${git.pr?.numero ?? ''}: ${git.pr?.url ?? ''}`,
              'Tarefa em Pronto. O CI é acompanhado e o resultado aparece aqui.',
            ].join('\n'),
        'info',
      );
      return null;
    } catch (erro) {
      // O worktree mudou depois do sim: a porta já reabriu a aprovação; o 409 chega a quem pediu.
      if (erro instanceof EntregaMudou) {
        avisar('A entrega mudou depois da aprovação: nada foi enviado. Revise e aprove de novo.', 'erro');
        throw erro;
      }
      const mensagem = erro instanceof HttpException ? ((erro.getResponse() as { mensagem?: string }).mensagem ?? erro.message) : (erro as Error).message;
      avisar(`${mensagem} A tarefa continua em Para revisar: corrija e use "Tentar de novo" no detalhe da tarefa.`, 'erro');
      return mensagem;
    }
  }

  /**
   * "Tentar de novo" na tela: publica pela porta (no processo padrão, como na v0.13; com processo próprio e a trava
   * ligada, só com a aprovação ainda valendo). O passo `publicar` que falhou roda de novo e termina concluído ou
   * falhou; sem passo que falhou, só publica.
   */
  async tentarDeNovo(tarefa: Tarefa, passoId?: string): Promise<GitTarefa[]> {
    const a = this.processo.andamento(tarefa.id);
    const publicacoes = a ? a.processo.passos.filter((p) => p.acao === 'publicar') : [];
    const falhou = a ? (passoId ? publicacoes.find((p) => p.id === passoId) : [...publicacoes].reverse().find((p) => this.estadoDe(a, p.id).estado === 'falhou')) : undefined;
    const passo = falhou ?? [...publicacoes].reverse().find((p) => a && this.estadoDe(a, p.id).estado !== 'pendente') ?? publicacoes[0] ?? null;
    if (falhou) this.iniciarPasso(tarefa.id, falhou.id, 'rodando');
    let gits: GitTarefa[];
    try {
      gits = await this.porta.publicar(tarefa, passo, { tentarDeNovo: true });
    } catch (erro) {
      if (falhou && !(erro instanceof EntregaMudou)) {
        const mensagem = erro instanceof HttpException ? ((erro.getResponse() as { mensagem?: string }).mensagem ?? erro.message) : (erro as Error).message;
        await this.aoFimDoPasso(tarefa.id, falhou.id, 'falhou', mensagem);
      }
      throw erro;
    }
    if (falhou) {
      if (this.tarefas.obter(tarefa.projetoId, tarefa.id).tarefa.status === 'para-revisar') {
        await this.tarefas.mudarStatus(tarefa.projetoId, tarefa.id, 'pronto', 'usuario', gits.filter((g) => g.pr).length > 1 ? 'PRs abertos.' : 'PR aberto.');
      }
      await this.aoFimDoPasso(tarefa.id, falhou.id, 'concluido');
    }
    return gits;
  }
}
