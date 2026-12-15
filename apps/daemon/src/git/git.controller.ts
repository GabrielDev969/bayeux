import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery } from '@nestjs/swagger';
import {
  ConectarTokenGithub,
  ConfigGitProjetoPatch,
  ConfigGithub,
  FiltroIssues,
  type FiltrosDoBoard,
  ImportarIssues,
  type ConexaoGithub,
  type GitDaTarefa,
  type GitDoProjeto,
  type GitTarefa,
  type PreviaDaTarefa,
  type RepositorioGithub,
  type PrDetalhe,
  ResponderComentarioPr,
  type ListaPreviaIssues,
  type TarefaDetalhe,
} from '@bayeux/core';
import type { z } from 'zod';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { TarefasService } from '../tarefas/tarefas.service';
import { CiService } from './ci.service';
import { GitService } from './git.service';
import { GithubService } from './github.service';
import { IssuesService } from './issues.service';
import { PrService } from './pr.service';

@ApiBearerAuth()
@Controller('github')
export class GithubController {
  constructor(private readonly github: GithubService) {}

  @Get()
  @ApiOperation({
    summary:
      'Conexão com o GitHub (login, origem, Client ID do App, login pelo navegador em andamento)',
  })
  estado(): ConexaoGithub {
    return this.github.estado();
  }

  @Get('repositorios')
  @ApiOperation({
    summary: 'Repositórios da conta do GitHub conectada (próprios, de colaboração e de organizações)',
  })
  repositorios(): Promise<RepositorioGithub[]> {
    return this.github.repositorios();
  }

  @Put('config')
  @ApiOperation({ summary: 'Client ID do GitHub App usado no login pelo navegador' })
  @ApiBody({ schema: esquemaOpenApi(ConfigGithub) })
  config(@Body(new ZodPipe(ConfigGithub)) corpo: z.infer<typeof ConfigGithub>): ConexaoGithub {
    return this.github.salvarConfig(corpo);
  }

  @Post('login')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Começa o login pelo navegador (device flow): devolve o código para github.com/login/device',
  })
  iniciarLogin(): Promise<ConexaoGithub> {
    return this.github.iniciarLogin();
  }

  @Delete('login')
  @ApiOperation({ summary: 'Cancela o login pelo navegador em andamento' })
  cancelarLogin(): ConexaoGithub {
    return this.github.cancelarLogin();
  }

  @Post('token')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Conecta com um token colado (fine-grained ou clássico); guardado no cofre do sistema',
  })
  @ApiBody({ schema: esquemaOpenApi(ConectarTokenGithub) })
  token(
    @Body(new ZodPipe(ConectarTokenGithub)) corpo: z.infer<typeof ConectarTokenGithub>,
  ): Promise<ConexaoGithub> {
    return this.github.conectarToken(corpo.token);
  }

  @Delete()
  @ApiOperation({ summary: 'Desconecta (apaga o token do cofre)' })
  desconectar(): Promise<ConexaoGithub> {
    return this.github.desconectar();
  }
}

@ApiBearerAuth()
@Controller('projetos/:id')
export class GitProjetoController {
  constructor(
    private readonly git: GitService,
    private readonly ci: CiService,
    private readonly issues: IssuesService,
    private readonly tarefas: TarefasService,
    private readonly prs: PrService,
  ) {}

  @Get('git')
  @ApiOperation({
    summary:
      'Repositório do projeto (git, origin, repo do GitHub, branch padrão) e opções de worktree e status na issue',
  })
  doProjeto(@Param('id') id: string): Promise<GitDoProjeto> {
    return this.git.doProjeto(id);
  }

  @Patch('git')
  @ApiOperation({
    summary: 'Liga ou desliga branch e worktree por tarefa; escolhe como o status aparece na issue',
  })
  @ApiBody({ schema: esquemaOpenApi(ConfigGitProjetoPatch) })
  configurar(
    @Param('id') id: string,
    @Body(new ZodPipe(ConfigGitProjetoPatch)) corpo: z.infer<typeof ConfigGitProjetoPatch>,
  ): Promise<GitDoProjeto> {
    return this.git.configurarProjeto(id, corpo);
  }

  @Get('tarefas/:tarefaId/git')
  @ApiOperation({
    summary: 'Branch, worktree, PR e CI da tarefa (null antes do primeiro agente ou sem git)',
  })
  daTarefa(@Param('id') id: string, @Param('tarefaId') tarefaId: string): GitDaTarefa {
    const { tarefa } = this.tarefas.obter(id, tarefaId);
    return { git: this.git.obter(tarefaId), repositorios: this.git.dosRepositorios(tarefa) };
  }

