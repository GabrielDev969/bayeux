import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import { SalvarNotificacoes, TesteNotificacao, type ConfigNotificacoes, type ResultadoTesteNotificacao } from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { NotificacoesService } from './notificacoes.service';

@ApiBearerAuth()
@Controller('notificacoes')
export class NotificacoesController {
  constructor(private readonly notificacoes: NotificacoesService) {}

  @Get()
  @ApiOperation({ summary: 'Canais (Telegram, ntfy), prioridade mínima de cada um e resumo de falha do CI; tokens nunca voltam' })
  obter(): Promise<ConfigNotificacoes> {
    return this.notificacoes.obter();
  }

  @Put()
  @ApiOperation({ summary: 'Muda os canais; token string grava no cofre, null apaga' })
  @ApiBody({ schema: esquemaOpenApi(SalvarNotificacoes) })
  salvar(@Body(new ZodPipe(SalvarNotificacoes)) corpo: z.infer<typeof SalvarNotificacoes>): Promise<ConfigNotificacoes> {
    return this.notificacoes.salvar(corpo);
  }

  @Post('teste')
  @HttpCode(200)
  @ApiOperation({ summary: 'Manda uma notificação de teste ao canal' })
  @ApiBody({ schema: esquemaOpenApi(TesteNotificacao) })
  testar(@Body(new ZodPipe(TesteNotificacao)) corpo: z.infer<typeof TesteNotificacao>): Promise<ResultadoTesteNotificacao> {
    return this.notificacoes.testar(corpo.canal);
  }
}
