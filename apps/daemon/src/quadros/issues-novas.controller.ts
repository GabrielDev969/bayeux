import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import {
  ConfigurarIssuesNovas,
  DispensarIssueNova,
  ImportarIssuesNovas,
  type IssueNova,
  type TarefaDetalhe,
} from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { IssuesNovasService } from './issues-novas.service';

@ApiBearerAuth()
@Controller('projetos/:id/board/:quadroId')
export class IssuesNovasController {
  constructor(private readonly novas: IssuesNovasService) {}

  @Get('issues-novas')
  @ApiOperation({ summary: 'Issues abertas do usuário no board que foram avisadas e ainda não viraram tarefa' })
  listar(@Param('id') id: string, @Param('quadroId') quadroId: string): Promise<IssueNova[]> {
    return this.novas.listar(id, quadroId);
  }

  @Post('issues-novas/dispensar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Dispensa uma issue nova: sai da lista e não volta' })
  @ApiBody({ schema: esquemaOpenApi(DispensarIssueNova) })
  dispensar(
    @Param('id') id: string,
    @Param('quadroId') quadroId: string,
    @Body(new ZodPipe(DispensarIssueNova)) corpo: z.infer<typeof DispensarIssueNova>,
  ): void {
    this.novas.dispensar(id, quadroId, corpo.repo, corpo.numero);
  }

  @Post('issues-novas/importar')
  @ApiOperation({ summary: 'Importa as issues novas (todas ou as escolhidas); as já ligadas a uma tarefa são puladas' })
  @ApiBody({ schema: esquemaOpenApi(ImportarIssuesNovas) })
  importar(
    @Param('id') id: string,
    @Param('quadroId') quadroId: string,
    @Body(new ZodPipe(ImportarIssuesNovas)) corpo: z.infer<typeof ImportarIssuesNovas>,
  ): Promise<TarefaDetalhe[]> {
    return this.novas.importar(id, quadroId, corpo);
  }

  @Put('issues-novas/configuracao')
  @ApiOperation({ summary: 'Liga ou desliga a importação sozinha das issues novas do board (nunca inicia agente)' })
  @ApiBody({ schema: esquemaOpenApi(ConfigurarIssuesNovas) })
  configurar(
    @Param('id') id: string,
    @Param('quadroId') quadroId: string,
    @Body(new ZodPipe(ConfigurarIssuesNovas)) corpo: z.infer<typeof ConfigurarIssuesNovas>,
  ): void {
    this.novas.configurar(id, quadroId, corpo.importarNovasSozinho);
  }
}
