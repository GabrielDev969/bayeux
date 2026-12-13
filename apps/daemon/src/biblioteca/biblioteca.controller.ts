import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery } from '@nestjs/swagger';
import {
  AdicionarAoProjeto,
  CopiarItem,
  CriarItem,
  CriarPerfil,
  FiltroBiblioteca,
  NomeItem,
  NovaVersaoItem,
  SelecaoConta,
  TipoItem,
  type BibliotecaDoProjeto,
  type DiffBiblioteca,
  type ItemBibliotecaDetalhe,
  type ListaBiblioteca,
  type PerfilStack,
  type VersoesItem,
} from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { BibliotecaProjetoService } from './biblioteca-projeto.service';
import { BibliotecaService } from './biblioteca.service';

const pipeTipo = new ZodPipe(TipoItem);
const pipeId = new ZodPipe(NomeItem);

@ApiBearerAuth()
// Os parâmetros usam `z.infer<...>` para o Swagger não tentar ler o schema zod como classe.
@Controller('biblioteca')
export class BibliotecaController {
  constructor(private readonly biblioteca: BibliotecaService) {}

  @Get()
  @ApiOperation({ summary: 'Itens e perfis de stack da biblioteca de uma conta (sem conta, a padrão geral)' })
  @ApiQuery({ name: 'contaId', required: false })
  @ApiQuery({ name: 'tipo', required: false, enum: TipoItem.options })
  @ApiQuery({ name: 'busca', required: false })
  listar(@Query(new ZodPipe(FiltroBiblioteca)) filtro: z.infer<typeof FiltroBiblioteca>): Promise<ListaBiblioteca> {
    return this.biblioteca.listar(filtro);
  }

  @Post('itens')
  @ApiOperation({ summary: 'Cria um item (padrão, skill, agente ou equipe) com bayeux.item.json e o conteúdo' })
  @ApiBody({ schema: esquemaOpenApi(CriarItem) })
  criar(@Body(new ZodPipe(CriarItem)) corpo: z.infer<typeof CriarItem>): Promise<ItemBibliotecaDetalhe> {
    return this.biblioteca.criar(corpo);
  }

  @Post('perfis')
  @ApiOperation({ summary: 'Cria um perfil de stack (itens dele sobrescrevem os globais nos projetos dessas linguagens)' })
  @ApiBody({ schema: esquemaOpenApi(CriarPerfil) })
  criarPerfil(@Body(new ZodPipe(CriarPerfil)) corpo: z.infer<typeof CriarPerfil>): Promise<PerfilStack> {
    return this.biblioteca.criarPerfil(corpo);
  }

  @Get('itens/:tipo/:id')
  @ApiOperation({ summary: 'Metadados e conteúdo de um item' })
  @ApiQuery({ name: 'contaId', required: false })
  @ApiQuery({ name: 'perfil', required: false })
  detalhe(
    @Param('tipo', pipeTipo) tipo: z.infer<typeof TipoItem>,
    @Param('id', pipeId) id: string,
    @Query(new ZodPipe(SelecaoConta)) q: z.infer<typeof SelecaoConta>,
  ): Promise<ItemBibliotecaDetalhe> {
    return this.biblioteca.detalhe(tipo, id, q.contaId, q.perfil);
  }

  @Put('itens/:tipo/:id')
  @ApiOperation({ summary: 'Publica uma nova versão (sobe patch, minor ou major); a anterior fica no histórico' })
  @ApiBody({ schema: esquemaOpenApi(NovaVersaoItem) })
  novaVersao(
    @Param('tipo', pipeTipo) tipo: z.infer<typeof TipoItem>,
    @Param('id', pipeId) id: string,
    @Body(new ZodPipe(NovaVersaoItem)) corpo: z.infer<typeof NovaVersaoItem>,
  ): Promise<ItemBibliotecaDetalhe> {
    return this.biblioteca.novaVersao(tipo, id, corpo);
  }

