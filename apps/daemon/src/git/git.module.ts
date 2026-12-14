import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { GrafoModule } from '../grafo/grafo.module';
import { NotificacoesModule } from '../notificacoes/notificacoes.module';
import { TarefasModule } from '../tarefas/tarefas.module';
import { CiService } from './ci.service';
import { GitProjetoController, GithubController } from './git.controller';
import { GitService } from './git.service';
import { GithubService } from './github.service';
import { IssuesService } from './issues.service';
import { PrService } from './pr.service';

@Module({
  imports: [EventosModule, TarefasModule, GrafoModule, NotificacoesModule],
  controllers: [GithubController, GitProjetoController],
  providers: [GithubService, GitService, CiService, IssuesService, PrService],
  exports: [GitService, GithubService, PrService],
})
export class GitModule {}
