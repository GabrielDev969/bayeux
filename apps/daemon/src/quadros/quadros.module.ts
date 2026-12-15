import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { TarefasModule } from '../tarefas/tarefas.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { QuadrosController } from './quadros.controller';
import { QuadrosService } from './quadros.service';

/** Quadros e colunas (v0.13). O GitHubModule entra com os boards do GitHub. */
@Module({
  imports: [EventosModule, TarefasModule, WorkspacesModule],
  controllers: [QuadrosController],
  providers: [QuadrosService],
  exports: [QuadrosService],
})
export class QuadrosModule {}
