import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Complexidade,
  ROTULO_TIPO_TAREFA,
  estimarTarefa,
  fracaoPorUsd,
  janelaMaisPerto,
  limiaresCruzados,
  projecao,
  ritmo,
  type AgrupamentoUso,
  type ConsultaUso,
  type EstimativaTarefa,
  type EtapaUso,
  type JanelaLimite,
  type JanelaPainel,
  type LimitesConta,
  type OrigemLimite,
  type RespostaLimites,
  type RespostaUso,
} from '@bayeux/core';
import type { AIProvider, UsoModelo } from '@bayeux/providers';
import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { PROVEDOR } from '../agentes/provedor';
import { BANCO, type Banco } from '../banco/banco';
import {
  alertasLimites,
  amostrasLimites,
  projetos,
  registrosUso,
  sessoes,
  tarefas,
} from '../banco/schema';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { ContasService } from '../contas/contas.service';
import { EventosService } from '../eventos/eventos.service';

/** A quem pertence um uso (todos opcionais, menos a conta). */
export interface DonoUso {
  contaId: string;
  projetoId?: string | null;
  tarefaId?: string | null;
  sessaoId?: string | null;
  tipoTarefa?: string | null;
  complexidade?: string | null;
  esforco?: string | null;
  /** Agente da equipe (v0.10). */
  agente?: string | null;
}

const HORA = 3_600_000;
const DIA = 24 * HORA;

/** Duas amostras iguais da mesma janela dentro deste intervalo viram uma só. */
const AMOSTRA_REPETIDA_MS = 60_000;

/** Divide `total` pelos pesos, mantendo a soma exata (o resto vai para o maior peso). */
export function dividir(total: number, pesos: [string, number][], inteiro: boolean): number[] {
  const soma = pesos.reduce((a, [, p]) => a + p, 0);
  if (soma <= 0) return pesos.map((_, i) => (i === 0 ? total : 0));
  const partes = pesos.map(([, p]) =>
    inteiro ? Math.floor((total * p) / soma) : (total * p) / soma,
  );
  const resto = total - partes.reduce((a, b) => a + b, 0);
  const maior = pesos.reduce((m, [, p], i) => (p > pesos[m]![1] ? i : m), 0);
  partes[maior] = partes[maior]! + resto;
  return partes;
}

/**
 * Registro local de uso e limites das contas (v0.6): grava tokens e custo por etapa, guarda as amostras
 * de limite que o provedor informa, avisa ao passar de 80% e 95% e monta o painel de limites.
 */
