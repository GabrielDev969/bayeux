import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { InstrucoesModule } from '../instrucoes/instrucoes.module';
import { ProjetosModule } from '../projetos/projetos.module';
import { DocsController, DocsProjetoController, GerarItemController } from './docs.controller';
import { GeradorItemService } from './gerador-item.service';
import { DocsProjetoService } from './docs-projeto.service';
import { DocsService } from './docs.service';
import { PesquisadorService } from './pesquisador.service';

/** Documentação versionada (v0.8): pacotes, busca, pesquisador e docs nos projetos. */
@Module({
  imports: [EventosModule, InstrucoesModule, ProjetosModule],
  controllers: [DocsController, DocsProjetoController, GerarItemController],
  providers: [DocsService, DocsProjetoService, PesquisadorService, GeradorItemService],
  exports: [DocsService, DocsProjetoService],
})
export class DocsModule {}
