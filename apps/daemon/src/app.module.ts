import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ProvedorModule } from './agentes/provedor.module';
import { AgentesModule } from './agentes/agentes.module';
import { TokenGuard } from './auth/token.guard';
import { BancoModule } from './banco/banco.module';
import { BibliotecaModule } from './biblioteca/biblioteca.module';
import { FiltroErros } from './comum/filtro-erros';
import { OPCOES_DAEMON, type OpcoesDaemon } from './config';
import { ConfiguracoesModule } from './configuracoes/configuracoes.module';
import { ContasModule } from './contas/contas.module';
import { DocsModule } from './docs/docs.module';
import { EventosModule } from './eventos/eventos.module';
import { GhLeituraModule } from './gh-leitura/gh-leitura.module';
import { GitModule } from './git/git.module';
import { GrafoModule } from './grafo/grafo.module';
import { ImportacaoModule } from './importacao/importacao.module';
import { InstrucoesModule } from './instrucoes/instrucoes.module';
import { NotificacoesModule } from './notificacoes/notificacoes.module';
import { ProcessoModule } from './processo/processo.module';
import { QuadrosModule } from './quadros/quadros.module';
import { ProjetosModule } from './projetos/projetos.module';
import { SaudeController } from './saude/saude.controller';
import { TarefasModule } from './tarefas/tarefas.module';
import { UsoModule } from './uso/uso.module';
import { WorkspacesModule } from './workspaces/workspaces.module';

@Module({})
export class AppModule {
  static com(opcoes: OpcoesDaemon): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [BancoModule, EventosModule, ProvedorModule, ContasModule, UsoModule, ProjetosModule, WorkspacesModule, ConfiguracoesModule, GrafoModule, InstrucoesModule, BibliotecaModule, DocsModule, TarefasModule, QuadrosModule, NotificacoesModule, GitModule, GhLeituraModule, AgentesModule, ImportacaoModule, ProcessoModule],
      controllers: [SaudeController],
      providers: [
        { provide: OPCOES_DAEMON, useValue: opcoes },
        { provide: APP_GUARD, useClass: TokenGuard },
        { provide: APP_FILTER, useClass: FiltroErros },
      ],
      exports: [OPCOES_DAEMON],
    };
  }
}
