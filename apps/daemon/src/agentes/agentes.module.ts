import { Module } from '@nestjs/common';
import { DocsModule } from '../docs/docs.module';
import { EventosModule } from '../eventos/eventos.module';
import { GitModule } from '../git/git.module';
import { InstrucoesModule } from '../instrucoes/instrucoes.module';
import { TarefasModule } from '../tarefas/tarefas.module';
import { SessaoTarefaController, SessoesController } from './sessoes.controller';
import { SessoesService } from './sessoes.service';

@Module({
  imports: [EventosModule, TarefasModule, InstrucoesModule, DocsModule, GitModule],
  controllers: [SessaoTarefaController, SessoesController],
  providers: [SessoesService],
})
export class AgentesModule {}
