import { Global, Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { EconomiaService } from './economia.service';
import { UsoController } from './uso.controller';
import { UsoService } from './uso.service';

/** Registro de uso, limites das contas e servidores MCP por tarefa (v0.6). */
@Global()
@Module({
  imports: [EventosModule],
  controllers: [UsoController],
  providers: [UsoService, EconomiaService],
  exports: [UsoService, EconomiaService],
})
export class UsoModule {}
