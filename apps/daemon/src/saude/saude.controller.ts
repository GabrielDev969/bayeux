import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import type { Saude } from '@bayeux/core';
import { VERSAO } from '../config';

@ApiBearerAuth()
@Controller('saude')
export class SaudeController {
  @Get()
  @ApiOperation({ summary: 'Versão do daemon e status' })
  obter(): Saude {
    return { versao: VERSAO, status: 'pronto' };
  }
}
