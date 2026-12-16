import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery } from '@nestjs/swagger';
import {
  EditarCamposTarefa,
  EscolhaConta,
  CriarTarefa,
  ConversaPedido,
  DiffPedido,
  DiffVersoesPedido,
  EditarPrompt,
  EnviarMensagemPedido,
  FiltroTarefas,
  FormularioTarefa,
  MudarEconomiaTarefa,
  MudarStatus,
  type PromptGerado,
  type VersaoPedido,
  type Tarefa,
  type TarefaDetalhe,
} from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { PedidoService } from './pedido.service';
import { TarefasService } from './tarefas.service';

@ApiBearerAuth()
// Os parâmetros usam `z.infer<...>` para o Swagger não tentar ler o schema zod como classe.
@Controller('projetos/:id/tarefas')
export class TarefasController {
  constructor(
    private readonly tarefas: TarefasService,
    private readonly pedido: PedidoService,
  ) {}

  @Post('prompt')
  @HttpCode(200)
  @ApiOperation({ summary: 'Prévia do prompt e sugestão de complexidade a partir do formulário (não grava nada)' })
  @ApiBody({ schema: esquemaOpenApi(FormularioTarefa) })
  gerarPrompt(@Param('id') id: string, @Body(new ZodPipe(FormularioTarefa)) form: z.infer<typeof FormularioTarefa>): Promise<PromptGerado> {
    return this.tarefas.gerarPrompt(id, form);
  }

  @Post()
  @ApiOperation({ summary: 'Cria a tarefa (status Na fila), a pasta .bayeux/tarefas/T-xxx-slug/ e guarda o prompt no histórico' })
  @ApiBody({ schema: esquemaOpenApi(CriarTarefa) })
  criar(@Param('id') id: string, @Body(new ZodPipe(CriarTarefa)) corpo: z.infer<typeof CriarTarefa>): Promise<TarefaDetalhe> {
    return this.tarefas.criar(id, corpo);
  }

  @Get()
  @ApiOperation({ summary: 'Tarefas do projeto, por número, com filtro opcional por status' })
  @ApiQuery({ name: 'status', required: false })
  listar(@Param('id') id: string, @Query(new ZodPipe(FiltroTarefas)) filtro: z.infer<typeof FiltroTarefas>): Tarefa[] {
    return this.tarefas.listar(id, filtro.status, filtro.contaId);
  }

  @Get(':tarefaId')
  @ApiOperation({ summary: 'Uma tarefa com as etapas e o histórico de status' })
  obter(@Param('id') id: string, @Param('tarefaId') tarefaId: string): TarefaDetalhe {
    return this.tarefas.obter(id, tarefaId);
  }

