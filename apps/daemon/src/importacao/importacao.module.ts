import { Module } from '@nestjs/common';
import { BibliotecaModule } from '../biblioteca/biblioteca.module';
import { InstrucoesModule } from '../instrucoes/instrucoes.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { ImportacaoController } from './importacao.controller';
import { ImportacaoService } from './importacao.service';

/** Importar skills, agentes e regras de uma pasta (v0.12). */
@Module({
  imports: [InstrucoesModule, BibliotecaModule, WorkspacesModule],
  controllers: [ImportacaoController],
  providers: [ImportacaoService],
  exports: [ImportacaoService],
})
export class ImportacaoModule {}
