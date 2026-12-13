import { BrowserWindow, Notification } from 'electron';
import type { ConexaoDaemon } from './daemon';

/** Formato mínimo dos eventos que viram notificação (o schema completo está em @bayeux/core). */
type EventoNotificavel =
  | {
      tipo: 'sessao.pergunta';
      projetoId: string;
      codigo: string;
      titulo: string;
      pergunta: {
        tarefaId: string;
        conteudo:
          | { tipo: 'permissao'; ferramenta: string; resumo: string }
          | { tipo: 'escolha'; itens: { pergunta: string }[] }
          | { tipo: 'ajuda'; texto: string }
          | { tipo: 'plano'; plano: string }
          | { tipo: 'entrega'; resumo: string };
      };
    }
  | { tipo: 'tarefa.status'; projetoId: string; tarefaId: string; para: string; origem?: string };

export interface AlvoNotificacao {
  projetoId: string;
  tarefaId: string;
}

export interface NotificacaoMostrada extends AlvoNotificacao {
  titulo: string;
  corpo: string;
}

const LIMITE_CORPO = 180;
const curto = (t: string) => (t.length > LIMITE_CORPO ? `${t.slice(0, LIMITE_CORPO - 1)}…` : t);

/** Testes e2e leem as notificações por aqui (`BAYEUX_REGISTRAR_NOTIFICACOES=1`). */
declare global {
  var __bayeuxNotificacoes: NotificacaoMostrada[] | undefined;
}

export function textoDaPergunta(e: Extract<EventoNotificavel, { tipo: 'sessao.pergunta' }>): { titulo: string; corpo: string } {
  const c = e.pergunta.conteudo;
  if (c.tipo === 'entrega') return { titulo: `${e.codigo} · Para revisar`, corpo: curto(c.resumo) };
  const titulo = `${e.codigo} · Aguardando você`;
  if (c.tipo === 'permissao') return { titulo, corpo: curto(`Pede permissão para usar ${c.ferramenta}: ${c.resumo}`) };
  if (c.tipo === 'escolha') return { titulo, corpo: curto(c.itens[0]?.pergunta ?? e.titulo) };
  if (c.tipo === 'plano') return { titulo, corpo: 'O plano está pronto para você aprovar.' };
  return { titulo, corpo: curto(c.texto) };
}

/**
 * Notificações do sistema operacional para perguntas do agente e tarefa pronta. Ficam no processo
 * principal, para sair uma só por evento mesmo com várias janelas abertas. Ouve o WebSocket `/eventos`
 * do daemon com o mesmo token da interface; reconecta se a conexão cair.
 */
export class Notificacoes {
  private ws: WebSocket | null = null;
  private parado = false;
  private espera = 500;

  constructor(
    private readonly conexao: () => ConexaoDaemon | null,
    private readonly aoClicar: (alvo: AlvoNotificacao) => void,
  ) {}

  iniciar(): void {
    this.parado = false;
    this.conectar();
  }

  parar(): void {
    this.parado = true;
    this.ws?.close();
    this.ws = null;
  }

  private conectar(): void {
    const c = this.conexao();
    if (this.parado || !c) return;
    const ws = new WebSocket(`${c.url.replace(/^http/, 'ws')}/eventos`, [`bayeux.${c.token}`]);
    this.ws = ws;
    ws.addEventListener('open', () => (this.espera = 500));
    ws.addEventListener('message', (m) => {
      try {
        void this.tratar(JSON.parse(String(m.data)) as EventoNotificavel);
      } catch {
        // evento inválido: ignora
      }
    });
    ws.addEventListener('close', () => {
      if (this.ws !== ws || this.parado) return;
      setTimeout(() => this.conectar(), this.espera).unref();
      this.espera = Math.min(this.espera * 2, 10_000);
    });
  }

  private async tratar(e: EventoNotificavel): Promise<void> {
    if (e.tipo === 'sessao.pergunta') {
      this.mostrar({ projetoId: e.projetoId, tarefaId: e.pergunta.tarefaId, ...textoDaPergunta(e) });
    } else if (e.tipo === 'tarefa.status' && e.para === 'falhou') {
      const tarefa = await this.buscarTarefa(e.projetoId, e.tarefaId);
      this.mostrar({
        projetoId: e.projetoId,
        tarefaId: e.tarefaId,
        titulo: `${tarefa?.codigo ?? 'Tarefa'} · Falhou`,
        corpo: curto(tarefa?.titulo ?? 'O agente parou com erro.'),
      });
    }
  }

  private async buscarTarefa(projetoId: string, tarefaId: string): Promise<{ codigo: string; titulo: string } | null> {
    const c = this.conexao();
    if (!c) return null;
    try {
      const r = await fetch(`${c.url}/projetos/${projetoId}/tarefas/${tarefaId}`, { headers: { Authorization: `Bearer ${c.token}` } });
      if (!r.ok) return null;
      const { tarefa } = (await r.json()) as { tarefa: { codigo: string; titulo: string } };
      return tarefa;
    } catch {
      return null;
    }
  }

  private mostrar(n: NotificacaoMostrada): void {
    if (process.env.BAYEUX_REGISTRAR_NOTIFICACOES === '1') (globalThis.__bayeuxNotificacoes ??= []).push(n);
    if (!Notification.isSupported()) return;
    const notificacao = new Notification({ title: n.titulo, body: n.corpo });
    notificacao.on('click', () => this.aoClicar({ projetoId: n.projetoId, tarefaId: n.tarefaId }));
    notificacao.show();
  }
}

/** Janela que já está com o projeto em foco (`#projeto=<id>`), ou a última usada. */
export function janelaPara(projetoId: string, janelas: Iterable<BrowserWindow>): BrowserWindow | null {
  const lista = [...janelas].filter((j) => !j.isDestroyed());
  const doProjeto = lista.find((j) => {
    try {
      return new URL(j.webContents.getURL()).hash.includes(`projeto=${projetoId}`);
    } catch {
      return false;
    }
  });
  return doProjeto ?? BrowserWindow.getFocusedWindow() ?? lista.at(-1) ?? null;
}
