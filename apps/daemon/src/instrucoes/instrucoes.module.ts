import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { InstrucoesController } from './instrucoes.controller';
import { InstrucoesService } from './instrucoes.service';

@Module({
  imports: [EventosModule, WorkspacesModule],
  controllers: [InstrucoesController],
  providers: [InstrucoesService],
  exports: [InstrucoesService],
})
export class InstrucoesModule {}
