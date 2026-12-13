import { Module } from '@nestjs/common';
import { ConfiguracoesModule } from '../configuracoes/configuracoes.module';
import { EventosModule } from '../eventos/eventos.module';
import { InstrucoesModule } from '../instrucoes/instrucoes.module';
import { ProjetosModule } from '../projetos/projetos.module';
import { BibliotecaController, BibliotecaProjetoController } from './biblioteca.controller';
import { BibliotecaProjetoService } from './biblioteca-projeto.service';
import { BibliotecaService } from './biblioteca.service';

/** Biblioteca global e itens dela nos projetos (v0.7). */
@Module({
  imports: [EventosModule, ConfiguracoesModule, InstrucoesModule, ProjetosModule],
  controllers: [BibliotecaController, BibliotecaProjetoController],
  providers: [BibliotecaService, BibliotecaProjetoService],
  exports: [BibliotecaService],
})
export class BibliotecaModule {}
