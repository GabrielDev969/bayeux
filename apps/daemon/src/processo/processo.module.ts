import { Module } from '@nestjs/common';
import { EventosModule } from '../eventos/eventos.module';
import { GitModule } from '../git/git.module';
import { QuadrosModule } from '../quadros/quadros.module';
import { TarefasModule } from '../tarefas/tarefas.module';
import { ExecucaoService } from './execucao.service';
import { ProcessoController, ProcessoTarefaController } from './processo.controller';
import { PortaGithubService } from './porta-github.service';
import { ProcessoService } from './processo.service';
import { PropostaProcessoService } from './proposta.service';

/** Processo de entrega por projeto (v0.14): arquivo, cópia congelada, andamento e execução dos passos. */
@Module({
  imports: [EventosModule, TarefasModule, GitModule, QuadrosModule],
  controllers: [ProcessoController, ProcessoTarefaController],
  providers: [ProcessoService, ExecucaoService, PortaGithubService, PropostaProcessoService],
  exports: [ProcessoService, ExecucaoService, PortaGithubService, PropostaProcessoService],
})
export class ProcessoModule {}
