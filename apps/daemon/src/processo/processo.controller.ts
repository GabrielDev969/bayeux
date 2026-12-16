import { Body, Controller, Get, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { Processo, type AndamentoProcesso, type PropostaProcesso } from '@bayeux/core';
import { z } from 'zod';
import { ZodPipe } from '../comum/zod.pipe';
import { ExecucaoService } from './execucao.service';
import { PropostaProcessoService } from './proposta.service';
import { ProcessoService, type ProcessoDoProjeto } from './processo.service';

const PedidoProposta = z.object({ pedido: z.string().trim().min(1).max(2000).optional() });
type PedidoProposta = z.infer<typeof PedidoProposta>;

@ApiBearerAuth()
@Controller('projetos/:id/processo')
export class ProcessoController {
  constructor(
    private readonly processo: ProcessoService,
    private readonly proposta: PropostaProcessoService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Processo de entrega do projeto (o padrão se não houver processo.yaml)' })
  ler(@Param('id') id: string): Promise<ProcessoDoProjeto> {
    return this.processo.estado(id);
  }

  @Put()
  @ApiOperation({ summary: 'Grava o processo.yaml (422 com os erros se for inválido)' })
  async gravar(@Param('id') id: string, @Body(new ZodPipe(Processo)) corpo: Processo): Promise<ProcessoDoProjeto> {
    const r = await this.processo.gravar(id, corpo);
    return { processo: r.processo, padrao: false, avisos: r.avisos, conflitos: await this.processo.conflitosDe(id, r.processo) };
  }

  @Post('proposta')
  @ApiOperation({ summary: 'O Bay propõe um processo a partir das skills, das regras e do quadro (não grava: aplicar é o PUT)' })
  propor(@Param('id') id: string, @Body(new ZodPipe(PedidoProposta)) corpo: PedidoProposta): Promise<PropostaProcesso> {
    return this.proposta.propor(id, corpo.pedido);
  }

  @Post('desfazer')
  @ApiOperation({ summary: 'Volta o processo.yaml para a versão anterior' })
  async desfazer(@Param('id') id: string): Promise<ProcessoDoProjeto> {
    await this.processo.desfazer(id);
    return this.processo.estado(id);
  }
}

@ApiBearerAuth()
@Controller('projetos/:id/tarefas/:tarefaId/processo')
export class ProcessoTarefaController {
  constructor(
    private readonly processo: ProcessoService,
    private readonly execucao: ExecucaoService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Andamento do processo da tarefa (null se ainda não começou)' })
  andamento(@Param('tarefaId') tarefaId: string, @Res() res: Response): void {
    // `null` precisa sair como JSON (`null`), não como corpo vazio.
    const a: AndamentoProcesso | null = this.processo.andamento(tarefaId);
    res.json(a);
  }

  @Post('passos/:passo/forcar')
  @ApiOperation({ summary: '"Começar assim mesmo": começa o passo que esperava as ferramentas das provas (só o usuário)' })
  async forcar(@Param('id') id: string, @Param('tarefaId') tarefaId: string, @Param('passo') passo: string): Promise<void> {
    await this.execucao.forcar(id, tarefaId, passo);
  }

  @Post('passos/:passo/feito')
  @ApiOperation({ summary: '"Feito": conclui o passo `confirmar` que espera o usuário' })
  async feito(@Param('id') id: string, @Param('tarefaId') tarefaId: string, @Param('passo') passo: string): Promise<void> {
    await this.execucao.feito(id, tarefaId, passo);
  }

  @Post('passos/:passo/pular')
  @ApiOperation({ summary: '"Pular passo": passo `agente` ou `confirmar` que falhou ou espera o usuário' })
  async pular(@Param('id') id: string, @Param('tarefaId') tarefaId: string, @Param('passo') passo: string): Promise<void> {
    await this.execucao.pular(id, tarefaId, passo);
  }

  @Post('passos/:passo/continuar')
  @ApiOperation({ summary: '"Continuar": refaz o passo que falhou' })
  async continuar(@Param('id') id: string, @Param('tarefaId') tarefaId: string, @Param('passo') passo: string): Promise<void> {
    await this.execucao.continuar(id, tarefaId, passo);
  }
}
