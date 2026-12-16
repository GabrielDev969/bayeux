import { Module } from '@nestjs/common';
import { GithubModule } from '../git/github.module';
import { GhLeituraController } from './gh-leitura.controller';
import { GhLeituraService } from './gh-leitura.service';
import { GhSessoesService } from './gh-sessoes.service';
import { SessaoGhGuard } from './token-sessao';

/** `gh` só de leitura do agente (v0.15): o script do PATH da sessão, os tokens das sessões e a rota `POST /agente/gh`. */
@Module({
  imports: [GithubModule],
  controllers: [GhLeituraController],
  providers: [GhLeituraService, GhSessoesService, SessaoGhGuard],
  exports: [GhLeituraService, GhSessoesService],
})
export class GhLeituraModule {}
