import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import { MudarResumosAutomaticos, type EstadoResumos } from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { ResumosService } from './resumos.service';

@ApiBearerAuth()
@Controller('projetos/:id/grafo/resumos')
export class ResumosController {
  constructor(private readonly resumos: ResumosService) {}

  @Get()
  @ApiOperation({ summary: 'Resumos com IA: quantos nós faltam, custo estimado, progresso e o automático' })
  estado(@Param('id') id: string): EstadoResumos {
    return this.resumos.estado(id);
  }

  @Post()
  @HttpCode(202)
  @ApiOperation({ summary: '"Resumir com IA": resume os nós pendentes, as features e a visão geral (gasta a conta do projeto)' })
  resumir(@Param('id') id: string): EstadoResumos {
    return this.resumos.resumir(id);
  }

  @Post('cancelar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Para a rodada de resumos (o que já foi resumido fica)' })
  cancelar(@Param('id') id: string): EstadoResumos {
    return this.resumos.cancelar(id);
  }

  @Put('automaticos')
  @ApiOperation({ summary: 'Liga ou desliga o resumo automático dos nós que mudarem' })
  @ApiBody({ schema: esquemaOpenApi(MudarResumosAutomaticos) })
  automaticos(@Param('id') id: string, @Body(new ZodPipe(MudarResumosAutomaticos)) corpo: z.infer<typeof MudarResumosAutomaticos>): EstadoResumos {
    return this.resumos.mudarAutomaticos(id, corpo.ligado);
  }
}
