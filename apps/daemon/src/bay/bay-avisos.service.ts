import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../banco/banco';
import { projetos } from '../banco/schema';
import { ConfiguracoesService } from '../configuracoes/configuracoes.service';
import { EventosService } from '../eventos/eventos.service';
import { avisoDoEvento, emSilencio } from './avisos';
import { BayService } from './bay.service';

/** O mesmo aviso (evento e tarefa) dentro desta janela vira um só. */
export const JANELA_REPETIDO_MS = 60_000;

/**
 * Avisos do Bay (v0.11, D-019): ouve os eventos do daemon (pergunta do agente, entrega, falha, PR e CI) e
 * põe na conversa do Bay um aviso montado aqui, sem IA. As telas falam o aviso quando `falar` (avisos falados
 * ligados, categoria ligada, fora do horário de silêncio); a notificação do sistema continua saindo.
 */
@Injectable()
export class BayAvisosService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('BayAvisos');
  private readonly vistos = new Map<string, number>();
  private parar: (() => void) | null = null;

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly eventos: EventosService,
    private readonly configuracoes: ConfiguracoesService,
    private readonly bay: BayService,
  ) {}

  onModuleInit(): void {
    this.parar = this.eventos.ouvir((e) => {
      if (e.tipo !== 'sessao.pergunta' && e.tipo !== 'notificacao') return;
      this.tratar(e).catch((erro: unknown) => this.logger.warn(`Aviso do Bay não saiu: ${(erro as Error).message}`));
    });
  }

  onModuleDestroy(): void {
    this.parar?.();
  }

  private async tratar(e: Parameters<Parameters<EventosService['ouvir']>[0]>[0], agora = new Date()): Promise<void> {
    const c = this.configuracoes.obter();
    const aviso = avisoDoEvento(e, c.bayNome, (id) => this.banco.select({ nome: projetos.nome }).from(projetos).where(eq(projetos.id, id)).get()?.nome);
    if (!aviso || !c.bayAvisos.includes(aviso.categoria)) return;
    const antes = this.vistos.get(aviso.chave);
    if (antes !== undefined && agora.getTime() - antes < JANELA_REPETIDO_MS) return;
    this.vistos.set(aviso.chave, agora.getTime());
    for (const [k, t] of this.vistos) if (agora.getTime() - t > JANELA_REPETIDO_MS) this.vistos.delete(k);
    await this.bay.avisar(aviso, c.bayAvisosFalados && !emSilencio(c.baySilencio, agora));
  }
}
