'use client';

import { MensagemEscuta, PREFIXO_SUBPROTOCOLO, ROTA_MICROFONE, type ComandoEscuta, type EstadoEscuta, type OrigemEscuta } from '@bayeux/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ERRO_MICROFONE, permitirMicrofone, SEM_PERMISSAO, SO_SILENCIO } from './microfone';

const CHAVE_ATENDER = 'bayeux.bay.atender';
export const atenderLigado = () => typeof localStorage !== 'undefined' && localStorage.getItem(CHAVE_ATENDER) === 'sim';
export const ligarAtender = (sim: boolean) => localStorage.setItem(CHAVE_ATENDER, sim ? 'sim' : 'nao');

interface Callbacks {
  aoChamar: () => void;
  aoTranscrito: (texto: string, origem: OrigemEscuta, perguntaId: string | null) => void;
  aoOuvido: (texto: string, chamou: boolean) => void;
  aoNada: (origem: OrigemEscuta) => void;
  aoErro: (mensagem: string) => void;
}

interface Aberto {
  ws: WebSocket;
  ctx: AudioContext;
  stream: MediaStream;
  no: ScriptProcessorNode;
  fonte: MediaStreamAudioSourceNode;
}

/**
 * Microfone do Bay (D-021): a tela só capta o som (16 kHz) e manda para o daemon pelo WebSocket
 * `/bay/microfone`; o daemon separa a voz (Silero), reconhece o nome e transcreve. O microfone fica aberto
 * só com "Atender quando eu chamar" ligado, ou durante uma gravação.
 */
