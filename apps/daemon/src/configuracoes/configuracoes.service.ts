import { Inject, Injectable } from '@nestjs/common';
import { CONFIGURACOES_PADRAO, Configuracoes, type ConfiguracoesPatch } from '@bayeux/core';
import { BANCO, type Banco } from '../banco/banco';
import { configuracoes } from '../banco/schema';

@Injectable()
export class ConfiguracoesService {
  constructor(@Inject(BANCO) private readonly banco: Banco) {}

  /** Valores salvos sobre os padrões; valores salvos inválidos são ignorados. */
  obter(): Configuracoes {
    const resultado: Record<string, unknown> = { ...CONFIGURACOES_PADRAO };
    for (const { chave, valor } of this.banco.select().from(configuracoes).all()) {
      const forma = Configuracoes.shape[chave as keyof Configuracoes];
      if (!forma) continue;
      try {
        const lido = forma.safeParse(JSON.parse(valor));
        if (lido.success) resultado[chave] = lido.data;
      } catch {
        // valor corrompido: mantém o padrão
      }
    }
    return Configuracoes.parse(resultado);
  }

  atualizar(patch: ConfiguracoesPatch): Configuracoes {
    this.banco.transaction((tx) => {
      for (const [chave, valor] of Object.entries(patch)) {
        if (valor === undefined) continue;
        tx.insert(configuracoes)
          .values({ chave, valor: JSON.stringify(valor) })
          .onConflictDoUpdate({ target: configuracoes.chave, set: { valor: JSON.stringify(valor) } })
          .run();
      }
    });
    return this.obter();
  }
}
