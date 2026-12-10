import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { abrirBanco, BANCO, type ConexaoBanco } from './banco';

const CONEXAO = Symbol('CONEXAO_BANCO');

@Global()
@Module({
  providers: [
    {
      provide: CONEXAO,
      inject: [OPCOES_DAEMON],
      useFactory: (opcoes: OpcoesDaemon): ConexaoBanco => abrirBanco(opcoes.dirBase),
    },
    { provide: BANCO, inject: [CONEXAO], useFactory: (c: ConexaoBanco) => c.banco },
  ],
  exports: [BANCO],
})
export class BancoModule implements OnApplicationShutdown {
  constructor(@Inject(CONEXAO) private readonly conexao: ConexaoBanco) {}

  onApplicationShutdown(): void {
    this.conexao.fechar();
  }
}
