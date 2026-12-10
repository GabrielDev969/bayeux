import type { Construtor } from '../construtor.js';

/** Cada arquivo de configuração conhecido vira um nó `configuracao`. */
export function aplicarConfiguracao(c: Construtor): void {
  for (const a of c.arquivos) {
    if (a.tipo !== 'config') continue;
    const no = c.criarNo('configuracao', a.caminho);
    c.adicionarDono(a.caminho, no.id);
  }
}
