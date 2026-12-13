import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { PREFIXO_SUBPROTOCOLO, type Evento } from '@bayeux/core';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { tokenValido } from '../auth/token';
import { OPCOES_DAEMON, VERSAO, type OpcoesDaemon } from '../config';

export const ROTA_EVENTOS = '/eventos';

/**
 * Eventos ao vivo pelo WebSocket `/eventos`.
 * O navegador não envia cabeçalhos no WebSocket, então o token vai no subprotocolo `bayeux.<token>`.
 */
@Injectable()
export class EventosService implements OnApplicationShutdown {
  private readonly logger = new Logger('Eventos');
  private readonly wss = new WebSocketServer({
    noServer: true,
    handleProtocols: (protocolos) => [...protocolos].find((p) => p.startsWith(PREFIXO_SUBPROTOCOLO)) ?? false,
  });

  constructor(@Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon) {}

  /** Outros WebSockets do daemon (ex.: o terminal do login), pelo começo do caminho. */
  private readonly rotas = new Map<string, (req: IncomingMessage, socket: Duplex, cabeca: Buffer, url: URL) => void>();

  /** Registra outro WebSocket; o token é conferido aqui antes de chegar a ele. */
  registrarRota(prefixo: string, tratar: (req: IncomingMessage, socket: Duplex, cabeca: Buffer, url: URL) => void): void {
    this.rotas.set(prefixo, tratar);
  }

  /** Liga o WebSocket ao servidor HTTP do NestJS, recusando conexões sem token. */
  anexar(servidor: Server): void {
    servidor.on('upgrade', (req: IncomingMessage, socket: Duplex, cabeca: Buffer) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const outra = [...this.rotas.entries()].find(([prefixo]) => url.pathname.startsWith(prefixo));
      if (url.pathname !== ROTA_EVENTOS && !outra) {
        socket.destroy();
        return;
      }
      if (!this.autorizado(req)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      if (outra) {
        outra[1](req, socket, cabeca, url);
        return;
      }
      this.wss.handleUpgrade(req, socket, cabeca, (ws) => {
        this.enviar(ws, { tipo: 'daemon.status', status: 'pronto', versao: VERSAO });
      });
    });
  }

  private readonly ouvintes = new Set<(evento: Evento) => void>();

  emitir(evento: Evento): void {
    for (const cliente of this.wss.clients) this.enviar(cliente, evento);
    for (const ouvinte of this.ouvintes) {
      try {
        ouvinte(evento);
      } catch (erro) {
        this.logger.warn(`Ouvinte de eventos falhou: ${(erro as Error).message}`);
      }
    }
  }

  /** Ouve os eventos dentro do daemon (ex.: o grafo reage a `projeto.aberto`). Devolve a função que para de ouvir. */
  ouvir(ouvinte: (evento: Evento) => void): () => void {
    this.ouvintes.add(ouvinte);
    return () => this.ouvintes.delete(ouvinte);
  }

  onApplicationShutdown(): void {
    for (const cliente of this.wss.clients) cliente.terminate();
    this.wss.close();
  }

  private autorizado(req: IncomingMessage): boolean {
    const protocolos = (req.headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim());
    const token = protocolos.find((p) => p.startsWith(PREFIXO_SUBPROTOCOLO))?.slice(PREFIXO_SUBPROTOCOLO.length);
    return tokenValido(token, this.opcoes.token);
  }

  private enviar(ws: WebSocket, evento: Evento): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(evento), (erro) => {
      if (erro) this.logger.warn(`Falha ao enviar evento: ${erro.message}`);
    });
  }
}
