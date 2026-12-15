import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery } from '@nestjs/swagger';
import {
  AssumirArquivo,
  FormularioProjeto,
  GerarInstrucoes,
  LerArquivo,
  MudarGerarArquivos,
  SalvarArquivo,
  TrazerParaFonte,
  type Comparacao,
  type ConteudoArquivo,
  type DadosProjetoMd,
  type ListaInstrucoes,
  type PreviaAssumir,
  type PreviaSemArquivos,
  type RelatorioGeracao,
  type ResultadoSalvar,
} from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { InstrucoesService } from './instrucoes.service';

@ApiBearerAuth()
// Os parâmetros usam `z.infer<...>` para o Swagger não tentar ler o schema zod como classe.
@Controller('projetos/:id/instrucoes')
export class InstrucoesController {
  constructor(private readonly instrucoes: InstrucoesService) {}

  @Post('gerar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Gera ou atualiza AGENTS.md, .bayeux/ e o adaptador do Claude Code; não sobrescreve gerados editados à mão nem arquivos de fora' })
  @ApiBody({ schema: esquemaOpenApi(GerarInstrucoes), required: false })
  gerar(@Param('id') id: string, @Body(new ZodPipe(GerarInstrucoes.default({}))) corpo: z.infer<typeof GerarInstrucoes>): Promise<RelatorioGeracao> {
    return this.instrucoes.gerar(id, corpo.sobrescrever);
  }

  @Get()
  @ApiOperation({ summary: 'Fontes e gerados, com o estado de cada um' })
  listar(@Param('id') id: string): Promise<ListaInstrucoes> {
    return this.instrucoes.listar(id);
  }

  @Get('arquivo')
  @ApiOperation({ summary: 'Conteúdo e estado de um arquivo de instruções' })
  @ApiQuery({ name: 'caminho', required: true })
  ler(@Param('id') id: string, @Query(new ZodPipe(LerArquivo)) q: z.infer<typeof LerArquivo>): Promise<ConteudoArquivo> {
    return this.instrucoes.ler(id, q.caminho);
  }

  @Put('arquivo')
  @ApiOperation({ summary: 'Salva uma fonte (cria agente ou skill novos) e regenera os adaptadores' })
  @ApiBody({ schema: esquemaOpenApi(SalvarArquivo) })
  salvar(@Param('id') id: string, @Body(new ZodPipe(SalvarArquivo)) corpo: z.infer<typeof SalvarArquivo>): Promise<ResultadoSalvar> {
    return this.instrucoes.salvar(id, corpo.caminho, corpo.conteudo);
  }

  @Get('comparar')
  @ApiOperation({ summary: 'O que o Bayeux geraria × o que está no disco, para o diff' })
  @ApiQuery({ name: 'caminho', required: true })
  comparar(@Param('id') id: string, @Query(new ZodPipe(LerArquivo)) q: z.infer<typeof LerArquivo>): Promise<Comparacao> {
    return this.instrucoes.comparar(id, q.caminho);
  }

  @Post('trazer-para-fonte')
  @HttpCode(200)
  @ApiOperation({ summary: 'Leva a edição feita à mão num gerado para a fonte e regenera' })
  @ApiBody({ schema: esquemaOpenApi(TrazerParaFonte) })
  trazerParaFonte(@Param('id') id: string, @Body(new ZodPipe(TrazerParaFonte)) corpo: z.infer<typeof TrazerParaFonte>): Promise<RelatorioGeracao> {
    return this.instrucoes.trazerParaFonte(id, corpo.caminho);
  }

  @Get('assumir/previa')
  @ApiOperation({ summary: 'Prévia de assumir um arquivo de fora: o arquivo de hoje e o que o Bayeux passaria a gerar (nada é gravado)' })
  @ApiQuery({ name: 'caminho', required: true })
  previaAssumir(@Param('id') id: string, @Query(new ZodPipe(LerArquivo)) q: z.infer<typeof LerArquivo>): Promise<PreviaAssumir> {
    return this.instrucoes.previaAssumir(id, q.caminho);
  }

  @Post('assumir')
  @HttpCode(200)
  @ApiOperation({ summary: 'Deixa o Bayeux cuidar de um arquivo de fora: importa para a fonte, passa a gerá-lo e regenera' })
  @ApiBody({ schema: esquemaOpenApi(AssumirArquivo) })
  assumir(@Param('id') id: string, @Body(new ZodPipe(AssumirArquivo)) corpo: z.infer<typeof AssumirArquivo>): Promise<RelatorioGeracao> {
    return this.instrucoes.assumir(id, corpo.caminho);
  }

  @Put('gerar-arquivos')
  @ApiOperation({ summary: 'Liga ou desliga a geração do .claude/ no projeto (desligada, agentes e skills vão às sessões do app na hora)' })
  @ApiBody({ schema: esquemaOpenApi(MudarGerarArquivos) })
  mudarGerarArquivos(@Param('id') id: string, @Body(new ZodPipe(MudarGerarArquivos)) corpo: z.infer<typeof MudarGerarArquivos>): Promise<RelatorioGeracao> {
    return this.instrucoes.mudarGerarArquivos(id, corpo.gerarArquivos);
  }

  @Get('sem-arquivos')
  @ApiOperation({ summary: 'Prévia de desligar a geração: o que sai do projeto e o que fica (editado à mão)' })
  previaSemArquivos(@Param('id') id: string): Promise<PreviaSemArquivos> {
    return this.instrucoes.previaSemArquivos(id);
  }

  @Get('projeto')
  @ApiOperation({ summary: 'Campos do .bayeux/projeto.md (o que é, objetivo, público) e a stack detectada' })
  lerProjeto(@Param('id') id: string): Promise<DadosProjetoMd> {
    return this.instrucoes.lerProjetoMd(id);
  }

  @Put('projeto')
  @ApiOperation({ summary: 'Grava os campos do .bayeux/projeto.md' })
  @ApiBody({ schema: esquemaOpenApi(FormularioProjeto) })
  gravarProjeto(@Param('id') id: string, @Body(new ZodPipe(FormularioProjeto)) corpo: z.infer<typeof FormularioProjeto>): Promise<DadosProjetoMd> {
    return this.instrucoes.gravarProjetoMd(id, corpo);
  }
}
