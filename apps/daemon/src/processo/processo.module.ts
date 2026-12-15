import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { ProcessoController, ProcessoTarefaController } from './processo.controller';
import { ProcessoService } from './processo.service';

/** Processo de entrega por projeto (v0.14): arquivo, cópia congelada e andamento. */
@Module({
  imports: [EventosModule],
  controllers: [ProcessoController, ProcessoTarefaController],
  providers: [ProcessoService],
  exports: [ProcessoService],
})
export class ProcessoModule {}
