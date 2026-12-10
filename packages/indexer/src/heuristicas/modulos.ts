import { nomeDe, pastaDe } from '../caminhos.js';
import type { Construtor } from '../construtor.js';

/** Pastas cujo código vira job em vez de módulo. */
export const PASTAS_JOB = new Set(['jobs', 'workers', 'queues', 'crons', 'cron', 'consumers']);

/** Código que nenhuma heurística reivindicou: cada pasta vira um nó `modulo` (ou `job`). */
export function aplicarModulosDePasta(c: Construtor): void {
  const porPasta = new Map<string, string>();
  for (const a of c.codigo) {
    if (c.temDono(a.caminho)) continue;
    const pasta = pastaDe(a.caminho);
    let id = porPasta.get(pasta);
    if (!id) {
      // `src` some do id quando não é a última pasta: `src/components/x` → `modulo-components-x`.
      const partes = pasta.split('/');
      const rotulo = partes.filter((s, i) => s !== 'src' || i === partes.length - 1).join('/');
      const tipo = PASTAS_JOB.has(nomeDe(pasta)) ? 'job' : 'modulo';
      id = c.criarNo(tipo, pasta === '' ? '(raiz)' : pasta, rotulo || 'raiz').id;
      porPasta.set(pasta, id);
    }
    c.adicionarDono(a.caminho, id);
  }
}
