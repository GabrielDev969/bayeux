import { Inject, Injectable } from '@nestjs/common';
import { CONFIGURACOES_PADRAO, Configuracoes, type ConfiguracoesPatch } from '@bayeux/core';
import { BANCO, type Banco } from '../banco/banco';
import { configuracoes } from '../banco/schema';

@Injectable()
export class ConfiguracoesService {
  private readonly ouvintes = new Set<(antes: Configuracoes, depois: Configuracoes) => void | Promise<void>>();

  constructor(@Inject(BANCO) private readonly banco: Banco) {}

  /** Avisa outros serviços quando as configurações mudam (ex.: a biblioteca ao trocar separada/compartilhada). */
  aoMudar(ouvinte: (antes: Configuracoes, depois: Configuracoes) => void | Promise<void>): () => void {
    this.ouvintes.add(ouvinte);
    return () => this.ouvintes.delete(ouvinte);
  }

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

  async atualizar(patch: ConfiguracoesPatch): Promise<Configuracoes> {
    const antes = this.obter();
    this.banco.transaction((tx) => {
      for (const [chave, valor] of Object.entries(patch)) {
        if (valor === undefined) continue;
        tx.insert(configuracoes)
          .values({ chave, valor: JSON.stringify(valor) })
          .onConflictDoUpdate({ target: configuracoes.chave, set: { valor: JSON.stringify(valor) } })
          .run();
      }
    });
    const depois = this.obter();
    for (const ouvinte of this.ouvintes) await ouvinte(antes, depois);
    return depois;
  }
}
