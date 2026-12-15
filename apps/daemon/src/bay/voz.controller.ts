import { BadRequestException, Controller, Get, HttpCode, PayloadTooLargeException, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiConsumes, ApiOperation } from '@nestjs/swagger';
import { AUDIO_VOZ, type EstadoVoz, type Transcricao } from '@bayeux/core';
import type { IncomingMessage } from 'node:http';
import { VozService } from './voz.service';

/** Voz do Bay (v0.11, D-017): modelo local, baixado só com confirmação. */
@ApiBearerAuth()
@Controller('bay/voz')
export class VozController {
  constructor(private readonly voz: VozService) {}

  @Get()
  @ApiOperation({ summary: 'Estado do modelo de voz (ausente, baixando, pronto, erro)' })
  estado(): Promise<EstadoVoz> {
    return this.voz.estado(true);
  }

  @Post('baixar')
  @HttpCode(202)
  @ApiOperation({ summary: 'Baixa o modelo de voz (o usuário confirmou); o progresso vai pelo evento bay.voz' })
  baixar(): Promise<EstadoVoz> {
    return this.voz.baixar();
  }

  @Post('transcrever')
  @HttpCode(200)
  @ApiConsumes('audio/wav')
  @ApiOperation({ summary: 'Transcreve na máquina um WAV PCM 16 bits, mono, 16 kHz (até 120 s); o áudio não é guardado. A escuta do Bay usa o WebSocket /bay/microfone' })
  async transcrever(@Req() req: IncomingMessage): Promise<Transcricao> {
    if (!/^audio\/(wav|x-wav|wave)\b/.test(req.headers['content-type'] ?? '')) {
      throw new BadRequestException({ mensagem: 'Envie o áudio como audio/wav.' });
    }
    return this.voz.transcrever(await lerCorpo(req, AUDIO_VOZ.maxBytes));
  }
}

function lerCorpo(req: IncomingMessage, limite: number, segundos: number = AUDIO_VOZ.maxSegundos): Promise<Buffer> {
  return new Promise((ok, falha) => {
    const partes: Buffer[] = [];
    let total = 0;
    req.on('data', (p: Buffer) => {
      total += p.length;
      // Passou do limite: descarta o resto (lido até o fim, para a resposta chegar ao cliente).
      if (total <= limite) partes.push(p);
    });
    req.on('end', () => (total > limite ? falha(new PayloadTooLargeException({ mensagem: `O áudio passa de ${segundos} segundos.` })) : ok(Buffer.concat(partes))));
    req.on('error', falha);
  });
}
