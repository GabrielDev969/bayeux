import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { CorrigirPeloPr, EnviarMensagem, FiltroSessoes, IniciarSessao, MudarModo, RespostaPergunta, type DiffArquivo, type ImagemProva, type SessaoDetalhe, type SessaoResumo } from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { SessoesService } from './sessoes.service';

@ApiBearerAuth()
@Controller('projetos/:id/tarefas/:tarefaId/sessao')
export class SessaoTarefaController {
  constructor(private readonly sessoes: SessoesService) {}

  @Post()
  @ApiOperation({ summary: 'Inicia o agente na tarefa: sessão nova com o prompt da tarefa (409 se a tarefa já tiver conversa)' })
  @ApiBody({ schema: esquemaOpenApi(IniciarSessao), required: false })
  iniciar(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(IniciarSessao)) corpo: z.infer<typeof IniciarSessao>,
  ): Promise<SessaoDetalhe> {
    return this.sessoes.iniciar(id, tarefaId, corpo.modo, corpo.contaId);
  }

  @Get()
  @ApiOperation({ summary: 'Conversa da tarefa: sessão, mensagens e perguntas' })
  obter(@Param('id') id: string, @Param('tarefaId') tarefaId: string): SessaoDetalhe {
    return this.sessoes.obter(id, tarefaId);
  }

  @Post('mensagens')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mensagem do usuário: retoma a conversa ou entra na fila se o agente estiver trabalhando' })
  @ApiBody({ schema: esquemaOpenApi(EnviarMensagem) })
  enviar(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(EnviarMensagem)) corpo: z.infer<typeof EnviarMensagem>,
  ): Promise<SessaoDetalhe> {
    return this.sessoes.enviar(id, tarefaId, corpo.texto);
  }

  @Post('corrigir-pr')
  @HttpCode(200)
  @ApiOperation({ summary: 'Manda ao agente os comentários do PR para corrigir (citados como dado); a correção volta ao mesmo PR ao aprovar' })
  @ApiBody({ schema: esquemaOpenApi(CorrigirPeloPr) })
  corrigirPeloPr(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(CorrigirPeloPr)) corpo: z.infer<typeof CorrigirPeloPr>,
  ): Promise<SessaoDetalhe> {
    return this.sessoes.corrigirPeloPr(id, tarefaId, corpo);
  }

  @Post('perguntas/:perguntaId')
  @HttpCode(200)
  @ApiOperation({ summary: 'Responde uma pergunta ou permissão do agente (uma expirada retoma a conversa com a resposta)' })
  @ApiBody({ schema: esquemaOpenApi(RespostaPergunta) })
  responder(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Param('perguntaId') perguntaId: string,
    @Body(new ZodPipe(RespostaPergunta)) corpo: z.infer<typeof RespostaPergunta>,
  ): Promise<SessaoDetalhe> {
    return this.sessoes.responder(id, tarefaId, perguntaId, corpo);
  }

  @Post('modo')
  @HttpCode(200)
  @ApiOperation({ summary: 'Troca o modo de permissão (perguntar, aceitar-edicoes, plano, auto); com o agente trabalhando, vale a partir da próxima ação' })
  @ApiBody({ schema: esquemaOpenApi(MudarModo) })
  mudarModo(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(MudarModo)) corpo: z.infer<typeof MudarModo>,
  ): Promise<SessaoDetalhe> {
    return this.sessoes.mudarModo(id, tarefaId, corpo.modo);
  }

  @Get('entregas/:perguntaId/diff')
  @ApiOperation({ summary: 'Diff de um arquivo listado na entrega para revisão' })
  @ApiQuery({ name: 'arquivo', required: true })
  diff(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Param('perguntaId') perguntaId: string,
    @Query('arquivo') arquivo: string,
  ): Promise<DiffArquivo> {
    return this.sessoes.diffDaEntrega(id, tarefaId, perguntaId, String(arquivo ?? ''));
  }

  @Get('entregas/:perguntaId/provas/:arquivo')
  @ApiOperation({ summary: 'Print listado na entrega para revisão, em base64' })
  prova(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Param('perguntaId') perguntaId: string,
    @Param('arquivo') arquivo: string,
  ): Promise<ImagemProva> {
    return this.sessoes.provaDaEntrega(id, tarefaId, perguntaId, arquivo);
  }

  @Post('fundo/:fundoId/parar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Para um comando ou subagente que o agente deixou em segundo plano' })
  pararFundo(@Param('id') id: string, @Param('tarefaId') tarefaId: string, @Param('fundoId') fundoId: string): Promise<SessaoDetalhe> {
    return this.sessoes.pararFundo(id, tarefaId, fundoId);
  }

  @Post('interromper')
  @HttpCode(200)
  @ApiOperation({ summary: 'Interrompe o agente; uma mensagem nova retoma' })
  interromper(@Param('id') id: string, @Param('tarefaId') tarefaId: string): Promise<SessaoDetalhe> {
    return this.sessoes.interromper(id, tarefaId);
  }

  @Post('pausar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Pausa: interrompe se estiver rodando, compacta a conversa e grava resumo-sessao.md na pasta da tarefa' })
  pausar(@Param('id') id: string, @Param('tarefaId') tarefaId: string): Promise<SessaoDetalhe> {
    return this.sessoes.pausar(id, tarefaId);
  }
}

@ApiBearerAuth()
@Controller('sessoes')
export class SessoesController {
  constructor(private readonly sessoes: SessoesService) {}

  @Get()
  @ApiOperation({ summary: 'Sessões com a tarefa de cada uma, por estado (rodando,aguardando...) e projeto' })
  @ApiQuery({ name: 'estado', required: false, description: 'Estados separados por vírgula' })
  @ApiQuery({ name: 'projetoId', required: false })
  listar(@Query(new ZodPipe(FiltroSessoes)) filtro: z.infer<typeof FiltroSessoes>): SessaoResumo[] {
    return this.sessoes.listar(filtro);
  }
}
