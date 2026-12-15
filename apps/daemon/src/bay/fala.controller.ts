import { Body, Controller, Get, HttpCode, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiProduces } from '@nestjs/swagger';
import { PedidoFala, type EstadoFala } from '@bayeux/core';
import type { ServerResponse } from 'node:http';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { FalaService } from './fala.service';

/** A voz do Bay (v0.11, D-020): "faber", da Piper, local; baixada só com confirmação. */
@ApiBearerAuth()
@Controller('bay/fala')
export class FalaController {
  constructor(private readonly fala: FalaService) {}

  @Get()
  @ApiOperation({ summary: 'Estado da voz do Bay (ausente, baixando, pronto, erro) e as licenças do download' })
  estado(): Promise<EstadoFala> {
    return this.fala.estado(true);
  }

  @Post('baixar')
  @HttpCode(202)
  @ApiOperation({ summary: 'Baixa a voz do Bay (o usuário confirmou); o progresso vai pelo evento bay.fala' })
  baixar(): Promise<EstadoFala> {
    return this.fala.baixar();
  }

  @Post()
  @HttpCode(200)
  @ApiProduces('audio/wav')
  @ApiBody({ schema: esquemaOpenApi(PedidoFala) })
  @ApiOperation({ summary: 'Fala o texto com a voz do Bay: devolve um WAV (PCM 16 bits, mono, 22 kHz)' })
  async falar(@Body(new ZodPipe(PedidoFala)) corpo: z.infer<typeof PedidoFala>, @Res() res: ServerResponse): Promise<void> {
    const wav = await this.fala.falar(corpo.texto);
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store' });
    res.end(wav);
  }
}
