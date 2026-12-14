import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import {
  ConsultaUso,
  ConjuntosMcp,
  MudarMcpsProjeto,
  type EstimativaTarefa,
  type LimitesConta,
  type McpsProjeto,
  type RespostaLimites,
  type RespostaUso,
} from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { EconomiaService } from './economia.service';
import { UsoService } from './uso.service';

@ApiBearerAuth()
@Controller()
export class UsoController {
  constructor(
    private readonly uso: UsoService,
    private readonly economia: EconomiaService,
  ) {}

  @Get('limites')
  @ApiOperation({
    summary:
      'Limites de cada conta: última amostra de cada janela, ritmo, projeção e custo recente',
  })
  limites(): RespostaLimites {
    return this.uso.limites();
  }

  @Post('contas/:id/limites/atualizar')
  @HttpCode(200)
  @ApiOperation({
    summary:
      '"Atualizar agora": chamada mínima (Haiku, uma resposta) só para ler os limites da conta',
  })
  atualizar(@Param('id') id: string): Promise<LimitesConta> {
    return this.uso.atualizarAgora(id);
  }

  @Get('uso')
  @ApiOperation({
    summary:
      'Consumo do registro local, agrupado por projeto, modelo, tipo de tarefa, etapa ou dia',
  })
  consumo(@Query(new ZodPipe(ConsultaUso)) consulta: z.infer<typeof ConsultaUso>): RespostaUso {
    this.uso.exigirConta(consulta.contaId);
    return this.uso.consumo(consulta);
  }

  @Get('projetos/:id/tarefas/:tarefaId/estimativa')
  @ApiOperation({
    summary: 'Custo provável da tarefa e se o limite restante da conta provavelmente basta',
  })
  estimativa(@Param('id') id: string, @Param('tarefaId') tarefaId: string): EstimativaTarefa {
    return this.uso.estimativa(id, tarefaId, this.uso.contaDaTarefa(id, tarefaId));
  }

  @Get('mcps/conjuntos')
  @ApiOperation({
    summary: 'Conjuntos salvos de servidores MCP (comuns a todos os projetos) e o padrão',
  })
  conjuntosMcp(): ConjuntosMcp {
    return this.economia.conjuntos();
  }

  @Put('mcps/conjuntos')
  @ApiOperation({
    summary:
      'Salva os conjuntos de servidores MCP e o conjunto padrão dos projetos sem lista própria',
  })
  @ApiBody({ schema: esquemaOpenApi(ConjuntosMcp) })
  salvarConjuntosMcp(@Body(new ZodPipe(ConjuntosMcp)) corpo: ConjuntosMcp): ConjuntosMcp {
    return this.economia.salvarConjuntos(corpo);
  }

  @Get('projetos/:id/mcps')
  @ApiOperation({ summary: 'Servidores MCP vistos no projeto e a lista padrão das tarefas' })
  mcps(@Param('id') id: string): McpsProjeto {
    return this.economia.mcps(id);
  }

  @Put('projetos/:id/mcps')
  @ApiOperation({ summary: 'Lista padrão de servidores MCP das tarefas (`null` liga todos)' })
  @ApiBody({ schema: esquemaOpenApi(MudarMcpsProjeto) })
  mudarMcps(
    @Param('id') id: string,
    @Body(new ZodPipe(MudarMcpsProjeto)) corpo: z.infer<typeof MudarMcpsProjeto>,
  ): McpsProjeto {
    return this.economia.mudarPadrao(id, corpo.padrao);
  }
}
