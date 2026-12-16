import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { GrafoModule } from '../grafo/grafo.module';
import { NotificacoesModule } from '../notificacoes/notificacoes.module';
import { IssuesNovasController } from '../quadros/issues-novas.controller';
import { IssuesNovasService } from '../quadros/issues-novas.service';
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
  controllers: [GithubController, GitProjetoController, IssuesNovasController],
  providers: [GitService, CiService, IssuesService, PrService, IssuesNovasService],
  exports: [GitService, GithubModule, PrService, IssuesService, IssuesNovasService],
})
export class GitModule {}
