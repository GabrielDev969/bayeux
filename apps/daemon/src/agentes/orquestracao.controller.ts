import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import {
  ConfigVerificacao,
  IniciarTarefa,
  MudarEquipePadrao,
  MudarEquipeTarefa,
  type EquipeDoProjeto,
  type IniciarResposta,
  type Orquestracao,
  type Quadro,
  type ResumoOrquestracao,
  type Sessao,
  type SessaoDetalhe,
  type TarefaDetalhe,
  type VerificacaoDoProjeto,
  NovaEquipe,
  SalvarAgente,
  SalvarEquipe,
  ValidarEquipeYaml,
  type AgentesDoProjeto,
  type ResultadoValidacaoEquipe,
} from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { TarefasService } from '../tarefas/tarefas.service';
import { EquipesService } from './equipes.service';
import { OrquestradorService } from './orquestrador.service';
import { SessoesService } from './sessoes.service';
import { VerificacaoService } from './verificacao.service';

/** Equipes de agentes (v0.10): iniciar a tarefa, orquestração, rodadas e quadro. */
@ApiBearerAuth()
@Controller('projetos/:id/tarefas/:tarefaId')
export class OrquestracaoTarefaController {
  constructor(
    private readonly orquestrador: OrquestradorService,
    private readonly sessoes: SessoesService,
    private readonly tarefas: TarefasService,
  ) {}

  @Post('iniciar')
  @ApiOperation({ summary: 'Inicia a tarefa: com equipe, entra na fila do orquestrador; com agente único, a conversa começa na hora' })
  @ApiBody({ schema: esquemaOpenApi(IniciarTarefa), required: false })
  iniciar(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(IniciarTarefa)) corpo: z.infer<typeof IniciarTarefa>,
  ): Promise<IniciarResposta> {
    return this.orquestrador.iniciar(id, tarefaId, corpo);
  }

  @Get('orquestracao')
  @ApiOperation({ summary: 'Orquestração da equipe: etapa, agente, rodadas, retornos, fila, bloqueio, custo e orçamento' })
  obter(@Param('id') id: string, @Param('tarefaId') tarefaId: string): Orquestracao {
    return this.orquestrador.obter(id, tarefaId);
  }

  @Post('orquestracao/continuar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mais uma rodada depois de max_retornos, ou retoma a equipe parada' })
  continuar(@Param('id') id: string, @Param('tarefaId') tarefaId: string): Promise<Orquestracao> {
    return this.orquestrador.continuar(id, tarefaId);
  }

  @Post('orquestracao/verificar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Roda a verificação mesmo com manifestos ou lockfiles alterados pelo agente (D-018)' })
  verificar(@Param('id') id: string, @Param('tarefaId') tarefaId: string): Promise<Orquestracao> {
    return this.orquestrador.liberarVerificacao(id, tarefaId);
  }

  @Post('orquestracao/assumir')
  @HttpCode(200)
  @ApiOperation({ summary: 'Encerra a equipe: a tarefa e a conversa da vez ficam com o usuário' })
  assumir(@Param('id') id: string, @Param('tarefaId') tarefaId: string): Promise<Orquestracao> {
    return this.orquestrador.assumir(id, tarefaId);
  }

  @Get('sessoes')
  @ApiOperation({ summary: 'Todas as conversas da tarefa (com equipe, uma por etapa e rodada)' })
  sessoesDaTarefa(@Param('id') id: string, @Param('tarefaId') tarefaId: string): Sessao[] {
    return this.sessoes.listarDaTarefa(id, tarefaId);
  }

  @Get('sessoes/:sessaoId')
  @ApiOperation({ summary: 'Uma conversa da tarefa (etapa e rodada anteriores, só leitura)' })
  sessao(@Param('id') id: string, @Param('tarefaId') tarefaId: string, @Param('sessaoId') sessaoId: string): SessaoDetalhe {
    return this.sessoes.obter(id, tarefaId, sessaoId);
  }

  @Patch('equipe')
  @HttpCode(200)
  @ApiOperation({ summary: 'Equipe (id do projeto, agente-unico ou null) e urgência da tarefa' })
  @ApiBody({ schema: esquemaOpenApi(MudarEquipeTarefa) })
  mudarEquipe(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(MudarEquipeTarefa)) corpo: z.infer<typeof MudarEquipeTarefa>,
  ): TarefaDetalhe {
    return this.tarefas.mudarEquipe(id, tarefaId, corpo);
  }
}

@ApiBearerAuth()
@Controller('projetos/:id')
export class EquipesProjetoController {
  constructor(
    private readonly orquestrador: OrquestradorService,
    private readonly equipes: EquipesService,
    private readonly verificacao: VerificacaoService,
  ) {}

  @Get('orquestracoes')
  @ApiOperation({ summary: 'Resumo da equipe de cada tarefa do projeto (cartões do quadro)' })
  orquestracoes(@Param('id') id: string): ResumoOrquestracao[] {
    return this.orquestrador.listar(id);
  }

