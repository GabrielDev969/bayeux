import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import { ConfiguracoesPatch, type Configuracoes } from '@bayeux/core';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { ConfiguracoesService } from './configuracoes.service';

@ApiBearerAuth()
@Controller('configuracoes')
export class ConfiguracoesController {
  constructor(private readonly configuracoes: ConfiguracoesService) {}

  @Get()
  @ApiOperation({ summary: 'Tema, idioma e preferências do app' })
  obter(): Configuracoes {
    return this.configuracoes.obter();
  }

  @Patch()
  @ApiOperation({ summary: 'Atualiza parte das configurações' })
  @ApiBody({ schema: esquemaOpenApi(ConfiguracoesPatch) })
  atualizar(@Body(new ZodPipe(ConfiguracoesPatch)) patch: ConfiguracoesPatch): Promise<Configuracoes> {
    return this.configuracoes.atualizar(patch);
  }
}
