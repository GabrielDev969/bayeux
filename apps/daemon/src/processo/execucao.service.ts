import { ConflictException, HttpException, Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { etapaRoda, type AndamentoProcesso, type EntradaEntrega, type GitTarefa, type PassoProcesso, type Tarefa } from '@bayeux/core';
import { eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../banco/banco';
import { tarefas } from '../banco/schema';
import { GitService } from '../git/git.service';
import { tituloDoCommit } from '../git/repositorio';
import { TarefasService } from '../tarefas/tarefas.service';
import { EntregaMudou, PortaGithubService, type PontePorta } from './porta-github.service';
import { ProcessoService } from './processo.service';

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
  /** Devolve a tarefa ao trabalho com os ajustes: pelo `aoPedirAjustes` do orquestrador, ou à conversa do agente único. */
  devolverAjustes(projetoId: string, tarefaId: string, motivo: string): Promise<void>;
}

const ESTADOS_NA_VEZ = ['rodando', 'aguardando-usuario', 'esperando-gatilho'];
export const AVISO_NAO_SUPORTADO = 'Passo ainda não suportado nesta versão do Bayeux.';

/**
 * Execução do processo de entrega (v0.14, D-026): anda pelos passos da cópia congelada na tarefa. O passo
 * `equipe` é o orquestrador (ou o agente único) de hoje, sem mudança por dentro; `aprovar-entrega` é a
 * pergunta de entrega de hoje; `publicar` é o commit, push e PR de hoje. Tarefa sem andamento (de antes da
 * v0.14) segue o fluxo de antes.
 */
@Injectable()
export class ExecucaoService implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger('Processo');
  private ponte: PonteSessoes | null = null;

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly processo: ProcessoService,
    private readonly tarefas: TarefasService,
    private readonly git: GitService,
    private readonly porta: PortaGithubService,
  ) {}

  definirPonte(p: PonteSessoes): void {
    this.ponte = p;
    this.porta.definirPonte(p);
  }

  /** "Tentar de novo" (rota do git) publica pela porta e atualiza o passo `publicar` do processo. */
  onModuleInit(): void {
    this.git.definirRepublicar((tarefa) => this.tentarDeNovo(tarefa));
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

  /** Condição `quando` do passo pela tarefa (complexidade e tipo). */
  private roda(tarefaId: string, passo: PassoProcesso): { roda: true } | { roda: false; motivo: string } {
    const { tarefa } = this.tarefas.obter(this.projetoDe(tarefaId), tarefaId);
    return etapaRoda(passo, { complexidade: tarefa.complexidade, tipo: tarefa.tipo, arquivos: [] });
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
   * Depois de reiniciar: a equipe que entregou sem pergunta e não teve a vez fechada (o app fechou no meio)
   * termina o passo agora e o processo segue. Nenhuma sessão está viva neste momento.
   */
  async onApplicationBootstrap(): Promise<void> {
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
   * antes) e começa o primeiro passo que roda. Nesta versão ele precisa ser o passo `equipe`, que quem chamou
   * roda em seguida; outro passo no começo recusa (409) sem iniciar nada.
   */
  async comecar(projetoId: string, tarefaId: string): Promise<void> {
    const a = await this.processo.recongelar(projetoId, tarefaId);
    const primeiro = this.proximoDepois(tarefaId, a, -1);
    this.pularAte(tarefaId, a, -1, primeiro);
    if (!primeiro) return;
    if (primeiro.quem !== 'equipe') {
      this.processo.marcar(tarefaId, primeiro.id, { estado: 'falhou', aviso: AVISO_NAO_SUPORTADO, terminadoEm: new Date().toISOString() });
      throw new ConflictException({ mensagem: `O processo desta tarefa começa pelo passo "${primeiro.nome}", que esta versão do Bayeux ainda não executa.` });
    }
    this.iniciarPasso(tarefaId, primeiro.id, 'rodando');
  }

  private iniciarPasso(tarefaId: string, passoId: string, estado: 'rodando' | 'aguardando-usuario'): void {
    const a = this.processo.andamento(tarefaId)!;
    const atual = this.estadoDe(a, passoId);
    this.processo.marcar(tarefaId, passoId, { estado, rodadas: atual.rodadas + 1, iniciadoEm: new Date().toISOString(), terminadoEm: null, aviso: null });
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
    const a = this.processo.andamento(tarefaId);
    if (!a) return;
    // Só o passo da vez termina (o fim da equipe pode chegar depois de o usuário já ter aprovado).
    if (!ESTADOS_NA_VEZ.includes(this.estadoDe(a, passoId).estado)) return;
    this.processo.marcar(tarefaId, passoId, { estado: resultado, terminadoEm: new Date().toISOString(), aviso: aviso ?? null });
    if (resultado === 'falhou') return;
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

  private async comecarPasso(tarefaId: string, passo: PassoProcesso): Promise<void> {
    const projetoId = this.projetoDe(tarefaId);
    if (passo.quem === 'equipe') {
      // A equipe só volta por um pedido de ajustes (`voltarParaEquipe`); daqui para a frente não há como acordá-la.
      return this.naoSuportado(projetoId, tarefaId, passo);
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

  /** Passos `agente` e os outros `bayeux` chegam na Task 6: por ora a tarefa espera o usuário com o aviso. */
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
  async tentarDeNovo(tarefa: Tarefa): Promise<GitTarefa[]> {
    const a = this.processo.andamento(tarefa.id);
    const publicacoes = a ? a.processo.passos.filter((p) => p.acao === 'publicar') : [];
    const falhou = a ? [...publicacoes].reverse().find((p) => this.estadoDe(a, p.id).estado === 'falhou') : undefined;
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
