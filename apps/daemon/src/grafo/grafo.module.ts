import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { GrafoController } from './grafo.controller';
import { GrafoService } from './grafo.service';

@Module({
  imports: [EventosModule],
  controllers: [GrafoController],
  providers: [GrafoService],
})
export class GrafoModule {}
