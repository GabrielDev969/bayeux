import { Module } from '@nestjs/common';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { EventosModule } from '../eventos/eventos.module';
import { InstrucoesModule } from '../instrucoes/instrucoes.module';
import { TarefasModule } from '../tarefas/tarefas.module';
import { criarProvedor, PROVEDOR } from './provedor';
import { SessaoTarefaController, SessoesController } from './sessoes.controller';
import { SessoesService } from './sessoes.service';

@Module({
  imports: [EventosModule, TarefasModule, InstrucoesModule],
  controllers: [SessaoTarefaController, SessoesController],
  providers: [
    { provide: PROVEDOR, inject: [OPCOES_DAEMON], useFactory: (o: OpcoesDaemon) => o.provedor ?? criarProvedor() },
    SessoesService,
  ],
})
export class AgentesModule {}
