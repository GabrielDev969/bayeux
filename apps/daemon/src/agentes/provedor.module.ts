import { Global, Module } from '@nestjs/common';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { criarProvedor, PROVEDOR } from './provedor';

/** Um provedor de IA para o daemon todo: sessões dos agentes e resumos do grafo. */
@Global()
@Module({
  providers: [{ provide: PROVEDOR, inject: [OPCOES_DAEMON], useFactory: (o: OpcoesDaemon) => o.provedor ?? criarProvedor() }],
  exports: [PROVEDOR],
})
export class ProvedorModule {}
