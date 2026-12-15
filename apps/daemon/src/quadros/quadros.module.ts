import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { GithubModule } from '../git/github.module';
import { TarefasModule } from '../tarefas/tarefas.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { BoardService } from './board.service';
import { EnvioService } from './envio.service';
import { QuadrosController } from './quadros.controller';
import { QuadrosService } from './quadros.service';
import { SincronizacaoBoardService } from './sincronizacao.service';

/** Quadros e colunas (v0.13). O GitHubModule entra com os boards do GitHub. */
@Module({
  imports: [EventosModule, TarefasModule, WorkspacesModule, GithubModule],
  controllers: [QuadrosController],
  providers: [QuadrosService, BoardService, EnvioService, SincronizacaoBoardService],
  exports: [QuadrosService, BoardService, EnvioService, SincronizacaoBoardService],
})
export class QuadrosModule {}
