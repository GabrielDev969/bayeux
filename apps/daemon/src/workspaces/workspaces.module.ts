import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { GithubModule } from '../git/github.module';
import { GrafoModule } from '../grafo/grafo.module';
import { ManifestoService } from '../projetos/manifesto.service';
import { WorkspacesController } from './workspaces.controller';
import { WorkspacesService } from './workspaces.service';

/** Workspaces (v0.12). Não importa o `ProjetosModule`: é ele que importa este, para `abrir` delegar a pasta de um workspace. */
@Module({
  imports: [EventosModule, GrafoModule, GithubModule],
  controllers: [WorkspacesController],
  providers: [WorkspacesService, ManifestoService],
  exports: [WorkspacesService],
})
export class WorkspacesModule {}
