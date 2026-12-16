import { AssistenteController } from '../assistente/assistente.controller';
import { AssistenteService } from '../assistente/assistente.service';
import { BayAvisosService } from '../bay/bay-avisos.service';
import { BayContextoService } from '../bay/bay-contexto.service';
import { BayController } from '../bay/bay.controller';
import { BayService } from '../bay/bay.service';
import { FalaController } from '../bay/fala.controller';
import { FalaService } from '../bay/fala.service';
import { VozController } from '../bay/voz.controller';
import { VozService } from '../bay/voz.service';
import { EscutaService } from '../bay/escuta.service';
import { Module } from '@nestjs/common';
import { DocsModule } from '../docs/docs.module';
import { GrafoModule } from '../grafo/grafo.module';
import { EventosModule } from '../eventos/eventos.module';
import { GitModule } from '../git/git.module';
import { GhLeituraModule } from '../gh-leitura/gh-leitura.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { InstrucoesModule } from '../instrucoes/instrucoes.module';
import { ImportacaoModule } from '../importacao/importacao.module';
import { TarefasModule } from '../tarefas/tarefas.module';
import { ConfiguracoesModule } from '../configuracoes/configuracoes.module';
import { ProjetosModule } from '../projetos/projetos.module';
import { ProcessoModule } from '../processo/processo.module';
import { EquipesService } from './equipes.service';
import { EquipesProjetoController, OrquestracaoTarefaController } from './orquestracao.controller';
import { OrquestradorService } from './orquestrador.service';
import { SessaoTarefaController, SessoesController } from './sessoes.controller';
import { QuadrosModule } from '../quadros/quadros.module';
import { SessoesService } from './sessoes.service';
import { VerificacaoService } from './verificacao.service';

@Module({
  imports: [EventosModule, GrafoModule, TarefasModule, InstrucoesModule, DocsModule, GitModule, ConfiguracoesModule, ProjetosModule, QuadrosModule, ProcessoModule, GhLeituraModule, WorkspacesModule, ImportacaoModule],
  controllers: [SessaoTarefaController, SessoesController, OrquestracaoTarefaController, EquipesProjetoController, AssistenteController, BayController, VozController, FalaController],
  providers: [SessoesService, EquipesService, VerificacaoService, OrquestradorService, AssistenteService, BayContextoService, BayService, BayAvisosService, VozService, FalaService, EscutaService],
})
export class AgentesModule {}
