'use client';

import '@xterm/xterm/css/xterm.css';
import { MensagemTerminalServidor, PREFIXO_SUBPROTOCOLO, type MensagemTerminalCliente } from '@bayeux/core';
import { useEffect, useRef } from 'react';

/** Cores do terminal a partir dos tokens do tema (claro ou escuro). */
function coresDoTema() {
  const css = getComputedStyle(document.documentElement);
  const v = (nome: string) => css.getPropertyValue(nome).trim();
  return { background: v('--superficie-2') || v('--superficie'), foreground: v('--texto'), cursor: v('--primaria'), selectionBackground: v('--azul-claro') };
}

/**
 * Terminal do login oficial do Claude Code. Só mostra e digita: quem roda o comando é o daemon, e ele
 * só roda o login da conta (D-010).
 */
export function Terminal({
  url,
  token,
  terminalId,
  aoTerminar,
}: {
  url: string;
  token: string;
  terminalId: string;
  aoTerminar: (codigo: number | null) => void;
}) {
  const caixa = useRef<HTMLDivElement>(null);
  const terminou = useRef(aoTerminar);
  terminou.current = aoTerminar;

  useEffect(() => {
    let cancelado = false;
    let limpar = () => {};
    void (async () => {
      const [{ Terminal: XTerm }, { FitAddon }] = await Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]);
      if (cancelado || !caixa.current) return;
      const term = new XTerm({ fontFamily: "'JetBrains Mono Variable', ui-monospace, 'SF Mono', monospace", fontSize: 13, cursorBlink: true, theme: coresDoTema(), convertEol: false });
      const ajuste = new FitAddon();
      term.loadAddon(ajuste);
      term.open(caixa.current);
      ajuste.fit();
      term.focus();

      const ws = new WebSocket(`${url.replace(/^http/, 'ws')}/terminal/${encodeURIComponent(terminalId)}`, [`${PREFIXO_SUBPROTOCOLO}${token}`]);
      const enviar = (m: MensagemTerminalCliente) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
      };
      const tamanho = () => enviar({ tipo: 'tamanho', colunas: term.cols, linhas: term.rows });
      ws.addEventListener('open', tamanho);
      let fim = false;
      ws.addEventListener('message', (e) => {
        const lida = MensagemTerminalServidor.safeParse(JSON.parse(String(e.data)));
        if (!lida.success) return;
        if (lida.data.tipo === 'saida') term.write(lida.data.dados);
        else {
          fim = true;
          terminou.current(lida.data.codigo);
        }
      });
      ws.addEventListener('close', () => {
        if (!fim) terminou.current(null);
      });
      const entrada = term.onData((dados) => enviar({ tipo: 'entrada', dados }));
      const observador = new ResizeObserver(() => {
        ajuste.fit();
        tamanho();
      });
      observador.observe(caixa.current);
      limpar = () => {
        observador.disconnect();
        entrada.dispose();
        ws.close();
        term.dispose();
      };
    })();
    return () => {
      cancelado = true;
      limpar();
    };
  }, [url, token, terminalId]);

  return <div ref={caixa} data-testid="terminal-login" className="h-72 w-full overflow-hidden rounded-md border border-borda bg-superficie-2 p-2" />;
}
