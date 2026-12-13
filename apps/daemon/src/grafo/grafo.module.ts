import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { AvisosGrafoController, GrafoController } from './grafo.controller';
import { GrafoService } from './grafo.service';
import { ResumosController } from './resumos.controller';
import { ResumosService } from './resumos.service';

@Module({
  imports: [EventosModule],
  controllers: [ResumosController, GrafoController, AvisosGrafoController],
  providers: [GrafoService, ResumosService],
  exports: [GrafoService, ResumosService],
})
export class GrafoModule {}
