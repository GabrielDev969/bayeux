import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  ConfigNotificacoes,
  PRIORIDADE_DO_EVENTO,
  codigoDaTarefa,
  type CanalNotificacao,
  type Evento,
  type Notificacao,
  type Prioridade,
  type ResultadoTesteNotificacao,
  type SalvarNotificacoes,
} from '@bayeux/core';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { BANCO, type Banco } from '../banco/banco';
import { configuracoes, tarefas } from '../banco/schema';
import { COFRE, SEGREDO, type Cofre } from '../contas/cofre';
import { EventosService } from '../eventos/eventos.service';
import { linhasGit } from '../git/linha';

const CHAVE = 'notificacoes';
const TEMPO_LIMITE_MS = 15_000;

/** Ordem das prioridades: um canal com mínimo "normal" recebe alta e normal. */
const PESO: Record<Prioridade, number> = { baixa: 0, normal: 1, alta: 2 };
/** Prioridade do ntfy (1 a 5): alta = 4, normal = 3 (padrão), baixa = 2. */
export const PRIORIDADE_NTFY: Record<Prioridade, number> = { alta: 4, normal: 3, baixa: 2 };

const Guardado = z.object({
  telegram: z
    .object({
      ativo: z.boolean().default(false),
      chatId: z.string().nullable().default(null),
      prioridadeMinima: z.enum(['alta', 'normal', 'baixa']).default('normal'),
    })
    .default({ ativo: false, chatId: null, prioridadeMinima: 'normal' }),
  ntfy: z
    .object({
      ativo: z.boolean().default(false),
      servidor: z.string().default('https://ntfy.sh'),
      topico: z.string().nullable().default(null),
      prioridadeMinima: z.enum(['alta', 'normal', 'baixa']).default('normal'),
    })
    .default({ ativo: false, servidor: 'https://ntfy.sh', topico: null, prioridadeMinima: 'normal' }),
  ci: z.object({ resumirFalha: z.boolean().default(false) }).default({ resumirFalha: false }),
});
type Guardado = z.infer<typeof Guardado>;

export function passaDoMinimo(prioridade: Prioridade, minima: Prioridade): boolean {
  return PESO[prioridade] >= PESO[minima];
}

function curto(texto: string, max = 140): string {
  const limpo = texto.replace(/\s+/g, ' ').trim();
  return limpo.length > max ? `${limpo.slice(0, max - 1)}…` : limpo;
}

/**
 * Notificações para o celular (v0.9): Telegram e ntfy, além das do sistema (no desktop). Segue as
 * prioridades da especificação. O texto leva só o código, o título e o evento, nunca código ou diff.
 */
