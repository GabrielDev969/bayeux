import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import { PedidoGhAgente, type RespostaGhAgente } from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { GhLeituraService } from './gh-leitura.service';
import { SessaoGhGuard, TokenDaSessaoGh, type PedidoComSessaoGh } from './token-sessao';

@ApiBearerAuth()
@Controller('agente')
export class GhLeituraController {
  constructor(private readonly gh: GhLeituraService) {}

  @Post('gh')
  @HttpCode(200)
  @TokenDaSessaoGh()
  @UseGuards(SessaoGhGuard)
  @ApiOperation({ summary: 'gh só de leitura do agente (token da sessão, não o do daemon): roda leitura de PRs e issues com a conexão do Bayeux' })
  @ApiBody({ schema: esquemaOpenApi(PedidoGhAgente) })
  rodar(@Req() req: PedidoComSessaoGh, @Body(new ZodPipe(PedidoGhAgente)) corpo: z.infer<typeof PedidoGhAgente>): Promise<RespostaGhAgente> {
    return this.gh.rodar(req.sessaoGh!, corpo.argv, corpo.cwd);
  }
}
