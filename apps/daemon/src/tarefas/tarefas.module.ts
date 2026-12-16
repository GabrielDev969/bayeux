import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { GrafoModule } from '../grafo/grafo.module';
import { ProjetosModule } from '../projetos/projetos.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { TarefasController } from './tarefas.controller';
import { PedidoService } from './pedido.service';
import { TarefasService } from './tarefas.service';

@Module({
  imports: [EventosModule, GrafoModule, ProjetosModule, WorkspacesModule],
  controllers: [TarefasController],
  providers: [TarefasService, PedidoService],
  exports: [TarefasService, PedidoService],
})
export class TarefasModule {}