@Injectable()
export class NotificacoesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Notificações');
  private parar: (() => void) | null = null;
  /** Tarefas cuja próxima ida para Falhou veio do CI (o texto da notificação muda). */
  private readonly falhasDeCi = new Map<string, string>();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    @Inject(COFRE) private readonly cofre: Cofre,
    private readonly eventos: EventosService,
  ) {}

  onModuleInit(): void {
    this.parar = this.eventos.ouvir((e) => this.aoEvento(e));
  }

  onModuleDestroy(): void {
    this.parar?.();
  }

  // ── configuração ────────────────────────────────────────────────────────

  private lerGuardado(): Guardado {
    const linha = this.banco.select().from(configuracoes).where(eq(configuracoes.chave, CHAVE)).get();
    if (!linha) return Guardado.parse({});
    try {
      return Guardado.parse(JSON.parse(linha.valor));
    } catch {
      return Guardado.parse({});
    }
  }

  async obter(): Promise<ConfigNotificacoes> {
    const g = this.lerGuardado();
    const [tokenTelegram, tokenNtfy] = await Promise.all([this.cofre.ler(SEGREDO.telegram), this.cofre.ler(SEGREDO.ntfy)]);
    return ConfigNotificacoes.parse({
      telegram: { ...g.telegram, temToken: !!tokenTelegram },
      ntfy: { ...g.ntfy, temToken: !!tokenNtfy },
      ci: g.ci,
    });
  }

  /** Resumir falha do CI com um agente barato (opção das Configurações). */
  resumirFalhaDeCi(): boolean {
    return this.lerGuardado().ci.resumirFalha;
  }

  async salvar(mudanca: SalvarNotificacoes): Promise<ConfigNotificacoes> {
    const g = this.lerGuardado();
    const { token: tokenTelegram, ...telegram } = mudanca.telegram ?? {};
    const { token: tokenNtfy, ...ntfy } = mudanca.ntfy ?? {};
    if (tokenTelegram !== undefined) {
      if (tokenTelegram === null) await this.cofre.apagar(SEGREDO.telegram);
      else await this.cofre.guardar(SEGREDO.telegram, tokenTelegram);
    }
    if (tokenNtfy !== undefined) {
      if (tokenNtfy === null) await this.cofre.apagar(SEGREDO.ntfy);
      else await this.cofre.guardar(SEGREDO.ntfy, tokenNtfy);
    }
    const novo: Guardado = {
      telegram: { ...g.telegram, ...telegram },
      ntfy: { ...g.ntfy, ...ntfy, servidor: (ntfy.servidor ?? g.ntfy.servidor).replace(/\/+$/, '') },
      ci: { ...g.ci, ...(mudanca.ci ?? {}) },
    };
    const valor = JSON.stringify(novo);
    this.banco
      .insert(configuracoes)
      .values({ chave: CHAVE, valor })
      .onConflictDoUpdate({ target: configuracoes.chave, set: { valor } })
      .run();
    return this.obter();
  }

  async testar(canal: CanalNotificacao): Promise<ResultadoTesteNotificacao> {
    const n: Notificacao = { evento: 'teste', prioridade: 'normal', titulo: 'Bayeux · teste', corpo: 'As notificações deste canal estão funcionando.' };
    try {
      await (canal === 'telegram' ? this.enviarTelegram(n, true) : this.enviarNtfy(n, true));
      return { ok: true, mensagem: 'Enviada. Confira no celular.' };
    } catch (erro) {
      return { ok: false, mensagem: (erro as Error).message };
    }
  }

  // ── envio ───────────────────────────────────────────────────────────────

  /** Emite `notificacao` (o desktop mostra as de PR e CI) e manda aos canais ligados, sem travar quem chamou. */
  notificar(n: Notificacao): void {
    this.eventos.emitir({ tipo: 'notificacao', notificacao: n });
    void this.enviarAosCanais(n);
  }

  /** Para os testes esperarem os envios. */
  private envios: Promise<unknown>[] = [];
  async aguardarEnvios(): Promise<void> {
    while (this.envios.length) await Promise.allSettled(this.envios.splice(0));
  }

  private enviarAosCanais(n: Notificacao): Promise<void> {
    const envio = (async () => {
      const g = this.lerGuardado();
      const tarefas: Promise<void>[] = [];
      if (g.telegram.ativo && passaDoMinimo(n.prioridade, g.telegram.prioridadeMinima)) tarefas.push(this.enviarTelegram(n, false));
      if (g.ntfy.ativo && passaDoMinimo(n.prioridade, g.ntfy.prioridadeMinima)) tarefas.push(this.enviarNtfy(n, false));
      for (const r of await Promise.allSettled(tarefas)) {
        if (r.status === 'rejected') this.logger.warn(`Notificação não enviada: ${(r.reason as Error).message}`);
      }
    })();
    this.envios.push(envio);
    return envio;
  }

  private async enviarTelegram(n: Notificacao, teste: boolean): Promise<void> {
    const g = this.lerGuardado().telegram;
    const token = await this.cofre.ler(SEGREDO.telegram);
    if (!token || !g.chatId) throw new Error('Informe o token do bot e o chat do Telegram.');
    if (!teste && !g.ativo) return;
    const base = (process.env.BAYEUX_TELEGRAM_API || 'https://api.telegram.org').replace(/\/+$/, '');
    const r = await fetch(`${base}/bot${token}/sendMessage`, {
      method: 'POST',
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: g.chatId,
        text: [n.titulo, n.corpo, n.url].filter(Boolean).join('\n'),
        disable_notification: n.prioridade === 'baixa',
        link_preview_options: { is_disabled: true },
      }),
    });
    if (!r.ok) {
      const j = (await r.json().catch(() => ({}))) as { description?: string };
      throw new Error(`Telegram respondeu ${r.status}${j.description ? `: ${j.description}` : ''}`);
    }
  }

  private async enviarNtfy(n: Notificacao, teste: boolean): Promise<void> {
    const g = this.lerGuardado().ntfy;
    if (!g.topico) throw new Error('Informe o tópico do ntfy.');
    if (!teste && !g.ativo) return;
    const token = await this.cofre.ler(SEGREDO.ntfy);
    // Publicação em JSON na raiz do servidor: título e texto em UTF-8 (cabeçalhos HTTP não aceitam acentos).
    const r = await fetch(g.servidor, {
      method: 'POST',
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        topic: g.topico,
        title: n.titulo,
        message: n.corpo,
        priority: PRIORIDADE_NTFY[n.prioridade],
        tags: [n.evento],
        ...(n.url ? { click: n.url } : {}),
      }),
    });
    if (!r.ok) throw new Error(`ntfy respondeu ${r.status}`);
  }

  // ── eventos do daemon ───────────────────────────────────────────────────

  /** O CI do PR falhou: a próxima ida da tarefa para Falhou vira "CI falhou". */
  marcarFalhaDeCi(tarefaId: string, checks: string): void {
    this.falhasDeCi.set(tarefaId, checks);
  }

  private tarefa(tarefaId: string): { codigo: string; titulo: string } | null {
    const l = this.banco.select({ numero: tarefas.numero, titulo: tarefas.titulo }).from(tarefas).where(eq(tarefas.id, tarefaId)).get();
    return l ? { codigo: codigoDaTarefa(l.numero), titulo: l.titulo } : null;
  }

  /** Último estado visto de cada orquestração (para notificar só as transições). */
  private readonly estadosEquipe = new Map<string, string>();

  private aoEvento(e: Evento): void {
    if (e.tipo === 'orquestracao.atualizada') {
      const o = e.orquestracao;
      const antes = this.estadosEquipe.get(o.tarefaId);
      this.estadosEquipe.set(o.tarefaId, o.estado);
      if (antes === o.estado) return;
      const t = this.tarefa(o.tarefaId);
      if (antes === 'bloqueada' && o.estado === 'rodando') {
        this.notificar({
          evento: 'equipe-liberada',
          prioridade: PRIORIDADE_DO_EVENTO['equipe-liberada'],
          titulo: `${t?.codigo ?? 'Tarefa'} · Liberada`,
          corpo: `A área ficou livre e a equipe começou: ${curto(t?.titulo ?? '')}`,
          projetoId: o.projetoId,
          tarefaId: o.tarefaId,
        });
      } else if (o.estado === 'pausada-limite' && o.retomarEm) {
        const d = new Date(o.retomarEm);
        this.notificar({
          evento: 'equipe-pausada',
          prioridade: PRIORIDADE_DO_EVENTO['equipe-pausada'],
          titulo: `${t?.codigo ?? 'Tarefa'} · Pausada até ${d.getHours()}h${String(d.getMinutes()).padStart(2, '0')}`,
          corpo: `Limite da conta perto do fim; a equipe volta sozinha depois da renovação.`,
          projetoId: o.projetoId,
          tarefaId: o.tarefaId,
        });
      }
      return;
    }
    if (e.tipo === 'sessao.pergunta') {
      const tipo = e.pergunta.conteudo.tipo;
      const oQue = tipo === 'permissao' ? 'pede permissão' : tipo === 'plano' ? 'quer aprovar um plano' : tipo === 'entrega' ? 'entregou para revisão' : 'fez uma pergunta';
      this.notificar({
        evento: 'pergunta',
        prioridade: tipo === 'entrega' ? 'normal' : PRIORIDADE_DO_EVENTO.pergunta,
        titulo: `${e.codigo} · Aguardando você`,
        corpo: `O agente ${oQue}: ${curto(e.titulo)}`,
        projetoId: e.projetoId,
        tarefaId: e.pergunta.tarefaId,
      });
    } else if (e.tipo === 'limites.alerta') {
      this.notificar({
        evento: 'limite',
        prioridade: PRIORIDADE_DO_EVENTO.limite,
        titulo: `Bayeux · ${e.nome}`,
        corpo: `Uso passou de ${e.limiar}% (${e.janela}).`,
      });
    } else if (e.tipo === 'tarefa.status' && e.para === 'falhou') {
      const t = this.tarefa(e.tarefaId);
      const ci = this.falhasDeCi.get(e.tarefaId);
      this.falhasDeCi.delete(e.tarefaId);
      // Tarefa de workspace (v0.12): o PR do repositório cujo CI falhou.
      const linhas = linhasGit(this.banco, e.tarefaId);
      const pr = (linhas.find((l) => l.prUrl && l.ciEstado === 'falhou') ?? linhas.find((l) => l.prUrl))?.prUrl ?? undefined;
      this.notificar({
        evento: ci !== undefined ? 'ci-falhou' : 'falhou',
        prioridade: 'alta',
        titulo: `${t?.codigo ?? 'Tarefa'} · ${ci !== undefined ? 'CI falhou' : 'Falhou'}`,
        corpo: ci
          ? `${curto(t?.titulo ?? '')} — ${curto(ci, 100)}`
          : e.motivo
            ? `${curto(t?.titulo ?? '')} — ${curto(e.motivo, 100)}`
            : curto(t?.titulo ?? 'O agente parou com erro.'),
        projetoId: e.projetoId,
        tarefaId: e.tarefaId,
        ...(ci !== undefined && pr ? { url: pr } : {}),
      });
    } else if (e.tipo === 'tarefa.status' && e.para === 'pronto') {
      // Com PR, a notificação é a de "PR aberto" (mandada pela publicação).
      if (linhasGit(this.banco, e.tarefaId).some((l) => l.prNumero)) return;
      const t = this.tarefa(e.tarefaId);
      this.notificar({
        evento: 'pronto',
        prioridade: PRIORIDADE_DO_EVENTO.pronto,
        titulo: `${t?.codigo ?? 'Tarefa'} · Pronto`,
        corpo: curto(t?.titulo ?? ''),
        projetoId: e.projetoId,
        tarefaId: e.tarefaId,
      });
    }
  }
}
