import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import {
  AnalisarImportacao,
  AplicarImportacao,
  TirarGlobais,
  type AnaliseImportacao,
  type OrigensImportacao,
  type ResultadoImportacao,
  type ResultadoTirarGlobais,
} from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { ImportacaoService } from './importacao.service';

@ApiBearerAuth()
// Os parâmetros usam `z.infer<...>` para o Swagger não tentar ler o schema zod como classe.
@Controller('importacao')
export class ImportacaoController {
  constructor(private readonly importacao: ImportacaoService) {}

  @Get('origens')
  @ApiOperation({ summary: 'Pastas do Claude Code de onde importar (~/.claude/skills e ~/.claude/agents), em caminho absoluto' })
  origens(): Promise<OrigensImportacao> {
    return this.importacao.origens();
  }

  @Post('analisar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Lista as skills, agentes e regras das origens (só leitura) com a sugestão de destino da IA, caminhos fixos e achados do filtro de injeção' })
  @ApiBody({ schema: esquemaOpenApi(AnalisarImportacao) })
  analisar(@Body(new ZodPipe(AnalisarImportacao)) corpo: z.infer<typeof AnalisarImportacao>): Promise<AnaliseImportacao> {
    return this.importacao.analisar(corpo);
  }

  @Post('aplicar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Copia os itens confirmados para as fontes do workspace (e gera na raiz) ou para a biblioteca global; nada é apagado na origem' })
  @ApiBody({ schema: esquemaOpenApi(AplicarImportacao) })
  aplicar(@Body(new ZodPipe(AplicarImportacao)) corpo: z.infer<typeof AplicarImportacao>): Promise<ResultadoImportacao> {
    return this.importacao.aplicar(corpo);
  }

  @Post('tirar-globais')
  @HttpCode(200)
  @ApiOperation({ summary: 'Move skills e agentes de ~/.claude para a lixeira do Bayeux (<base>/lixeira/<carimbo>/), recuperável' })
  @ApiBody({ schema: esquemaOpenApi(TirarGlobais) })
  tirarGlobais(@Body(new ZodPipe(TirarGlobais)) corpo: z.infer<typeof TirarGlobais>): Promise<ResultadoTirarGlobais> {
    return this.importacao.tirarGlobais(corpo);
  }
}
