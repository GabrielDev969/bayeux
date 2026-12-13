import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import { AtualizarConta, CriarConta, TrocarChave, type Conta, type ListaContas, type TerminalAberto } from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { ContasService } from './contas.service';
import { TerminalService } from './terminal.service';

@ApiBearerAuth()
@Controller('contas')
export class ContasController {
  constructor(
    private readonly contas: ContasService,
    private readonly terminal: TerminalService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Contas conectadas e a padrão geral' })
  listar(): ListaContas {
    return this.contas.listar();
  }

  @Post()
  @ApiOperation({ summary: 'Nova conta: assinatura (conecta pelo login no terminal) ou chave de API (vai para o cofre do sistema)' })
  @ApiBody({ schema: esquemaOpenApi(CriarConta) })
  criar(@Body(new ZodPipe(CriarConta)) corpo: z.infer<typeof CriarConta>): Promise<Conta> {
    return this.contas.criar(corpo);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Renomeia a conta ou a torna a padrão geral' })
  @ApiBody({ schema: esquemaOpenApi(AtualizarConta) })
  atualizar(@Param('id') id: string, @Body(new ZodPipe(AtualizarConta)) corpo: z.infer<typeof AtualizarConta>): Conta {
    return this.contas.atualizar(id, corpo);
  }

  @Put(':id/chave')
  @ApiOperation({ summary: 'Troca a chave de uma conta de API (a chave nunca volta pela API)' })
  @ApiBody({ schema: esquemaOpenApi(TrocarChave) })
  trocarChave(@Param('id') id: string, @Body(new ZodPipe(TrocarChave)) corpo: z.infer<typeof TrocarChave>): Promise<Conta> {
    return this.contas.trocarChave(id, corpo.chave);
  }

  @Post(':id/verificar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confere o login com o Claude Code (auth status), sem gastar tokens' })
  verificar(@Param('id') id: string): Promise<Conta> {
    return this.contas.verificar(id);
  }

  @Post(':id/login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Abre o terminal do login oficial da conta (WebSocket /terminal/:terminalId)' })
  login(@Param('id') id: string): TerminalAberto {
    const ambiente = this.contas.ambienteDoLogin(id);
    const terminalId = this.terminal.abrir(ambiente, () => {
      void this.contas.verificar(id).catch(() => undefined);
    });
    return { terminalId };
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Sai do login, apaga o perfil e a chave e remove a conta' })
  remover(@Param('id') id: string): Promise<void> {
    return this.contas.remover(id);
  }
}
