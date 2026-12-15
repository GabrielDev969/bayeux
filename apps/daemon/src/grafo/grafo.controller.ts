import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery } from '@nestjs/swagger';
import {
  ArquivosAlterados,
  BuscaGrafo,
  FiltroGrafo,
  IndexarGrafo,
  type ArvoreLocalWorkspace,
  type EstadoIndexacao,
  type Grafo,
  type NoDetalhe,
  type NoResumo,
  type NoResumoWorkspace,
  type RamoLocal,
  type ResultadoArquivosAlterados,
} from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { GrafoService } from './grafo.service';

@ApiBearerAuth()
// Os parâmetros usam `z.infer<...>` para o Swagger não tentar ler o schema zod como classe.
@Controller('projetos/:id/grafo')
export class GrafoController {
  constructor(private readonly grafo: GrafoService) {}

  @Post('indexar')
  @HttpCode(202)
  @ApiOperation({ summary: 'Indexa o projeto em segundo plano (incremental; `completo` reanalisa tudo)' })
  @ApiBody({ schema: esquemaOpenApi(IndexarGrafo), required: false })
  indexar(@Param('id') id: string, @Body(new ZodPipe(IndexarGrafo.default({}))) corpo: z.infer<typeof IndexarGrafo>): EstadoIndexacao {
    return this.grafo.indexar(id, corpo.completo ?? false);
  }

  @Get()
  @ApiOperation({ summary: 'Nós (resumo) e arestas do grafo, com filtro opcional por tipo' })
  @ApiQuery({ name: 'tipos', required: false, description: 'Tipos separados por vírgula, ex.: tela,entidade' })
  obter(@Param('id') id: string, @Query(new ZodPipe(FiltroGrafo)) filtro: z.infer<typeof FiltroGrafo>): Grafo {
    return this.grafo.obterGrafo(id, filtro.tipos);
  }

  @Get('busca')
  @ApiOperation({ summary: 'Busca nós por nome ou id (sem diferenciar maiúsculas e acentos); no workspace, em todos os repositórios' })
  @ApiQuery({ name: 'q', required: true })
  buscar(@Param('id') id: string, @Query(new ZodPipe(BuscaGrafo)) busca: z.infer<typeof BuscaGrafo>): NoResumo[] | NoResumoWorkspace[] {
    return this.grafo.buscar(id, busca.q, true);
  }

  @Get('arvore-local')
  @ApiOperation({ summary: 'Telas com seus componentes e as rotas de API que alcançam (seletor "Onde" das tarefas); no workspace, a de cada repositório' })
  arvoreLocal(@Param('id') id: string): RamoLocal[] | ArvoreLocalWorkspace {
    return this.grafo.arvoreLocal(id, true);
  }

  @Get('nos/:noId')
  @ApiOperation({ summary: 'Um nó com a nota, os arquivos com linhas e as ligações de entrada e saída' })
  obterNo(@Param('id') id: string, @Param('noId') noId: string): Promise<NoDetalhe> {
    return this.grafo.obterNo(id, noId);
  }
}

@ApiBearerAuth()
@Controller('grafo')
export class AvisosGrafoController {
  constructor(private readonly grafo: GrafoService) {}

  @Post('arquivos-alterados')
  @HttpCode(202)
  @ApiOperation({ summary: 'Usada pelo hook PostToolUse do Claude Code: marca os nós dos arquivos editados e agenda a reindexação' })
  @ApiBody({ schema: esquemaOpenApi(ArquivosAlterados) })
  async arquivosAlterados(@Body(new ZodPipe(ArquivosAlterados)) corpo: z.infer<typeof ArquivosAlterados>): Promise<ResultadoArquivosAlterados> {
    return { projetos: await this.grafo.arquivosAlterados(corpo.caminhos) };
  }
}
