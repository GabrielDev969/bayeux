import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { GithubService } from './github.service';

/** Conexão com o GitHub (token no cofre). Separado do `GitModule` para os workspaces o usarem sem ciclo com as tarefas. */
@Module({
  imports: [EventosModule],
  providers: [GithubService],
  exports: [GithubService],
})
export class GithubModule {}
