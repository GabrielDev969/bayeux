import { z } from 'zod';
import { Alterados, EstadoIndexacao } from './grafo.js';
import { Projeto } from './projeto.js';

export const StatusDaemon = z.enum(['iniciando', 'pronto', 'erro']);
export type StatusDaemon = z.infer<typeof StatusDaemon>;

export const Evento = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('projeto.aberto'), projeto: Projeto }),
  z.object({ tipo: z.literal('projeto.atualizado'), projeto: Projeto }),
  z.object({ tipo: z.literal('projeto.removido'), id: z.uuid() }),
  z.object({ tipo: z.literal('daemon.status'), status: StatusDaemon, versao: z.string() }),
  z.object({ tipo: z.literal('grafo.indexacao.iniciada'), projetoId: z.uuid(), completo: z.boolean() }),
  z.object({
    tipo: z.literal('grafo.indexacao.progresso'),
    projetoId: z.uuid(),
    processados: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  }),
  z.object({
    tipo: z.literal('grafo.indexacao.concluida'),
    projetoId: z.uuid(),
    estado: EstadoIndexacao,
    alterados: Alterados,
  }),
  z.object({ tipo: z.literal('grafo.indexacao.falhou'), projetoId: z.uuid(), mensagem: z.string() }),
  /** Arquivos mudaram no disco: os nós ficam marcados até a reindexação terminar. */
  z.object({ tipo: z.literal('grafo.nos.desatualizados'), projetoId: z.uuid(), ids: z.array(z.string()) }),
  /** Resultado de uma reindexação: só os nós que mudaram. */
  z.object({ tipo: z.literal('grafo.nos.atualizados'), projetoId: z.uuid(), alterados: Alterados }),
  /** Instruções para IA geradas, salvas ou trazidas para a fonte. */
  z.object({ tipo: z.literal('instrucoes.atualizadas'), projetoId: z.uuid(), caminhos: z.array(z.string()) }),
]);
export type Evento = z.infer<typeof Evento>;

/** Prefixo do subprotocolo WebSocket que carrega o token: `bayeux.<token>`. */
export const PREFIXO_SUBPROTOCOLO = 'bayeux.';
