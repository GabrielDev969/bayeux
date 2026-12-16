import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ManifestoService } from './manifesto.service';
import { ProjetosController } from './projetos.controller';
import { ProjetosService } from './projetos.service';

@Module({
  imports: [EventosModule, WorkspacesModule],
  controllers: [ProjetosController],
  providers: [ProjetosService, ManifestoService],
  exports: [ManifestoService, ProjetosService],
})
export class ProjetosModule {}
