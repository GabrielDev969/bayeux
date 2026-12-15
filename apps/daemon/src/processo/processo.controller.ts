import { Body, Controller, Get, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { Processo, type AndamentoProcesso } from '@bayeux/core';
import { ZodPipe } from '../comum/zod.pipe';
import { ProcessoService, type ProcessoDoProjeto } from './processo.service';

@ApiBearerAuth()
@Controller('projetos/:id/processo')
export class ProcessoController {
  constructor(private readonly processo: ProcessoService) {}

  @Get()
  @ApiOperation({ summary: 'Processo de entrega do projeto (o padrão se não houver processo.yaml)' })
  ler(@Param('id') id: string): Promise<ProcessoDoProjeto> {
    return this.processo.estado(id);
  }

  @Put()
  @ApiOperation({ summary: 'Grava o processo.yaml (422 com os erros se for inválido)' })
  async gravar(@Param('id') id: string, @Body(new ZodPipe(Processo)) corpo: Processo): Promise<ProcessoDoProjeto> {
    const r = await this.processo.gravar(id, corpo);
    return { processo: r.processo, padrao: false, avisos: r.avisos, conflitos: [] };
  }

  @Post('desfazer')
  @ApiOperation({ summary: 'Volta o processo.yaml para a versão anterior' })
  async desfazer(@Param('id') id: string): Promise<ProcessoDoProjeto> {
    await this.processo.desfazer(id);
    return this.processo.estado(id);
  }
}

@ApiBearerAuth()
@Controller('projetos/:id/tarefas/:tarefaId/processo')
export class ProcessoTarefaController {
  constructor(private readonly processo: ProcessoService) {}

  @Get()
  @ApiOperation({ summary: 'Andamento do processo da tarefa (null se ainda não começou)' })
  andamento(@Param('tarefaId') tarefaId: string, @Res() res: Response): void {
    // `null` precisa sair como JSON (`null`), não como corpo vazio.
    const a: AndamentoProcesso | null = this.processo.andamento(tarefaId);
    res.json(a);
  }
}