@Injectable()
export class UsoService {
  private readonly logger = new Logger('Uso');

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    @Inject(PROVEDOR) private readonly provedor: AIProvider,
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
    private readonly eventos: EventosService,
    private readonly contas: ContasService,
  ) {}

  // ── Registro ────────────────────────────────────────────────────────────────

  /**
   * Uso de uma vez do agente: cada modelo é dividido entre as etapas pelos pesos das respostas
   * (sem pesos, tudo vai para `etapaPadrao`). Devolve os ids gravados (para marcar o resultado depois).
   */
  registrarVez(
    dono: DonoUso,
    usos: UsoModelo[],
    pesos: Map<EtapaUso, number>,
    etapaPadrao: EtapaUso,
  ): string[] {
    const etapas: [string, number][] = [...pesos.entries()].filter(([, p]) => p > 0);
    if (etapas.length === 0) etapas.push([etapaPadrao, 1]);
    const ids: string[] = [];
    const agora = new Date().toISOString();
    for (const u of usos) {
      const entrada = dividir(u.tokensEntrada, etapas, true);
      const saida = dividir(u.tokensSaida, etapas, true);
      const lido = dividir(u.tokensCacheLido, etapas, true);
      const criado = dividir(u.tokensCacheCriado, etapas, true);
      const usd = dividir(u.usd, etapas, false);
      etapas.forEach(([etapa], i) => {
        const id = randomUUID();
        ids.push(id);
        this.banco
          .insert(registrosUso)
          .values({
            id,
            ...this.colunasDono(dono),
            etapa,
            modelo: u.modelo,
            tokensEntrada: entrada[i]!,
            tokensSaida: saida[i]!,
            tokensCacheLido: lido[i]!,
            tokensCacheCriado: criado[i]!,
            custoUsd: usd[i]!,
            estimado: u.estimado,
            criadoEm: agora,
          })
          .run();
      });
    }
    return ids;
  }

  /** Uso fora de uma conversa (resumos do grafo, "Atualizar agora"). */
  registrarAvulso(
    dono: DonoUso,
    etapa: EtapaUso,
    usos: UsoModelo[],
    resultado: string | null = 'sucesso',
  ): void {
    const ids = this.registrarVez(dono, usos, new Map(), etapa);
    this.marcarResultado(ids, resultado);
  }

  marcarResultado(ids: string[], resultado: string | null): void {
    if (!ids.length || !resultado) return;
    this.banco.update(registrosUso).set({ resultado }).where(inArray(registrosUso.id, ids)).run();
  }

  private colunasDono(d: DonoUso) {
    return {
      contaId: d.contaId,
      projetoId: d.projetoId ?? null,
      tarefaId: d.tarefaId ?? null,
      sessaoId: d.sessaoId ?? null,
      tipoTarefa: d.tipoTarefa ?? null,
      complexidade: d.complexidade ?? null,
      esforco: d.esforco ?? null,
      agente: d.agente ?? null,
    };
  }

  // ── Limites ─────────────────────────────────────────────────────────────────

  /** Guarda as janelas informadas, avisa ao cruzar 80% e 95% (uma vez por ciclo) e atualiza o painel. */
  registrarLimites(contaId: string, janelas: JanelaLimite[], origem: OrigemLimite): void {
    if (!janelas.length || !this.contas.existe(contaId)) return;
    const agora = new Date();
    for (const j of janelas) {
      const anterior = this.ultimaAmostra(contaId, j.janela);
      const repetida =
        anterior &&
        anterior.utilizacao === j.utilizacao &&
        anterior.renovaEm === j.renovaEm &&
        agora.getTime() - Date.parse(anterior.vistoEm) < AMOSTRA_REPETIDA_MS;
      if (!repetida) {
        this.banco
          .insert(amostrasLimites)
          .values({
            contaId,
            janela: j.janela,
            utilizacao: j.utilizacao,
            renovaEm: j.renovaEm,
            status: j.status,
            origem,
            vistoEm: agora.toISOString(),
          })
          .run();
      }
      // No mesmo ciclo, compara com a amostra anterior; ciclo novo começa do zero.
      const mesmoCiclo = anterior && anterior.renovaEm === j.renovaEm ? anterior.utilizacao : null;
      for (const limiar of limiaresCruzados(mesmoCiclo, j.utilizacao))
        this.alertar(contaId, j, limiar);
    }
    this.eventos.emitir({ tipo: 'limites.atualizados', limites: this.limitesDaConta(contaId) });
  }

  private alertar(contaId: string, j: JanelaLimite, limiar: number): void {
    const r = this.banco
      .insert(alertasLimites)
      .values({
        contaId,
        janela: j.janela,
        renovaEm: j.renovaEm ?? '',
        limiar,
        criadoEm: new Date().toISOString(),
      })
      .onConflictDoNothing()
      .run();
    if (r.changes === 0) return;
    this.eventos.emitir({
      tipo: 'limites.alerta',
      contaId,
      nome: this.contas.obter(contaId).nome,
      janela: j.janela,
      limiar,
      utilizacao: j.utilizacao,
      renovaEm: j.renovaEm,
    });
  }

  private ultimaAmostra(contaId: string, janela: string) {
    return this.banco
      .select()
      .from(amostrasLimites)
      .where(and(eq(amostrasLimites.contaId, contaId), eq(amostrasLimites.janela, janela)))
      .orderBy(desc(amostrasLimites.id))
      .limit(1)
      .get();
  }

  /** Painel: a última amostra de cada janela de cada conta, com ritmo, projeção e custo recente. */
  limites(): RespostaLimites {
    return { contas: this.contas.listar().contas.map((c) => this.limitesDaConta(c.id)) };
  }

  limitesDaConta(contaId: string): LimitesConta {
    const conta = this.contas.obter(contaId);
    const agora = Date.now();
    // Última amostra de cada janela (o id cresce com o tempo).
    const ultimas = this.banco
      .select()
      .from(amostrasLimites)
      .where(
        and(
          eq(amostrasLimites.contaId, contaId),
          sql`${amostrasLimites.id} in (select max(id) from amostras_limites where conta_id = ${contaId} group by janela)`,
        ),
      )
      .all();
    const janelas: JanelaPainel[] = ultimas
      .map((a) => {
        // Janela já renovada: o uso voltou a zero até a próxima amostra.
        const renovou = a.renovaEm !== null && Date.parse(a.renovaEm) <= agora;
        const base = {
          janela: a.janela,
          utilizacao: renovou ? 0 : a.utilizacao,
          renovaEm: renovou ? null : a.renovaEm,
          status: a.status,
        };
        return {
          ...base,
          origem: a.origem as OrigemLimite,
          vistoEm: a.vistoEm,
          ritmo: ritmo(base, agora),
          projecao: projecao(base, agora),
        };
      })
      .sort((a, b) => ordemJanela(a.janela) - ordemJanela(b.janela));
    return {
      contaId,
      nome: conta.nome,
      tipo: conta.tipo,
      janelas,
      temLimites: conta.tipo !== 'anthropic-api',
      custo5h: this.custoDesde(contaId, agora - 5 * HORA),
      custo7d: this.custoDesde(contaId, agora - 7 * DIA),
    };
  }

  private custoDesde(contaId: string, desde: number, ate = Date.now()): number {
    const r = this.banco
      .select({ total: sql<number>`coalesce(sum(${registrosUso.custoUsd}), 0)` })
      .from(registrosUso)
      .where(
        and(
          eq(registrosUso.contaId, contaId),
          gte(registrosUso.criadoEm, new Date(desde).toISOString()),
          lte(registrosUso.criadoEm, new Date(ate).toISOString()),
        ),
      )
      .get();
    return r?.total ?? 0;
  }

  /** "Atualizar agora": chamada mínima na conta, só para ler os limites. */
  async atualizarAgora(contaId: string): Promise<LimitesConta> {
    if (!this.contas.existe(contaId))
      throw new NotFoundException({ mensagem: 'Conta não encontrada.' });
    let r;
    try {
      r = await this.provedor.verificarLimites({
        cwd: this.opcoes.dirBase,
        ambiente: await this.contas.ambiente(contaId),
      });
    } catch (erro) {
      throw new ConflictException({
        mensagem: `Não deu para ler os limites: ${(erro as Error).message}`,
      });
    }
    this.registrarAvulso({ contaId }, 'verificacao-limites', r.uso);
    if (r.janelas.length) this.registrarLimites(contaId, r.janelas, 'verificacao');
    else
      this.eventos.emitir({ tipo: 'limites.atualizados', limites: this.limitesDaConta(contaId) });
    if (!r.janelas.length && !r.semLimites) {
      this.logger.warn(`A conta ${contaId} não informou limites na verificação.`);
    }
    return this.limitesDaConta(contaId);
  }

  // ── Consumo ─────────────────────────────────────────────────────────────────

  consumo(c: ConsultaUso): RespostaUso {
    const desde = new Date(Date.now() - c.dias * DIA).toISOString();
    const chave = colunaDoAgrupamento(c.agrupar);
    const linhas = this.banco
      .select({
        chave: chave,
        custo: sql<number>`coalesce(sum(${registrosUso.custoUsd}), 0)`,
        tokens: sql<number>`coalesce(sum(${registrosUso.tokensEntrada} + ${registrosUso.tokensSaida} + ${registrosUso.tokensCacheLido} + ${registrosUso.tokensCacheCriado}), 0)`,
        estimado: sql<number>`max(${registrosUso.estimado})`,
      })
      .from(registrosUso)
      .where(
        and(
          gte(registrosUso.criadoEm, desde),
          c.contaId ? eq(registrosUso.contaId, c.contaId) : undefined,
        ),
      )
      .groupBy(chave)
      .all();
    const nomes = c.agrupar === 'projeto' ? this.nomesDeProjetos() : new Map<string, string>();
    const grupos = linhas
      .map((l) => {
        const k = l.chave ?? 'sem';
        return {
          chave: k,
          rotulo: rotuloDoGrupo(c.agrupar, k, nomes),
          custoUsd: l.custo,
          tokens: l.tokens,
          estimado: l.estimado === 1,
        };
      })
      .sort((a, b) =>
        c.agrupar === 'dia' ? a.chave.localeCompare(b.chave) : b.custoUsd - a.custoUsd,
      );
    return {
      dias: c.dias,
      agrupar: c.agrupar,
      grupos,
      total: {
        custoUsd: grupos.reduce((a, g) => a + g.custoUsd, 0),
        tokens: grupos.reduce((a, g) => a + g.tokens, 0),
        estimado: grupos.some((g) => g.estimado),
      },
    };
  }

  private nomesDeProjetos(): Map<string, string> {
    return new Map(
      this.banco
        .select({ id: projetos.id, nome: projetos.nome })
        .from(projetos)
        .all()
        .map((p) => [p.id, p.nome]),
    );
  }

  // ── Estimativa ──────────────────────────────────────────────────────────────

  /** Custo provável da tarefa e se o limite da conta dela provavelmente basta. */
  estimativa(projetoId: string, tarefaId: string, contaId: string): EstimativaTarefa {
    const tarefa = this.banco
      .select()
      .from(tarefas)
      .where(and(eq(tarefas.id, tarefaId), eq(tarefas.projetoId, projetoId)))
      .get();
    if (!tarefa) throw new NotFoundException({ mensagem: 'Tarefa não encontrada.' });
    const complexidade = Complexidade.parse(tarefa.complexidade);

    // Custo total das tarefas que chegaram em Pronto com a mesma complexidade (de qualquer conta).
    const historico = this.banco
      .select({ custo: sql<number>`sum(${registrosUso.custoUsd})` })
      .from(registrosUso)
      .innerJoin(tarefas, eq(tarefas.id, registrosUso.tarefaId))
      .where(and(eq(tarefas.complexidade, complexidade), eq(tarefas.status, 'pronto')))
      .groupBy(registrosUso.tarefaId)
      .all()
      .map((l) => l.custo)
      .filter((c) => c > 0);

    const janela = janelaMaisPerto(this.limitesDaConta(contaId).janelas);
    return estimarTarefa({
      complexidade,
      historico,
      janela,
      fracaoPorUsd: janela ? this.fracaoPorUsdDaConta(contaId, janela.janela) : null,
    });
  }

  /**
   * Quanto da janela cada dólar consumiu na conta: amostras do mesmo ciclo nos últimos 7 dias,
   * cada uma com o custo registrado até o momento dela.
   */
  private fracaoPorUsdDaConta(contaId: string, janela: string): number | null {
    const desde = new Date(Date.now() - 7 * DIA).toISOString();
    const amostras = this.banco
      .select()
      .from(amostrasLimites)
      .where(
        and(
          eq(amostrasLimites.contaId, contaId),
          eq(amostrasLimites.janela, janela),
          gte(amostrasLimites.vistoEm, desde),
        ),
      )
      .orderBy(amostrasLimites.id)
      .all();
    const porCiclo = new Map<string, { utilizacao: number; custo: number }[]>();
    for (const a of amostras) {
      const ciclo = a.renovaEm ?? '';
      const lista = porCiclo.get(ciclo) ?? [];
      lista.push({
        utilizacao: a.utilizacao,
        custo: this.custoDesde(contaId, 0, Date.parse(a.vistoEm)),
      });
      porCiclo.set(ciclo, lista);
    }
    let du = 0;
    let dc = 0;
    for (const pontos of porCiclo.values()) {
      const f = fracaoPorUsd(pontos);
      if (f === null) continue;
      const custo = pontos.at(-1)!.custo - pontos[0]!.custo;
      du += f * custo;
      dc += custo;
    }
    return dc > 0 ? du / dc : null;
  }

  // ── Conversas ───────────────────────────────────────────────────────────────

  /** Custo total de uma sessão pelo registro (conferência nos testes). */
  custoDaSessao(sessaoId: string): number {
    return (
      this.banco
        .select({ total: sql<number>`coalesce(sum(${registrosUso.custoUsd}), 0)` })
        .from(registrosUso)
        .where(eq(registrosUso.sessaoId, sessaoId))
        .get()?.total ?? 0
    );
  }

  /** Para validar o `contaId` vindo da interface. */
  exigirConta(contaId: string | undefined): void {
    if (contaId && !this.contas.existe(contaId))
      throw new BadRequestException({ mensagem: 'Conta não encontrada.' });
  }

  /** Conta da conversa (se houver) ou a que a tarefa usaria. */
  contaDaTarefa(projetoId: string, tarefaId: string): string {
    const s = this.banco
      .select({ contaId: sessoes.contaId })
      .from(sessoes)
      .where(eq(sessoes.tarefaId, tarefaId))
      .get();
    if (s) return s.contaId;
    const t = this.banco
      .select({ contaId: tarefas.contaId })
      .from(tarefas)
      .where(eq(tarefas.id, tarefaId))
      .get();
    const p = this.banco
      .select({ contaId: projetos.contaId })
      .from(projetos)
      .where(eq(projetos.id, projetoId))
      .get();
    return this.contas.resolver(null, t?.contaId ?? null, p?.contaId ?? null);
  }
}

