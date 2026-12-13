import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { InstrucoesController } from './instrucoes.controller';
import { InstrucoesService } from './instrucoes.service';

@Module({
  imports: [EventosModule],
  controllers: [InstrucoesController],
  providers: [InstrucoesService],
  exports: [InstrucoesService],
})
export class InstrucoesModule {}
