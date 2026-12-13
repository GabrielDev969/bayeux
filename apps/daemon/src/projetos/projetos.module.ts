import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { ManifestoService } from './manifesto.service';
import { ProjetosController } from './projetos.controller';
import { ProjetosService } from './projetos.service';

@Module({
  imports: [EventosModule],
  controllers: [ProjetosController],
  providers: [ProjetosService, ManifestoService],
  exports: [ManifestoService],
})
export class ProjetosModule {}