  @Get('tarefas/:tarefaId/git/previa')
  @ApiOperation({
    summary:
      'O que "Aprovar" faz: commit, branch, título e corpo do PR (previa: null sem worktree; na tarefa de workspace, uma por repositório em `repositorios`)',
  })
  previaPublicacao(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
  ): Promise<PreviaDaTarefa> {
    const { tarefa } = this.tarefas.obter(id, tarefaId);
    return this.git.previa(tarefa);
  }

  @Get('tarefas/:tarefaId/git/pr')
  @ApiOperation({
    summary:
      'O PR da tarefa como está no GitHub: commits, arquivos, descrição, revisões, comentários e prints a anexar',
  })
  pr(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Query('repo') repo?: string,
  ): Promise<PrDetalhe> {
    return this.prs.detalhe(id, tarefaId, repo || undefined);
  }

  @Post('tarefas/:tarefaId/git/pr/responder')
  @HttpCode(204)
  @ApiOperation({
    summary:
      'Responde um comentário do PR pelo app (no fio do comentário de linha, ou na conversa citando o autor)',
  })
  @ApiBody({ schema: esquemaOpenApi(ResponderComentarioPr) })
  async responderNoPr(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
    @Body(new ZodPipe(ResponderComentarioPr)) corpo: z.infer<typeof ResponderComentarioPr>,
  ): Promise<void> {
    await this.prs.responder(id, tarefaId, corpo);
  }

  @Post('tarefas/:tarefaId/git/publicar')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Tenta de novo o commit, o push e o PR da entrega aprovada (na tarefa de workspace, em cada repositório; devolve o git do primeiro)',
  })
  async publicar(@Param('id') id: string, @Param('tarefaId') tarefaId: string): Promise<GitTarefa> {
    const { tarefa } = this.tarefas.obter(id, tarefaId);
    // Pela porta única do processo de entrega (v0.14), que também atualiza o passo `publicar`.
    const gits = await this.git.tentarDeNovo(tarefa);
    if (this.tarefas.obter(id, tarefaId).tarefa.status === 'para-revisar')
      await this.tarefas.mudarStatus(id, tarefaId, 'pronto', 'usuario', gits.length > 1 ? 'PRs abertos.' : 'PR aberto.');
    return gits.find((g) => g.pr) ?? gits[0]!;
  }

  @Post('tarefas/:tarefaId/git/ci')
  @HttpCode(200)
  @ApiOperation({ summary: 'Lê os checks do CI agora (sem esperar o polling)' })
  async verificarCi(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
  ): Promise<GitDaTarefa> {
    const { tarefa } = this.tarefas.obter(id, tarefaId);
    await this.ci.verificar();
    return { git: this.git.obter(tarefaId), repositorios: this.git.dosRepositorios(tarefa) };
  }

  @Delete('tarefas/:tarefaId/git/worktree')
  @ApiOperation({ summary: 'Remove o worktree da tarefa (a branch e o PR ficam)' })
  removerWorktree(
    @Param('id') id: string,
    @Param('tarefaId') tarefaId: string,
  ): Promise<GitTarefa> {
    return this.git.removerWorktree(id, tarefaId);
  }

  @Post('tarefas/:tarefaId/aprovar-origem')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Aprova a tarefa de uma issue de pessoa de fora: o agente pode iniciar',
  })
  aprovarOrigem(@Param('id') id: string, @Param('tarefaId') tarefaId: string): TarefaDetalhe {
    return this.tarefas.aprovarOrigem(id, tarefaId);
  }

  @Get('github/issues/previa')
  @ApiOperation({
    summary:
      'Issues abertas (do repositório ou de um GitHub Project) com tipo, local, complexidade, achados e autor de fora',
  })
  previa(
    @Param('id') id: string,
    @Query(new ZodPipe(FiltroIssues)) filtro: z.infer<typeof FiltroIssues>,
  ): Promise<ListaPreviaIssues> {
    return this.issues.previa(id, filtro);
  }

  @Get('board/filtros')
  @ApiOperation({
    summary:
      'Opções para filtrar a importação pelo board (colunas com contagem, responsáveis, labels, campos); com o link de um board não ligado, lê sem ligar',
  })
  @ApiQuery({ name: 'link', required: false })
  filtrosDoBoard(@Param('id') id: string, @Query('link') link?: string): Promise<FiltrosDoBoard> {
    return this.issues.filtros(id, link);
  }

  @Post('github/issues/importar')
  @ApiOperation({
    summary:
      'Cria tarefas Na fila a partir das issues escolhidas (achados de injeção exigem confirmarAchados)',
  })
  @ApiBody({ schema: esquemaOpenApi(ImportarIssues) })
  importar(
    @Param('id') id: string,
    @Body(new ZodPipe(ImportarIssues)) corpo: z.infer<typeof ImportarIssues>,
  ): Promise<TarefaDetalhe[]> {
    return this.issues.importar(id, corpo);
  }
}
