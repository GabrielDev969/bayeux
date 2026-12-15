import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { GrafoModule } from '../grafo/grafo.module';
import { NotificacoesModule } from '../notificacoes/notificacoes.module';
import { QuadrosModule } from '../quadros/quadros.module';
import { TarefasModule } from '../tarefas/tarefas.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { CiService } from './ci.service';
import { GitProjetoController, GithubController } from './git.controller';
import { GitService } from './git.service';
import { GithubModule } from './github.module';
import { IssuesService } from './issues.service';
import { PrService } from './pr.service';

@Module({
  imports: [EventosModule, TarefasModule, GrafoModule, NotificacoesModule, GithubModule, WorkspacesModule, QuadrosModule],
  controllers: [GithubController, GitProjetoController],
  providers: [GitService, CiService, IssuesService, PrService],
  exports: [GitService, GithubModule, PrService, IssuesService],
})
export class GitModule {}
