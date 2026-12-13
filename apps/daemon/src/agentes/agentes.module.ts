import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { InstrucoesModule } from '../instrucoes/instrucoes.module';
import { TarefasModule } from '../tarefas/tarefas.module';
import { SessaoTarefaController, SessoesController } from './sessoes.controller';
import { SessoesService } from './sessoes.service';

@Module({
  imports: [EventosModule, TarefasModule, InstrucoesModule],
  controllers: [SessaoTarefaController, SessoesController],
  providers: [SessoesService],
})
export class AgentesModule {}