  @Patch(':tarefaId/status')
  @ApiOperation({ summary: 'Muda o status à mão (qualquer status para qualquer outro); fica no histórico com origem usuario' })
  @ApiBody({ schema: esquemaOpenApi(MudarStatus) })
  mudarStatus(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(MudarStatus)) corpo: z.infer<typeof MudarStatus>,
  ): Promise<TarefaDetalhe> {
    return this.tarefas.mudarStatus(id, tarefaId, corpo.status);
  }

  @Patch(':tarefaId/economia')
  @ApiOperation({ summary: 'Modelo, esforço e servidores MCP da tarefa (null = automático ou padrão do projeto); vale para a próxima conversa' })
  @ApiBody({ schema: esquemaOpenApi(MudarEconomiaTarefa) })
  mudarEconomia(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(MudarEconomiaTarefa)) corpo: z.infer<typeof MudarEconomiaTarefa>,
  ): TarefaDetalhe {
    return this.tarefas.mudarEconomia(id, tarefaId, corpo);
  }

  @Patch(':tarefaId/campos')
  @ApiOperation({ summary: 'Muda os campos da tarefa (labels, datas, prioridade, tamanho, pontos, tipo no board); só os enviados mudam' })
  @ApiBody({ schema: esquemaOpenApi(EditarCamposTarefa) })
  editarCampos(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(EditarCamposTarefa)) corpo: z.infer<typeof EditarCamposTarefa>,
  ): TarefaDetalhe {
    return this.tarefas.editarCampos(id, tarefaId, corpo, 'usuario');
  }

  @Patch(':tarefaId/conta')
  @ApiOperation({ summary: 'Troca a conta da tarefa (null usa a do projeto); vale para a próxima conversa' })
  @ApiBody({ schema: esquemaOpenApi(EscolhaConta) })
  mudarConta(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(EscolhaConta)) corpo: z.infer<typeof EscolhaConta>,
  ): TarefaDetalhe {
    return this.tarefas.mudarConta(id, tarefaId, corpo.contaId);
  }

  @Put(':tarefaId/prompt')
  @ApiOperation({ summary: 'Salva o prompt editado: regrava pedido.md e guarda a versão em .bayeux/prompts/' })
  @ApiBody({ schema: esquemaOpenApi(EditarPrompt) })
  editarPrompt(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(EditarPrompt)) corpo: z.infer<typeof EditarPrompt>,
  ): Promise<TarefaDetalhe> {
    return this.tarefas.editarPrompt(id, tarefaId, corpo.prompt);
  }

  @Get(':tarefaId/pedido/conversa')
  @ApiOperation({ summary: 'A conversa sobre o pedido (vazia se ainda não começou)' })
  conversa(@Param('id') id: string, @Param('tarefaId') tarefaId: string): Promise<ConversaPedido> {
    return this.pedido.obter(id, tarefaId);
  }

  @Post(':tarefaId/pedido/conversa')
  @ApiOperation({ summary: 'Manda uma mensagem sobre o pedido; a IA responde e pode propor um pedido novo (não grava nada)' })
  @ApiBody({ schema: esquemaOpenApi(EnviarMensagemPedido) })
  conversar(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(EnviarMensagemPedido)) corpo: z.infer<typeof EnviarMensagemPedido>,
  ): Promise<ConversaPedido> {
    return this.pedido.conversar(id, tarefaId, corpo.texto);
  }

  @Post(':tarefaId/pedido/conversa/aceitar')
  @ApiOperation({ summary: 'Aceita a proposta: grava o pedido.md pelo editarPrompt (versão em .bayeux/prompts/) e marca o aceite' })
  aceitarPedido(@Param('id') id: string, @Param('tarefaId') tarefaId: string): Promise<ConversaPedido> {
    return this.pedido.aceitar(id, tarefaId);
  }

  @Post(':tarefaId/pedido/conversa/bom')
  @ApiOperation({ summary: 'Marca "o pedido está bom": o aceite sem proposta' })
  pedidoBom(@Param('id') id: string, @Param('tarefaId') tarefaId: string): Promise<ConversaPedido> {
    return this.pedido.bom(id, tarefaId);
  }

  @Post(':tarefaId/pedido/desfazer')
  @ApiOperation({ summary: 'Volta o pedido ao texto da versão anterior (pelo editarPrompt)' })
  desfazerPedido(@Param('id') id: string, @Param('tarefaId') tarefaId: string): Promise<TarefaDetalhe> {
    return this.pedido.desfazer(id, tarefaId);
  }

  @Get(':tarefaId/pedido/versoes')
  @ApiOperation({ summary: 'Versões do pedido guardadas em .bayeux/prompts/, da mais antiga para a mais nova' })
  versoes(@Param('id') id: string, @Param('tarefaId') tarefaId: string): Promise<VersaoPedido[]> {
    return this.pedido.versoes(id, tarefaId);
  }

  @Get(':tarefaId/pedido/versoes/diff')
  @ApiOperation({ summary: 'Diff de linhas entre duas versões do pedido (de e para são nomes da lista de versões)' })
  @ApiQuery({ name: 'de' })
  @ApiQuery({ name: 'para' })
  diffVersoes(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Query(new ZodPipe(DiffVersoesPedido)) q: z.infer<typeof DiffVersoesPedido>,
  ): Promise<DiffPedido> {
    return this.pedido.diff(id, tarefaId, q.de, q.para);
  }
}
