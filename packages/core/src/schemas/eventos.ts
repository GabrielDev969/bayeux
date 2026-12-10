import { z } from 'zod';
import { Projeto } from './projeto.js';

export const StatusDaemon = z.enum(['iniciando', 'pronto', 'erro']);
export type StatusDaemon = z.infer<typeof StatusDaemon>;

export const Evento = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('projeto.aberto'), projeto: Projeto }),
  z.object({ tipo: z.literal('projeto.atualizado'), projeto: Projeto }),
  z.object({ tipo: z.literal('projeto.removido'), id: z.uuid() }),
  z.object({ tipo: z.literal('daemon.status'), status: StatusDaemon, versao: z.string() }),
]);
export type Evento = z.infer<typeof Evento>;

/** Prefixo do subprotocolo WebSocket que carrega o token: `bayeux.<token>`. */
export const PREFIXO_SUBPROTOCOLO = 'bayeux.';
