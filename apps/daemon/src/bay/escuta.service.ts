import { Inject, Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { ComandoEscuta, ROTA_MICROFONE, type MensagemEscuta } from '@bayeux/core';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { EventosService } from '../eventos/eventos.service';
import { Escuta } from './escuta';
import { DetectorFalso, DetectorSilero, type DetectorVoz } from './vad';
import { VozService } from './voz.service';

/** Um bloco de áudio por mensagem: no máximo 1 s (PCM 16 bits, 16 kHz). */
const MAX_BLOCO_BYTES = 16_000 * 2;

/**
 * Microfone do Bay por WebSocket (D-021). O token é conferido pelo EventosService antes de chegar aqui.
 * Uma tela por vez: a conexão nova derruba a anterior (várias janelas não escutam juntas).
 */
@Injectable()
export class EscutaService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Escuta');
  private readonly wss = new WebSocketServer({ noServer: true, handleProtocols: (p) => [...p][0] ?? false, maxPayload: MAX_BLOCO_BYTES + 1024 });
  private atual: WebSocket | null = null;
  private detector: Promise<DetectorVoz> | null = null;

  constructor(
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
    private readonly eventos: EventosService,
    private readonly voz: VozService,
  ) {}

  onModuleInit(): void {
    this.eventos.registrarRota(ROTA_MICROFONE, (req, socket, cabeca, url) => {
      if (url.pathname !== ROTA_MICROFONE) {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, cabeca, (ws) => void this.conectar(ws));
    });
  }

  onApplicationShutdown(): void {
    for (const c of this.wss.clients) c.terminate();
    this.wss.close();
  }

  private criarDetector(): Promise<DetectorVoz> {
    // Cada conexão tem o seu estado; o modelo carrega uma vez por conexão (~2 MB, poucos ms).
    if (this.opcoes.detectorVoz) return Promise.resolve(this.opcoes.detectorVoz());
    return process.env.BAYEUX_VOZ === 'fake' ? Promise.resolve(new DetectorFalso()) : DetectorSilero.criar();
  }

  private async conectar(ws: WebSocket): Promise<void> {
    if (this.atual && this.atual.readyState === this.atual.OPEN) this.atual.close(4000, 'Outra janela passou a ouvir.');
    this.atual = ws;
    const enviar = (m: MensagemEscuta) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
    };
    let escuta: Escuta;
    try {
      const vad = await (this.detector = this.criarDetector());
      escuta = new Escuta({
        vad,
        transcrever: (audio) => this.voz.transcreverAudio(audio),
        enviar,
        tempos: this.opcoes.temposEscuta,
        diagnostico: (tipo, audio, linhas) => void this.voz.diagnostico(tipo, audio, linhas),
      });
    } catch (erro) {
      this.logger.warn(`Detector de voz: ${(erro as Error).message}`);
      enviar({ tipo: 'erro', mensagem: 'Não consegui carregar o detector de voz.' });
      ws.close();
      return;
    }
    enviar({ tipo: 'estado', estado: 'parado', origem: null });
    ws.on('message', (dados: RawData, binario: boolean) => {
      if (binario) {
        const buf = Buffer.isBuffer(dados) ? dados : Buffer.concat(Array.isArray(dados) ? dados : [Buffer.from(dados)]);
        if (buf.length > MAX_BLOCO_BYTES || buf.length % 2) return;
        const pcm = new Float32Array(buf.length / 2);
        for (let i = 0; i < pcm.length; i++) pcm[i] = buf.readInt16LE(i * 2) / 32768;
        void escuta.receber(pcm);
        return;
      }
      let c: ComandoEscuta;
      try {
        c = ComandoEscuta.parse(JSON.parse(dados.toString()));
      } catch {
        enviar({ tipo: 'erro', mensagem: 'Comando de escuta inválido.' });
        return;
      }
      void this.aplicar(escuta, c, enviar);
    });
    ws.on('close', () => {
      if (this.atual === ws) this.atual = null;
      void escuta.comando({ tipo: 'atender', ligado: false });
    });
  }

  private async aplicar(escuta: Escuta, c: ComandoEscuta, enviar: (m: MensagemEscuta) => void): Promise<void> {
    // Ouvir pede o modelo do Whisper: sem ele, avisa em vez de gravar à toa.
    if ((c.tipo === 'ouvir' || (c.tipo === 'atender' && c.ligado)) && (await this.voz.estado()).modelo !== 'pronto') {
      enviar({ tipo: 'erro', mensagem: 'Baixe o modelo de voz antes de falar com o Bay.' });
      return;
    }
    await escuta.comando(c);
  }
}