  @Get('quadro')
  @ApiOperation({ summary: 'Quadro do projeto: tarefas abertas com etapa, agente e áreas, e as mensagens entre agentes' })
  quadro(@Param('id') id: string): Quadro {
    return this.orquestrador.quadro(id);
  }

  @Get('equipe')
  @ApiOperation({ summary: 'Equipes do projeto (.bayeux/equipes), a padrão do projeto e a embutida' })
  equipe(@Param('id') id: string): Promise<EquipeDoProjeto> {
    return this.equipes.estado(id);
  }

  @Put('equipe')
  @ApiOperation({ summary: 'Equipe padrão do projeto (bayeux.json → equipe); null volta para a do Bayeux' })
  @ApiBody({ schema: esquemaOpenApi(MudarEquipePadrao) })
  mudarPadrao(@Param('id') id: string, @Body(new ZodPipe(MudarEquipePadrao)) corpo: z.infer<typeof MudarEquipePadrao>): Promise<EquipeDoProjeto> {
    return this.equipes.mudarPadrao(id, corpo.padrao);
  }

  @Post('equipes/validar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confere o YAML de uma equipe sem gravar (formulário e aba YAML do editor)' })
  @ApiBody({ schema: esquemaOpenApi(ValidarEquipeYaml) })
  validarEquipe(@Param('id') id: string, @Body(new ZodPipe(ValidarEquipeYaml)) corpo: ValidarEquipeYaml): Promise<ResultadoValidacaoEquipe> {
    return this.equipes.validarYaml(id, corpo.yaml);
  }

  @Post('equipes')
  @ApiOperation({ summary: 'Cria uma equipe no projeto a partir de um modelo (padrão, enxuta, com segurança, vazia) ou de outra' })
  @ApiBody({ schema: esquemaOpenApi(NovaEquipe) })
  criarEquipe(@Param('id') id: string, @Body(new ZodPipe(NovaEquipe)) corpo: NovaEquipe): Promise<EquipeDoProjeto> {
    return this.equipes.criar(id, corpo);
  }

  @Put('equipes/:equipeId')
  @ApiOperation({ summary: 'Grava a equipe (do editor visual ou do YAML); só grava válida' })
  @ApiBody({ schema: esquemaOpenApi(SalvarEquipe) })
  salvarEquipe(@Param('id') id: string, @Param('equipeId') equipeId: string, @Body(new ZodPipe(SalvarEquipe)) corpo: SalvarEquipe): Promise<EquipeDoProjeto> {
    return this.equipes.salvar(id, equipeId, corpo);
  }

  @Delete('equipes/:equipeId')
  @ApiOperation({ summary: 'Apaga uma equipe do projeto (não a padrão)' })
  apagarEquipe(@Param('id') id: string, @Param('equipeId') equipeId: string): Promise<EquipeDoProjeto> {
    return this.equipes.apagar(id, equipeId);
  }

  @Get('agentes-equipe')
  @ApiOperation({ summary: 'Agentes das equipes (embutidos, do projeto e personalizados) e o que o formulário oferece' })
  agentes(@Param('id') id: string): Promise<AgentesDoProjeto> {
    return this.equipes.agentes(id);
  }

  @Put('agentes-equipe/:agenteId')
  @ApiOperation({ summary: 'Grava um agente no projeto (formato neutro) e regenera o adaptador' })
  @ApiBody({ schema: esquemaOpenApi(SalvarAgente) })
  salvarAgente(@Param('id') id: string, @Param('agenteId') agenteId: string, @Body(new ZodPipe(SalvarAgente)) corpo: SalvarAgente): Promise<AgentesDoProjeto> {
    return this.equipes.salvarAgente(id, agenteId, corpo.texto);
  }

  @Post('agentes-equipe/:agenteId/personalizar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Copia um agente embutido para o projeto, onde fica editável' })
  personalizarAgente(@Param('id') id: string, @Param('agenteId') agenteId: string): Promise<AgentesDoProjeto> {
    return this.equipes.personalizar(id, agenteId);
  }

  @Delete('agentes-equipe/:agenteId')
  @ApiOperation({ summary: 'Apaga o agente do projeto; num embutido personalizado, volta ao padrão' })
  apagarAgente(@Param('id') id: string, @Param('agenteId') agenteId: string): Promise<AgentesDoProjeto> {
    return this.equipes.apagarAgente(id, agenteId);
  }

  @Get('verificacao')
  @ApiOperation({ summary: 'Verificação determinística: comandos confirmados, detectados e ferramentas instaladas' })
  verificacaoDoProjeto(@Param('id') id: string): Promise<VerificacaoDoProjeto> {
    return this.verificacao.estado(id);
  }

  @Put('verificacao')
  @ApiOperation({ summary: 'Confirma os comandos da verificação (só os confirmados rodam, sem shell, no worktree)' })
  @ApiBody({ schema: esquemaOpenApi(ConfigVerificacao) })
  confirmarVerificacao(@Param('id') id: string, @Body(new ZodPipe(ConfigVerificacao)) corpo: z.infer<typeof ConfigVerificacao>): Promise<VerificacaoDoProjeto> {
    return this.verificacao.confirmar(id, corpo);
  }
}
