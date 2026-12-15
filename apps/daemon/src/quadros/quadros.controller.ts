import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import {
  ConfigurarBoard,
  EnviarAoGithub,
  type PreviaEnvio,
  type ResultadoEnvio,
  CriarColuna,
  LigarBoard,
  type PropostaBoard,
  type ResultadoLeituraBoard,
  EditarColuna,
  MoverColuna,
  TirarColuna,
  type Coluna,
  type ListaQuadros,
  type QuadroBoard,
  type ResultadoSincronizacaoBoard,
  type TarefaDetalhe,
} from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { BoardService } from './board.service';
import { EnvioService } from './envio.service';
import { QuadrosService } from './quadros.service';
import { SincronizacaoBoardService } from './sincronizacao.service';

@ApiBearerAuth()
@Controller('projetos/:id')
export class QuadrosController {
  constructor(
    private readonly quadros: QuadrosService,
    private readonly board: BoardService,
    private readonly envio: EnvioService,
    private readonly sincronizacao: SincronizacaoBoardService,
  ) {}

  @Get('quadros')
  @ApiOperation({
    summary:
      'Quadros do projeto (o local "Só no Bayeux" e os do GitHub) com as colunas; o repositório de um workspace usa os do workspace',
  })
  async listar(@Param('id') id: string): Promise<ListaQuadros> {
    return { quadros: await this.quadros.quadros(id) };
  }

  @Post('quadros/:quadroId/colunas')
  @ApiOperation({ summary: 'Cria uma coluna no quadro local (no quadro do GitHub: 400)' })
  @ApiBody({ schema: esquemaOpenApi(CriarColuna) })
  criarColuna(
    @Param('id') id: string,
    @Param('quadroId') quadroId: string,
    @Body(new ZodPipe(CriarColuna)) corpo: z.infer<typeof CriarColuna>,
  ): Coluna {
    return this.quadros.criarColuna(id, quadroId, corpo);
  }

  @Patch('colunas/:colunaId')
  @ApiOperation({ summary: 'Muda nome, cor, papel ou ordem de uma coluna do quadro local' })
  @ApiBody({ schema: esquemaOpenApi(EditarColuna) })
  editarColuna(
    @Param('id') id: string,
    @Param('colunaId') colunaId: string,
    @Body(new ZodPipe(EditarColuna)) corpo: z.infer<typeof EditarColuna>,
  ): Coluna {
    return this.quadros.editarColuna(id, colunaId, corpo);
  }

  @Delete('colunas/:colunaId')
  @ApiOperation({
    summary: 'Tira uma coluna do quadro local; com tarefas nela, `moverPara` é obrigatório (409)',
  })
  @ApiBody({ schema: esquemaOpenApi(TirarColuna) })
  tirarColuna(
    @Param('id') id: string,
    @Param('colunaId') colunaId: string,
    @Body() corpo: unknown,
  ): QuadroBoard {
    return this.quadros.tirarColuna(id, colunaId, new ZodPipe(TirarColuna).transform(corpo ?? {}));
  }

  @Patch('tarefas/:tarefaId/coluna')
  @ApiOperation({
    summary:
      'O usuário move a tarefa para uma coluna; o estado muda só se o papel da coluna impõe um. 409 em board sem configurar ou só de leitura',
  })
  @ApiBody({ schema: esquemaOpenApi(MoverColuna) })
  arrastar(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(MoverColuna)) corpo: z.infer<typeof MoverColuna>,
  ): Promise<TarefaDetalhe> {
    return this.quadros.arrastar(id, tarefaId, corpo);
  }

  @Post('board')
  @ApiOperation({
    summary:
      'Liga um GitHub Project como quadro (sem configurar): lê colunas, campos, padrão e permissões e leva as tarefas já importadas; 409 se já está ligado',
  })
  @ApiBody({ schema: esquemaOpenApi(LigarBoard) })
  ligar(
    @Param('id') id: string,
    @Body(new ZodPipe(LigarBoard)) corpo: z.infer<typeof LigarBoard>,
  ): Promise<ResultadoLeituraBoard> {
    return this.board.ligar(id, corpo);
  }

  @Post('board/sincronizar')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Lê agora as issues ligadas nos boards do projeto e traz o que mudou lá (coluna e campos, sem mexer no estado interno); a tela chama ao focar a janela',
  })
  async sincronizar(@Param('id') id: string): Promise<ResultadoSincronizacaoBoard> {
    return { mudadas: await this.sincronizacao.verificar(id) };
  }

  @Get('board/:quadroId/proposta')
  @ApiOperation({
    summary:
      'Proposta de configuração do board: papel de cada coluna, destinos, reserva e correspondência dos campos',
  })
  proposta(@Param('id') id: string, @Param('quadroId') quadroId: string): Promise<PropostaBoard> {
    return this.board.proposta(id, quadroId);
  }

  @Put('board/:quadroId/configuracao')
  @ApiOperation({
    summary:
      'Confirma a configuração do board (papéis, destinos, reserva, campos) e põe as tarefas ligadas na coluna do Status do board',
  })
  @ApiBody({ schema: esquemaOpenApi(ConfigurarBoard) })
  configurar(
    @Param('id') id: string,
    @Param('quadroId') quadroId: string,
    @Body(new ZodPipe(ConfigurarBoard)) corpo: z.infer<typeof ConfigurarBoard>,
  ): Promise<QuadroBoard> {
    return this.board.configurar(id, quadroId, corpo);
  }

  @Post('board/:quadroId/ler')
  @ApiOperation({
    summary:
      'Ler de novo: atualiza colunas, campos, visões, padrão e permissões do board e religa as issues das tarefas que estão nele',
  })
  lerDeNovo(
    @Param('id') id: string,
    @Param('quadroId') quadroId: string,
  ): Promise<ResultadoLeituraBoard> {
    return this.board.lerDeNovo(id, quadroId);
  }

  @Delete('board/:quadroId')
  @ApiOperation({ summary: 'Tira o board do projeto; as tarefas e as issues ficam' })
  tirar(@Param('id') id: string, @Param('quadroId') quadroId: string): void {
    this.board.tirar(id, quadroId);
  }

  @Get('tarefas/:tarefaId/github')
  @ApiOperation({
    summary:
      'Prévia do envio ao GitHub: uma issue por repositório da tarefa, com modelo, labels, milestones e quadros para escolher',
  })
  previaEnvio(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Query('quadroId') quadroId?: string,
  ): Promise<PreviaEnvio> {
    return this.envio.previa(id, tarefaId, quadroId);
  }

  @Post('tarefas/:tarefaId/github')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Envia a tarefa ao GitHub: cria as issues, põe no Project e preenche os campos; o que falhar vem em `faltam` e o envio de novo retoma sem recriar',
  })
  @ApiBody({ schema: esquemaOpenApi(EnviarAoGithub) })
  enviar(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(EnviarAoGithub)) corpo: z.infer<typeof EnviarAoGithub>,
  ): Promise<ResultadoEnvio> {
    return this.envio.enviar(id, tarefaId, corpo);
  }
}
