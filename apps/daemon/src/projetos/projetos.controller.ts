import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { AbrirProjeto, CriarProjeto, EscolhaConta, FiltroProjetos, MudarProjeto, type Projeto, type ProjetoDetalhe } from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { ProjetosService } from './projetos.service';

@ApiBearerAuth()
@Controller('projetos')
export class ProjetosController {
  constructor(private readonly projetos: ProjetosService) {}

  @Get()
  @ApiOperation({ summary: 'Lista os projetos recentes (mais recente primeiro); `contaId` filtra pela conta do projeto' })
  @ApiQuery({ name: 'contaId', required: false })
  listar(@Query(new ZodPipe(FiltroProjetos)) filtro: z.infer<typeof FiltroProjetos>): Projeto[] {
    return this.projetos.listar(filtro.contaId);
  }

  @Patch(':id/conta')
  @ApiOperation({ summary: 'Troca a conta do projeto (null volta à padrão); vale para as conversas novas' })
  @ApiBody({ schema: esquemaOpenApi(EscolhaConta) })
  mudarConta(@Param('id') id: string, @Body(new ZodPipe(EscolhaConta)) corpo: z.infer<typeof EscolhaConta>): Projeto {
    return this.projetos.mudarConta(id, corpo.contaId);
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

  @Patch(':id')
  @ApiOperation({ summary: 'Repositório de workspace aberto sozinho: liga ou desliga os vizinhos só para leitura nas sessões' })
  @ApiBody({ schema: esquemaOpenApi(MudarProjeto) })
  mudar(@Param('id') id: string, @Body(new ZodPipe(MudarProjeto)) corpo: MudarProjeto): Promise<ProjetoDetalhe> {
    return this.projetos.mudar(id, corpo);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove da lista de recentes (não apaga a pasta)' })
  remover(@Param('id') id: string): void {
    this.projetos.remover(id);
  }
}