function ordemJanela(janela: string): number {
  const ordem = ['five_hour', 'seven_day', 'seven_day_sonnet', 'seven_day_opus'];
  const i = ordem.indexOf(janela);
  return i === -1 ? ordem.length : i;
}

function colunaDoAgrupamento(a: AgrupamentoUso) {
  switch (a) {
    case 'projeto':
      return registrosUso.projetoId;
    case 'modelo':
      return registrosUso.modelo;
    case 'tipo':
      return registrosUso.tipoTarefa;
    case 'etapa':
      return registrosUso.etapa;
    case 'agente':
      return registrosUso.agente;
    case 'dia':
      // Dia local do daemon (o mesmo relógio do usuário).
      return sql<string>`date(${registrosUso.criadoEm}, 'localtime')`;
  }
}

const ROTULO_ETAPA: Record<string, string> = {
  estudo: 'Estudo',
  execucao: 'Execução',
  revisao: 'Revisão',
  testes: 'Testes',
  conversa: 'Conversa',
  'resumo-grafo': 'Resumos do grafo',
  'verificacao-limites': 'Verificação de limites',
  'pacote-docs': 'Pacotes de documentação',
  ci: 'Resumo de falhas do CI',
  seguranca: 'Segurança',
  'item-biblioteca': 'Itens da biblioteca com IA',
  importacao: 'Importação de skills e regras',
  assistente: 'Montar com IA',
  bay: 'Bay',
  'bay-confirmacao': 'Bay: confirmação',
};

function rotuloDoGrupo(a: AgrupamentoUso, chave: string, nomes: Map<string, string>): string {
  if (chave === 'sem')
    return a === 'projeto' ? 'Sem projeto' : a === 'tipo' ? 'Fora de tarefas' : a === 'agente' ? 'Agente único' : '—';
  if (a === 'projeto') return nomes.get(chave) ?? 'Projeto removido';
  if (a === 'etapa') return ROTULO_ETAPA[chave] ?? chave;
  if (a === 'tipo') return ROTULO_TIPO_TAREFA[chave as keyof typeof ROTULO_TIPO_TAREFA] ?? chave;
  return chave;
}
