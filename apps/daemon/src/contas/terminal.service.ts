import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { MensagemTerminalCliente, type MensagemTerminalServidor } from '@bayeux/core';
import { aplicarAmbiente, comandoDeLogin, type AmbienteConta } from '@bayeux/providers';
import { randomUUID } from 'node:crypto';
import { chmodSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { IPty } from 'node-pty';
import { WebSocket, WebSocketServer } from 'ws';
import { EventosService } from '../eventos/eventos.service';

export const ROTA_TERMINAL = '/terminal/';

/** Sem ninguém conectar, o terminal é descartado. */
const ESPERA_CONEXAO_MS = 60_000;
/** O login não fica aberto para sempre. */
const DURACAO_MAXIMA_MS = 10 * 60_000;

interface Pendente {
  ambiente: AmbienteConta;
  aoTerminar: (codigo: number | null) => void;
  expira: NodeJS.Timeout;
  pty?: IPty;
}

/**
 * Terminal do login oficial do Claude Code (D-010). Não é um shell: roda só o comando de login da
 * conta, com o `CLAUDE_CONFIG_DIR` do perfil, e fecha quando ele termina. A tela só mostra e digita.
 */
@Injectable()
export class TerminalService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Terminal');
  private readonly pendentes = new Map<string, Pendente>();
  private readonly wss = new WebSocketServer({ noServer: true, handleProtocols: (p) => [...p][0] ?? false });

  constructor(private readonly eventos: EventosService) {}

  onModuleInit(): void {
    this.eventos.registrarRota(ROTA_TERMINAL, (req, socket, cabeca, url) => {
      const id = url.pathname.slice(ROTA_TERMINAL.length);
      const pendente = this.pendentes.get(id);
      if (!pendente || pendente.pty) {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, cabeca, (ws) => this.conectar(id, pendente, ws));
    });
  }

  /** Prepara um terminal; o login começa quando a tela conectar. */
  abrir(ambiente: AmbienteConta, aoTerminar: (codigo: number | null) => void): string {
    const id = randomUUID();
    const expira = setTimeout(() => this.pendentes.delete(id), ESPERA_CONEXAO_MS);
    this.pendentes.set(id, { ambiente, aoTerminar, expira });
    return id;
  }

  onApplicationShutdown(): void {
    for (const p of this.pendentes.values()) {
      clearTimeout(p.expira);
      p.pty?.kill();
    }
    this.pendentes.clear();
    for (const cliente of this.wss.clients) cliente.terminate();
    this.wss.close();
  }

  private conectar(id: string, pendente: Pendente, ws: WebSocket): void {
    clearTimeout(pendente.expira);
    const enviar = (m: MensagemTerminalServidor) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
    };
    let pty: IPty;
    try {
      pty = this.iniciar(pendente.ambiente);
    } catch (erro) {
      this.logger.warn(`Não foi possível abrir o terminal: ${(erro as Error).message}`);
      enviar({ tipo: 'saida', dados: `\r\nNão foi possível abrir o terminal: ${(erro as Error).message}\r\n` });
      enviar({ tipo: 'fim', codigo: null });
      ws.close();
      this.pendentes.delete(id);
      return;
    }
    pendente.pty = pty;
    const limite = setTimeout(() => pty.kill(), DURACAO_MAXIMA_MS);
    pty.onData((dados) => enviar({ tipo: 'saida', dados }));
    // Depois que o login sai, o pty não aceita mais escrita (EIO): entradas atrasadas são descartadas.
    let encerrado = false;
    pty.onExit(({ exitCode }) => {
      encerrado = true;
      clearTimeout(limite);
      this.pendentes.delete(id);
      enviar({ tipo: 'fim', codigo: exitCode });
      ws.close();
      pendente.aoTerminar(exitCode);
    });
    ws.on('message', (bruto) => {
      let mensagem: MensagemTerminalCliente;
      try {
        const lida = MensagemTerminalCliente.safeParse(JSON.parse(String(bruto)));
        if (!lida.success) return;
        mensagem = lida.data;
      } catch {
        return;
      }
      if (encerrado) return;
      try {
        if (mensagem.tipo === 'entrada') pty.write(mensagem.dados);
        else pty.resize(mensagem.colunas, mensagem.linhas);
      } catch {
        // O processo acabou de sair; o `onExit` fecha a conexão.
      }
    });
    // Fechar o diálogo encerra o login.
    ws.on('close', () => {
      if (this.pendentes.get(id)?.pty === pty) pty.kill();
    });
  }

  private iniciar(ambiente: AmbienteConta): IPty {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pty = require('node-pty') as typeof import('node-pty');
    garantirSpawnHelper();
    const { comando, args } = comandoDeLogin();
    return pty.spawn(comando, args, {
      name: 'xterm-256color',
      cols: 90,
      rows: 24,
      cwd: process.env.HOME ?? process.cwd(),
      env: { ...aplicarAmbiente(process.env, ambiente), TERM: 'xterm-256color' },
    });
  }
}

/**
 * O `spawn-helper` do node-pty vem sem permissão de execução quando o pnpm bloqueia os scripts de
 * instalação (D-010). Sem ela, `posix_spawnp` falha.
 */
function garantirSpawnHelper(): void {
  if (process.platform === 'win32') return;
  try {
    const raiz = dirname(require.resolve('node-pty/package.json'));
    for (const pasta of [join('prebuilds', `${process.platform}-${process.arch}`), join('build', 'Release')]) {
      const helper = join(raiz, pasta, 'spawn-helper');
      try {
        const modo = statSync(helper).mode;
        if ((modo & 0o111) === 0) chmodSync(helper, modo | 0o755);
      } catch {
        // pasta inexistente nesta instalação
      }
    }
  } catch {
    // node-pty ausente: o erro aparece ao abrir o terminal
  }
}
