import { Body, Controller, Delete, HttpCode, Param, Patch, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation } from '@nestjs/swagger';
import {
  AdicionarRepositorio,
  CriarWorkspace,
  MudarRepositorio,
  type ProjetoDetalhe,
  type RepositorioDoWorkspace,
} from '@bayeux/core';
import type { Response } from 'express';
import { esquemaOpenApi, ZodPipe } from '../comum/zod.pipe';
import { WorkspacesService } from './workspaces.service';

@ApiBearerAuth()
@Controller('workspaces')
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Post()
  @ApiOperation({
    summary:
      'Cria um workspace na pasta (vazia ou nova): bayeux-workspace.json e .bayeux-workspace/ na raiz',
  })
  @ApiBody({ schema: esquemaOpenApi(CriarWorkspace) })
  criar(@Body(new ZodPipe(CriarWorkspace)) corpo: CriarWorkspace): Promise<ProjetoDetalhe> {
    return this.workspaces.criar(corpo);
  }

  @Post(':id/repositorios')
  @ApiOperation({
    summary:
      'Adiciona um repositório ao workspace: pasta local (201) ou link para clonar (202, andamento pelo evento workspace.clone). O repositório não recebe nenhum arquivo',
  })
  @ApiBody({ schema: esquemaOpenApi(AdicionarRepositorio) })
  async adicionar(
    @Param('id') id: string,
    @Body(new ZodPipe(AdicionarRepositorio)) corpo: AdicionarRepositorio,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RepositorioDoWorkspace | { repoId: string }> {
    if ('caminho' in corpo) return this.workspaces.adicionarLocal(id, corpo.caminho);
    // O clone segue em segundo plano (evento `workspace.clone`).
    const r = await this.workspaces.adicionarPorUrl(id, corpo.url, corpo.repo);
    res.status(202);
    return r;
  }

  @Patch(':id/repositorios/:repoId')
  @ApiOperation({ summary: 'Muda o papel ou a ordem de um repositório do workspace' })
  @ApiBody({ schema: esquemaOpenApi(MudarRepositorio) })
  mudar(
    @Param('id') id: string,
    @Param('repoId') repoId: string,
    @Body(new ZodPipe(MudarRepositorio)) corpo: MudarRepositorio,
  ): Promise<RepositorioDoWorkspace> {
    return this.workspaces.mudarRepositorio(id, repoId, corpo);
  }

  @Delete(':id/repositorios/:repoId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Tira o repositório do workspace (a pasta dele fica)' })
  remover(@Param('id') id: string, @Param('repoId') repoId: string): Promise<void> {
    return this.workspaces.removerRepositorio(id, repoId);
  }
}
