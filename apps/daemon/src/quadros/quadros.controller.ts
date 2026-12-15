import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import { CriarColuna, EditarColuna, MoverColuna, TirarColuna, type Coluna, type ListaQuadros, type QuadroBoard, type TarefaDetalhe } from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { QuadrosService } from './quadros.service';

@ApiBearerAuth()
@Controller('projetos/:id')
export class QuadrosController {
  constructor(private readonly quadros: QuadrosService) {}

  @Get('quadros')
  @ApiOperation({ summary: 'Quadros do projeto (o local "Só no Bayeux" e os do GitHub) com as colunas; o repositório de um workspace usa os do workspace' })
  async listar(@Param('id') id: string): Promise<ListaQuadros> {
    return { quadros: await this.quadros.quadros(id) };
  }

  @Post('quadros/:quadroId/colunas')
  @ApiOperation({ summary: 'Cria uma coluna no quadro local (no quadro do GitHub: 400)' })
  @ApiBody({ schema: esquemaOpenApi(CriarColuna) })
  criarColuna(@Param('id') id: string, @Param('quadroId') quadroId: string, @Body(new ZodPipe(CriarColuna)) corpo: z.infer<typeof CriarColuna>): Coluna {
    return this.quadros.criarColuna(id, quadroId, corpo);
  }

  @Patch('colunas/:colunaId')
  @ApiOperation({ summary: 'Muda nome, cor, papel ou ordem de uma coluna do quadro local' })
  @ApiBody({ schema: esquemaOpenApi(EditarColuna) })
  editarColuna(@Param('id') id: string, @Param('colunaId') colunaId: string, @Body(new ZodPipe(EditarColuna)) corpo: z.infer<typeof EditarColuna>): Coluna {
    return this.quadros.editarColuna(id, colunaId, corpo);
  }

  @Delete('colunas/:colunaId')
  @ApiOperation({ summary: 'Tira uma coluna do quadro local; com tarefas nela, `moverPara` é obrigatório (409)' })
  @ApiBody({ schema: esquemaOpenApi(TirarColuna) })
  tirarColuna(@Param('id') id: string, @Param('colunaId') colunaId: string, @Body() corpo: unknown): QuadroBoard {
    return this.quadros.tirarColuna(id, colunaId, new ZodPipe(TirarColuna).transform(corpo ?? {}));
  }

  @Patch('tarefas/:tarefaId/coluna')
  @ApiOperation({ summary: 'O usuário move a tarefa para uma coluna; o estado muda só se o papel da coluna impõe um' })
  @ApiBody({ schema: esquemaOpenApi(MoverColuna) })
  arrastar(@Param('id') id: string, @Param('tarefaId') tarefaId: string, @Body(new ZodPipe(MoverColuna)) corpo: z.infer<typeof MoverColuna>): Promise<TarefaDetalhe> {
    return this.quadros.arrastar(id, tarefaId, corpo);
  }
}
