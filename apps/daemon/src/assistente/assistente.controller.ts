import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { MensagemParaAssistente, NovaConversaAssistente, type ConversaAssistente } from '@bayeux/core';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { AssistenteService } from './assistente.service';

/** "Montar com IA" (ajuste da v0.10): conversa para montar equipes e agentes; propostas aplicadas pelo usuário. */
@ApiBearerAuth()
@Controller('assistente/conversas')
export class AssistenteController {
  constructor(private readonly assistente: AssistenteService) {}

  @Post()
  @ApiOperation({ summary: 'Começa uma conversa com o assistente (montar equipe ou agente, no projeto ou na Biblioteca)' })
  @ApiBody({ schema: esquemaOpenApi(NovaConversaAssistente) })
  criar(@Body(new ZodPipe(NovaConversaAssistente)) corpo: NovaConversaAssistente): ConversaAssistente {
    return this.assistente.criar(corpo);
  }

  @Get()
  @ApiOperation({ summary: 'Conversas recentes do assistente num projeto' })
  @ApiQuery({ name: 'projetoId', required: true })
  listar(@Query('projetoId') projetoId: string): ConversaAssistente[] {
    return this.assistente.listar(projetoId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Mensagens e propostas da conversa' })
  obter(@Param('id') id: string): ConversaAssistente {
    return this.assistente.obter(id);
  }

  @Post(':id/mensagens')
  @HttpCode(200)
  @ApiOperation({ summary: 'Manda uma mensagem (com o rascunho do editor); a IA responde e pode propor' })
  @ApiBody({ schema: esquemaOpenApi(MensagemParaAssistente) })
  enviar(@Param('id') id: string, @Body(new ZodPipe(MensagemParaAssistente)) corpo: MensagemParaAssistente): Promise<ConversaAssistente> {
    return this.assistente.enviar(id, corpo);
  }

  @Post(':id/propostas/:n/aplicar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Grava a proposta no projeto (os agentes novos da mesma resposta vão junto)' })
  aplicar(@Param('id') id: string, @Param('n', ParseIntPipe) n: number): Promise<ConversaAssistente> {
    return this.assistente.aplicar(id, n);
  }

  @Post(':id/propostas/:n/desfazer')
  @HttpCode(200)
  @ApiOperation({ summary: 'Volta ao que havia antes de aplicar a proposta' })
  desfazer(@Param('id') id: string, @Param('n', ParseIntPipe) n: number): Promise<ConversaAssistente> {
    return this.assistente.desfazer(id, n);
  }
}
