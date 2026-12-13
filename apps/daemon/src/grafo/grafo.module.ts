import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { AvisosGrafoController, GrafoController } from './grafo.controller';
import { GrafoService } from './grafo.service';

@Module({
  imports: [EventosModule],
  controllers: [GrafoController, AvisosGrafoController],
  providers: [GrafoService],
  exports: [GrafoService],
})
export class GrafoModule {}
