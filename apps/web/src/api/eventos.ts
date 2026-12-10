import { Evento, PREFIXO_SUBPROTOCOLO } from '@bayeux/core';

export type StatusConexao = 'conectando' | 'conectado' | 'desconectado';

/**
 * Conecta ao WebSocket `/eventos` com reconexão exponencial (até 10 s).
 * Devolve uma função que encerra a conexão.
 */
export function conectarEventos(
  url: string,
  token: string,
  aoReceber: (evento: Evento) => void,
  aoMudarStatus: (status: StatusConexao) => void,
): () => void {
  let ws: WebSocket | null = null;
  let tentativas = 0;
  let encerrado = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const abrir = (): void => {
    aoMudarStatus('conectando');
    ws = new WebSocket(`${url.replace(/^http/, 'ws')}/eventos`, [`${PREFIXO_SUBPROTOCOLO}${token}`]);
    ws.onopen = () => {
      tentativas = 0;
      aoMudarStatus('conectado');
    };
    ws.onmessage = (mensagem) => {
      try {
        const evento = Evento.safeParse(JSON.parse(String(mensagem.data)));
        if (evento.success) aoReceber(evento.data);
      } catch {
        // mensagem fora do formato: ignorada
      }
    };
    ws.onclose = () => {
      if (encerrado) return;
      aoMudarStatus('desconectado');
      const espera = Math.min(10_000, 500 * 2 ** tentativas++);
      timer = setTimeout(abrir, espera);
    };
  };

  abrir();
  return () => {
    encerrado = true;
    clearTimeout(timer);
    ws?.close();
  };
}
