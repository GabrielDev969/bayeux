import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import { AbrirProjeto, CriarProjeto, type Projeto, type ProjetoDetalhe } from '@bayeux/core';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { ProjetosService } from './projetos.service';

@ApiBearerAuth()
@Controller('projetos')
export class ProjetosController {
  constructor(private readonly projetos: ProjetosService) {}

  @Get()
  @ApiOperation({ summary: 'Lista os projetos recentes (mais recente primeiro)' })
  listar(): Projeto[] {
    return this.projetos.listar();
  }

  @Post('abrir')
  @HttpCode(200)
  @ApiOperation({ summary: 'Abre uma pasta existente; cria .bayeux/ e bayeux.json se não existirem' })
  @ApiBody({ schema: esquemaOpenApi(AbrirProjeto) })
  abrir(@Body(new ZodPipe(AbrirProjeto)) corpo: AbrirProjeto): Promise<ProjetoDetalhe> {
    return this.projetos.abrir(corpo.caminho);
  }

  @Post('criar')
  @ApiOperation({ summary: 'Cria <caminho>/<nome> já com a estrutura inicial' })
  @ApiBody({ schema: esquemaOpenApi(CriarProjeto) })
  criar(@Body(new ZodPipe(CriarProjeto)) corpo: CriarProjeto): Promise<ProjetoDetalhe> {
    return this.projetos.criar(corpo.caminho, corpo.nome);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Dados do projeto e do manifesto' })
  obter(@Param('id') id: string): Promise<ProjetoDetalhe> {
    return this.projetos.obter(id);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove da lista de recentes (não apaga a pasta)' })
  remover(@Param('id') id: string): void {
    this.projetos.remover(id);
  }
}
