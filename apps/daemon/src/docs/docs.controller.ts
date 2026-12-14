import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery } from '@nestjs/swagger';
import {
  GerarItemBiblioteca,
  type ItemGerado,
  AdicionarDocsAoProjeto,
  AjustarRascunho,
  ArquivosRascunho,
  ConsultaBuscaDocs,
  ConsultaLib,
  CriarPacoteDocs,
  ImportarDocs,
  DecidirVerificacaoPendente,
  MarcarVerificado,
  NomeItem,
  RefPacote,
  SalvarRascunho,
  VersaoPacote,
  type ComandoMcpDocs,
  type CriacaoDocs,
  type DocsDoProjeto,
  type ListaDocs,
  type PacoteDocs,
  type PacoteDocsDetalhe,
  type PreviaImportacao,
  type ResolucaoLib,
  type ResultadoBuscaDocs,
  type ResumoDocs,
} from '@bayeux/core';
import { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { comandoMcpDocs } from './comando-mcp';
import { DocsProjetoService } from './docs-projeto.service';
import { DocsService } from './docs.service';
import { GeradorItemService } from './gerador-item.service';
import { PesquisadorService } from './pesquisador.service';

const pipeId = new ZodPipe(NomeItem);
const pipeVersao = new ZodPipe(VersaoPacote);
const pipeUuid = new ZodPipe(z.uuid());
const CaminhoImportar = z.object({ caminho: z.string().min(1).max(4096) });

@ApiBearerAuth()
// Os parâmetros usam `z.infer<...>` para o Swagger não tentar ler o schema zod como classe.
@Controller('biblioteca/docs')
export class DocsController {
  constructor(
    private readonly docs: DocsService,
    private readonly projeto: DocsProjetoService,
    private readonly pesquisador: PesquisadorService,
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Pacotes de documentação instalados em ~/.bayeux/biblioteca/docs/' })
  listar(): Promise<ListaDocs> {
    return this.docs.listar();
  }

  // ── consultas (as mesmas das ferramentas MCP) ─────────────────────────────

  @Get('resolver')
  @ApiOperation({ summary: 'resolver_lib: o pacote mais adequado para a lib, na versão do projeto (exata → compatível → nenhum)' })
  @ApiQuery({ name: 'nome' })
  @ApiQuery({ name: 'versao', required: false })
  @ApiQuery({ name: 'projetoId', required: false })
  @ApiQuery({ name: 'pasta', required: false, description: 'Pasta onde o cliente MCP roda; acha o projeto registrado que a contém' })
  resolver(@Query(new ZodPipe(ConsultaLib)) q: z.infer<typeof ConsultaLib>): Promise<ResolucaoLib> {
    return this.projeto.resolver(q);
  }

  @Get('buscar')
  @ApiOperation({ summary: 'buscar_docs: só os trechos relevantes ao tema (FTS5/BM25)' })
  @ApiQuery({ name: 'nome' })
  @ApiQuery({ name: 'tema' })
  @ApiQuery({ name: 'limite', required: false })
  @ApiQuery({ name: 'versao', required: false })
  @ApiQuery({ name: 'projetoId', required: false })
  @ApiQuery({ name: 'pasta', required: false })
  buscar(@Query(new ZodPipe(ConsultaBuscaDocs)) q: z.infer<typeof ConsultaBuscaDocs>): Promise<ResultadoBuscaDocs> {
    return this.projeto.buscar(q);
  }

  @Get('resumo')
  @ApiOperation({ summary: 'ler_resumo: resumo.md e mudancas.md do pacote da lib' })
  @ApiQuery({ name: 'nome' })
  @ApiQuery({ name: 'versao', required: false })
  @ApiQuery({ name: 'projetoId', required: false })
  @ApiQuery({ name: 'pasta', required: false })
  resumo(@Query(new ZodPipe(ConsultaLib)) q: z.infer<typeof ConsultaLib>): Promise<ResumoDocs> {
    return this.projeto.lerResumo(q);
  }

  @Get('mcp-comando')
  @ApiOperation({ summary: 'Comando para ligar o servidor MCP bayeux-docs no Claude Code do terminal' })
  mcpComando(): ComandoMcpDocs {
    return comandoMcpDocs(this.opcoes.dirBase);
  }

  // ── criar a partir de link ou PDF ─────────────────────────────────────────

  @Get('criacoes')
  @ApiOperation({ summary: 'Pacotes sendo criados ou em prévia' })
  criacoes(): CriacaoDocs[] {
    return this.pesquisador.listar();
  }

  @Post('criacoes')
  @ApiOperation({ summary: 'Começa a criar um pacote a partir de um link (llms.txt ou páginas) ou PDF; o progresso chega pelo evento docs.criacao' })
  @ApiBody({ schema: esquemaOpenApi(CriarPacoteDocs) })
  criar(@Body(new ZodPipe(CriarPacoteDocs)) corpo: z.infer<typeof CriarPacoteDocs>): CriacaoDocs {
    return this.pesquisador.criar(corpo);
  }

  @Get('criacoes/:cid')
  @ApiOperation({ summary: 'Estado e rascunho de uma criação' })
  criacao(@Param('cid', pipeUuid) cid: string): CriacaoDocs {
    return this.pesquisador.obter(cid);
  }

  @Put('criacoes/:cid/arquivos')
  @ApiOperation({ summary: 'Substitui os arquivos do rascunho (edição e remoção na prévia)' })
  @ApiBody({ schema: esquemaOpenApi(ArquivosRascunho) })
  arquivos(@Param('cid', pipeUuid) cid: string, @Body(new ZodPipe(ArquivosRascunho)) corpo: z.infer<typeof ArquivosRascunho>): Promise<CriacaoDocs> {
    return this.pesquisador.atualizarArquivos(cid, corpo);
  }

  @Post('criacoes/:cid/ajustar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Pede um ajuste em linguagem natural; o resultado chega pelo evento docs.criacao' })
  @ApiBody({ schema: esquemaOpenApi(AjustarRascunho) })
  ajustar(@Param('cid', pipeUuid) cid: string, @Body(new ZodPipe(AjustarRascunho)) corpo: z.infer<typeof AjustarRascunho>): CriacaoDocs {
    return this.pesquisador.ajustar(cid, corpo);
  }

  @Post('criacoes/:cid/salvar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Instala o rascunho com verificado: false (409 com os achados do filtro, sem confirmação)' })
  @ApiBody({ schema: esquemaOpenApi(SalvarRascunho) })
  salvar(@Param('cid', pipeUuid) cid: string, @Body(new ZodPipe(SalvarRascunho)) corpo: z.infer<typeof SalvarRascunho>): Promise<PacoteDocs> {
    return this.pesquisador.salvar(cid, corpo);
  }

  @Delete('criacoes/:cid')
  @HttpCode(204)
  @ApiOperation({ summary: 'Cancela ou descarta a criação' })
  descartar(@Param('cid', pipeUuid) cid: string): Promise<void> {
    return this.pesquisador.descartar(cid);
  }

  // ── importar de uma pasta ─────────────────────────────────────────────────

  @Post('importar/previa')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confere uma pasta de pacote antes de instalar: manifesto, autor, checksum e achados do filtro' })
  @ApiBody({ schema: esquemaOpenApi(CaminhoImportar) })
  previaImportacao(@Body(new ZodPipe(CaminhoImportar)) corpo: z.infer<typeof CaminhoImportar>): Promise<PreviaImportacao> {
    return this.docs.previaImportacao(corpo.caminho);
  }

  @Post('importar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Instala um pacote de uma pasta: só com checksum que confere; entra como não verificado' })
  @ApiBody({ schema: esquemaOpenApi(ImportarDocs) })
  importar(@Body(new ZodPipe(ImportarDocs)) corpo: z.infer<typeof ImportarDocs>): Promise<PacoteDocs> {
    return this.docs.importar(corpo);
  }

  // ── um pacote ─────────────────────────────────────────────────────────────

  @Get(':id/:versao')
  @ApiOperation({ summary: 'Manifesto e conteúdo de um pacote' })
  detalhe(@Param('id', pipeId) id: string, @Param('versao', pipeVersao) versao: string): Promise<PacoteDocsDetalhe> {
    return this.docs.detalhe(id, versao);
  }

  @Delete(':id/:versao')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove o pacote (os projetos que o registram passam a mostrar "não instalado")' })
  remover(@Param('id', pipeId) id: string, @Param('versao', pipeVersao) versao: string): Promise<void> {
    return this.docs.remover(id, versao);
  }

  @Post(':id/:versao/verificado')
  @HttpCode(200)
  @ApiOperation({ summary: 'Marca como revisado pelo usuário (verificado: true) ou desfaz' })
  @ApiBody({ schema: esquemaOpenApi(MarcarVerificado) })
  verificado(
    @Param('id', pipeId) id: string,
    @Param('versao', pipeVersao) versao: string,
    @Body(new ZodPipe(MarcarVerificado)) corpo: z.infer<typeof MarcarVerificado>,
  ): Promise<PacoteDocs> {
    return this.docs.marcarVerificado(id, versao, corpo.verificado);
  }

  @Post(':id/:versao/verificacao-pendente')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirma (vira verificado) ou descarta a prova relatada pelo agente com exemplo_testado' })
  @ApiBody({ schema: esquemaOpenApi(DecidirVerificacaoPendente) })
  verificacaoPendente(
    @Param('id', pipeId) id: string,
    @Param('versao', pipeVersao) versao: string,
    @Body(new ZodPipe(DecidirVerificacaoPendente)) corpo: z.infer<typeof DecidirVerificacaoPendente>,
  ): Promise<PacoteDocs> {
    return this.docs.decidirVerificacaoPendente(id, versao, corpo.confirmar);
  }
}

