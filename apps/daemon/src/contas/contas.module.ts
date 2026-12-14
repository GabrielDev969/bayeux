import { Global, Module } from '@nestjs/common';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { EventosModule } from '../eventos/eventos.module';
import { COFRE, criarCofre } from './cofre';
import { ContasController } from './contas.controller';
import { ContasService } from './contas.service';
import { TerminalService } from './terminal.service';

@Global()
@Module({
  imports: [EventosModule],
  controllers: [ContasController],
  providers: [
    { provide: COFRE, inject: [OPCOES_DAEMON], useFactory: (o: OpcoesDaemon) => o.cofre ?? criarCofre() },
    ContasService,
    TerminalService,
  ],
  exports: [ContasService, COFRE],
})
export class ContasModule {}
