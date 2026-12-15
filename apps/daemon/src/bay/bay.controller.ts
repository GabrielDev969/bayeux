import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import { MensagemParaBay, NovaConversaBay, type ConversaBay, type ResumoConversaBay } from '@bayeux/core';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { BayService } from './bay.service';

/** Bay, o assistente geral (v0.11): conversas e ações confirmadas pelo usuário. */
@ApiBearerAuth()
@Controller('bay/conversas')
export class BayController {
  constructor(private readonly bay: BayService) {}

  @Post()
  @ApiOperation({ summary: 'Começa uma conversa com o Bay' })
  @ApiBody({ schema: esquemaOpenApi(NovaConversaBay), required: false })
  criar(@Body(new ZodPipe(NovaConversaBay)) corpo: NovaConversaBay): ConversaBay {
    return this.bay.criar(corpo);
  }

  @Get()
  @ApiOperation({ summary: 'Conversas recentes do Bay' })
  listar(): ResumoConversaBay[] {
    return this.bay.listar();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Mensagens e ações da conversa' })
  obter(@Param('id') id: string): ConversaBay {
    return this.bay.obter(id);
  }

  @Post(':id/mensagens')
  @HttpCode(200)
  @ApiOperation({ summary: 'Manda uma mensagem; o Bay responde com o resumo dos projetos e pode propor ações' })
  @ApiBody({ schema: esquemaOpenApi(MensagemParaBay) })
  enviar(@Param('id') id: string, @Body(new ZodPipe(MensagemParaBay)) corpo: MensagemParaBay): Promise<ConversaBay> {
    return this.bay.enviar(id, corpo);
  }

  @Post(':id/acoes/:n/confirmar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Roda a ação (uma vez só); o resultado volta para a conversa' })
  confirmar(@Param('id') id: string, @Param('n', ParseIntPipe) n: number): Promise<ConversaBay> {
    return this.bay.confirmar(id, n);
  }

  @Post(':id/acoes/:n/cancelar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Descarta a ação' })
  cancelar(@Param('id') id: string, @Param('n', ParseIntPipe) n: number): Promise<ConversaBay> {
    return this.bay.cancelar(id, n);
  }

  @Post(':id/rascunho/descartar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Descarta a tarefa que o Bay está montando na conversa (e o cartão dela, se pendente)' })
  descartarRascunho(@Param('id') id: string): Promise<ConversaBay> {
    return this.bay.descartarRascunho(id);
  }

  @Post(':id/acoes/:n/desfazer')
  @HttpCode(200)
  @ApiOperation({ summary: 'Volta a equipe ou o agente gravado pela ação ao que havia antes' })
  desfazer(@Param('id') id: string, @Param('n', ParseIntPipe) n: number): Promise<ConversaBay> {
    return this.bay.desfazer(id, n);
  }
}