export function useMicrofone(opcoes: { url: string | null; token: string | null; atender: boolean; disponivel: boolean } & Callbacks) {
  const { url, token, atender, disponivel } = opcoes;
  const [estado, setEstado] = useState<EstadoEscuta>('parado');
  const [origem, setOrigem] = useState<OrigemEscuta | null>(null);
  const [nivel, setNivel] = useState(0);
  const cb = useRef<Callbacks>(opcoes);
  cb.current = opcoes;
  const aberto = useRef<Aberto | null>(null);
  const abrindo = useRef<Promise<Aberto | null> | null>(null);
  const querAtender = useRef(false);
  querAtender.current = atender && disponivel;

  const fechar = useCallback(() => {
    const a = aberto.current;
    aberto.current = null;
    abrindo.current = null;
    if (!a) return;
    a.no.disconnect();
    a.fonte.disconnect();
    a.stream.getTracks().forEach((t) => t.stop());
    void a.ctx.close().catch(() => undefined);
    if (a.ws.readyState <= WebSocket.OPEN) a.ws.close();
    setNivel(0);
    setEstado('parado');
    setOrigem(null);
  }, []);

  /** Abre o microfone e a conexão (uma vez); devolve quando a conexão está pronta. */
  const garantir = useCallback((): Promise<Aberto | null> => {
    if (aberto.current) return Promise.resolve(aberto.current);
    if (abrindo.current) return abrindo.current;
    if (!url || !token) return Promise.resolve(null);
    abrindo.current = (async () => {
      let stream: MediaStream;
      try {
        await permitirMicrofone();
        stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      } catch (e) {
        cb.current.aoErro((e as Error).message.startsWith(ERRO_MICROFONE) ? (e as Error).message : SEM_PERMISSAO);
        abrindo.current = null;
        return null;
      }
      const ws = new WebSocket(`${url.replace(/^http/, 'ws')}${ROTA_MICROFONE}`, [`${PREFIXO_SUBPROTOCOLO}${token}`]);
      ws.binaryType = 'arraybuffer';
      const ok = await new Promise<boolean>((resolver) => {
        ws.addEventListener('open', () => resolver(true), { once: true });
        ws.addEventListener('error', () => resolver(false), { once: true });
      });
      if (!ok) {
        stream.getTracks().forEach((t) => t.stop());
        cb.current.aoErro('Não consegui ligar o microfone ao Bay.');
        abrindo.current = null;
        return null;
      }
      // O navegador já entrega 16 kHz (com o filtro certo), o formato que o detector e o Whisper usam.
      const ctx = new AudioContext({ sampleRate: 16_000 });
      const fonte = ctx.createMediaStreamSource(stream);
      // ScriptProcessor: simples e sem arquivo de worklet (o CSP só libera scripts do próprio app).
      const no = ctx.createScriptProcessor(1024, 1, 1);
      const inicio = Date.now();
      let pico = 0;
      let conferido = false;
      no.onaudioprocess = (e) => {
        const x = e.inputBuffer.getChannelData(0);
        const pcm = new Int16Array(x.length);
        let soma = 0;
        for (let i = 0; i < x.length; i++) {
          const v = Math.max(-1, Math.min(1, x[i]!));
          pcm[i] = v * 32767;
          soma += v * v;
          if (!conferido) pico = Math.max(pico, Math.abs(v));
        }
        setNivel(Math.min(1, Math.sqrt(soma / x.length) * 8));
        if (!conferido && Date.now() - inicio > 2500) {
          conferido = true;
          // Sem a permissão do sistema, o microfone abre mas só manda zeros: avisa em vez de ficar surdo calado.
          if (pico === 0) cb.current.aoErro(SO_SILENCIO);
        }
        if (ws.readyState === WebSocket.OPEN) ws.send(pcm.buffer);
      };
      fonte.connect(no);
      no.connect(ctx.destination);
      ws.addEventListener('message', (m) => {
        let msg: MensagemEscuta;
        try {
          msg = MensagemEscuta.parse(JSON.parse(String(m.data)));
        } catch {
          return;
        }
        if (msg.tipo === 'estado') {
          setEstado(msg.estado);
          setOrigem(msg.origem);
          // Parado e sem "atender": nada mais a ouvir, o microfone fecha.
          if (msg.estado === 'parado' && !querAtender.current) setTimeout(() => !querAtender.current && aberto.current?.ws === ws && fechar(), 0);
        } else if (msg.tipo === 'chamou') cb.current.aoChamar();
        else if (msg.tipo === 'ouvido') cb.current.aoOuvido(msg.texto, msg.chamou);
        else if (msg.tipo === 'transcrito') cb.current.aoTranscrito(msg.texto, msg.origem, msg.perguntaId);
        else if (msg.tipo === 'nada') cb.current.aoNada(msg.origem);
        else cb.current.aoErro(msg.mensagem);
      });
      ws.addEventListener('close', (e) => {
        if (aberto.current?.ws !== ws) return;
        // Outra janela passou a ouvir: esta solta o microfone.
        if (e.code === 4000) querAtender.current = false;
        fechar();
      });
      aberto.current = { ws, ctx, stream, no, fonte };
      abrindo.current = null;
      return aberto.current;
    })();
    return abrindo.current;
  }, [url, token, fechar]);

  const mandar = useCallback((c: ComandoEscuta) => {
    const a = aberto.current;
    if (a && a.ws.readyState === WebSocket.OPEN) a.ws.send(JSON.stringify(c));
  }, []);

  // "Atender quando eu chamar": abre e fica atento; desligado, fecha quando não estiver gravando.
  useEffect(() => {
    if (atender && disponivel) {
      void garantir().then((a) => a && mandar({ tipo: 'atender', ligado: true }));
    } else if (aberto.current) {
      mandar({ tipo: 'atender', ligado: false });
    }
  }, [atender, disponivel, garantir, mandar]);

  useEffect(() => fechar, [fechar]);

  const ouvir = useCallback(
    async (o: 'clique' | 'resposta', perguntaId: string | null = null, esperaMs: number | null = null) => {
      const a = await garantir();
      if (a) mandar({ tipo: 'ouvir', origem: o, perguntaId, esperaMs });
    },
    [garantir, mandar],
  );

  return {
    estado,
    origem,
    nivel,
    ouvir,
    encerrar: useCallback(() => mandar({ tipo: 'encerrar' }), [mandar]),
    cancelar: useCallback(() => mandar({ tipo: 'cancelar' }), [mandar]),
    pausar: useCallback(() => mandar({ tipo: 'pausar' }), [mandar]),
    retomar: useCallback(() => mandar({ tipo: 'retomar' }), [mandar]),
  };
}

/** Um "plim" curto e baixo quando o Bay atende (sem arquivo de áudio). */
export function tocarAtendi(): void {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(660, ctx.currentTime);
    o.frequency.linearRampToValueAtTime(990, ctx.currentTime + 0.12);
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.26);
    o.onended = () => void ctx.close();
  } catch {
    // Sem áudio: atende em silêncio.
  }
}