@ApiBearerAuth()
@Controller('projetos/:id/docs')
export class DocsProjetoController {
  constructor(private readonly docs: DocsProjetoService) {}

  @Get()
  @ApiOperation({ summary: 'Pacotes registrados no bayeux.json (com aviso de faixa), sugestões pelas dependências e pedidos de "Criar pacote"' })
  estado(@Param('id') id: string): Promise<DocsDoProjeto> {
    return this.docs.estado(id);
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Registra o pacote (id@versao) em biblioteca.docs do bayeux.json e regenera as instruções' })
  @ApiBody({ schema: esquemaOpenApi(AdicionarDocsAoProjeto) })
  adicionar(@Param('id') id: string, @Body(new ZodPipe(AdicionarDocsAoProjeto)) corpo: z.infer<typeof AdicionarDocsAoProjeto>): Promise<DocsDoProjeto> {
    return this.docs.adicionar(id, corpo.ref);
  }

  @Delete('pedidos/:lib')
  @ApiOperation({ summary: 'Descarta um pedido de "Criar pacote"' })
  descartarPedido(@Param('id') id: string, @Param('lib') lib: string): Promise<DocsDoProjeto> {
    return this.docs.descartarPedido(id, lib);
  }

  @Delete(':ref')
  @ApiOperation({ summary: 'Tira o pacote do bayeux.json do projeto' })
  remover(@Param('id') id: string, @Param('ref', new ZodPipe(RefPacote)) ref: string): Promise<DocsDoProjeto> {
    return this.docs.remover(id, ref);
  }
}

@ApiBearerAuth()
@Controller('biblioteca/gerar')
export class GerarItemController {
  constructor(private readonly gerador: GeradorItemService) {}

  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Escreve com IA um item da biblioteca (skill, agente ou padrão) a partir de link, PDF ou texto; devolve o rascunho para revisar' })
  @ApiBody({ schema: esquemaOpenApi(GerarItemBiblioteca) })
  gerar(@Body(new ZodPipe(GerarItemBiblioteca)) corpo: GerarItemBiblioteca): Promise<ItemGerado> {
    return this.gerador.gerar(corpo);
  }
}