  @Delete('itens/:tipo/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove o item da biblioteca (as cópias nos projetos ficam)' })
  @ApiQuery({ name: 'contaId', required: false })
  @ApiQuery({ name: 'perfil', required: false })
  remover(
    @Param('tipo', pipeTipo) tipo: z.infer<typeof TipoItem>,
    @Param('id', pipeId) id: string,
    @Query(new ZodPipe(SelecaoConta)) q: z.infer<typeof SelecaoConta>,
  ): Promise<void> {
    return this.biblioteca.remover(tipo, id, q.contaId, q.perfil);
  }

  @Get('itens/:tipo/:id/versoes')
  @ApiOperation({ summary: 'Versões publicadas do item, da mais nova para a mais antiga' })
  @ApiQuery({ name: 'contaId', required: false })
  @ApiQuery({ name: 'perfil', required: false })
  versoes(
    @Param('tipo', pipeTipo) tipo: z.infer<typeof TipoItem>,
    @Param('id', pipeId) id: string,
    @Query(new ZodPipe(SelecaoConta)) q: z.infer<typeof SelecaoConta>,
  ): Promise<VersoesItem> {
    return this.biblioteca.versoes(tipo, id, q.contaId, q.perfil);
  }

  @Post('itens/:tipo/:id/copiar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Copia o item para a biblioteca de outra conta' })
  @ApiBody({ schema: esquemaOpenApi(CopiarItem) })
  copiar(
    @Param('tipo', pipeTipo) tipo: z.infer<typeof TipoItem>,
    @Param('id', pipeId) id: string,
    @Body(new ZodPipe(CopiarItem)) corpo: z.infer<typeof CopiarItem>,
  ): Promise<ItemBibliotecaDetalhe> {
    return this.biblioteca.copiar(tipo, id, corpo);
  }
}

@ApiBearerAuth()
@Controller('projetos/:id/biblioteca')
export class BibliotecaProjetoController {
  constructor(private readonly biblioteca: BibliotecaProjetoService) {}

  @Get()
  @ApiOperation({ summary: 'Linguagens detectadas, sugestões da biblioteca, itens instalados (com aviso de versão nova) e itens próprios do projeto' })
  estado(@Param('id') id: string): Promise<BibliotecaDoProjeto> {
    return this.biblioteca.estado(id);
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Copia o item para .bayeux/, registra id@versao no bayeux.json e regenera o .claude/' })
  @ApiBody({ schema: esquemaOpenApi(AdicionarAoProjeto) })
  adicionar(@Param('id') id: string, @Body(new ZodPipe(AdicionarAoProjeto)) corpo: z.infer<typeof AdicionarAoProjeto>): Promise<BibliotecaDoProjeto> {
    return this.biblioteca.adicionar(id, corpo);
  }

  @Get(':tipo/:itemId/diff')
  @ApiOperation({ summary: 'Diff entre a cópia do projeto e a versão que a biblioteca tem hoje' })
  diff(@Param('id') id: string, @Param('tipo', pipeTipo) tipo: z.infer<typeof TipoItem>, @Param('itemId', pipeId) itemId: string): Promise<DiffBiblioteca> {
    return this.biblioteca.diff(id, tipo, itemId);
  }

  @Post(':tipo/:itemId/atualizar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Aplica a versão nova da biblioteca no projeto (sobrescreve a cópia)' })
  atualizar(@Param('id') id: string, @Param('tipo', pipeTipo) tipo: z.infer<typeof TipoItem>, @Param('itemId', pipeId) itemId: string): Promise<BibliotecaDoProjeto> {
    return this.biblioteca.atualizar(id, tipo, itemId);
  }

  @Delete(':tipo/:itemId')
  @ApiOperation({ summary: 'Tira o item do projeto (apaga a cópia em .bayeux/ e o registro no bayeux.json)' })
  remover(@Param('id') id: string, @Param('tipo', pipeTipo) tipo: z.infer<typeof TipoItem>, @Param('itemId', pipeId) itemId: string): Promise<BibliotecaDoProjeto> {
    return this.biblioteca.remover(id, tipo, itemId);
  }
}
