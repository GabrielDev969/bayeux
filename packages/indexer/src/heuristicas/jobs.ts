import { nomeDe, pastaDe } from '../caminhos.js';
import type { Construtor } from '../construtor.js';
import { PASTAS_JOB } from './modulos.js';

const AGENDADORES = new Set(['Cron', 'Interval', 'Timeout']);

/** `@Processor` (filas), `@Cron/@Interval/@Timeout` e `new Worker(...)` viram jobs. */
export function aplicarJobs(c: Construtor): void {
  for (const a of c.codigo) {
    const fatos = c.fatos(a.caminho);
    if (!fatos) continue;
    for (const classe of fatos.classes) {
      const processor = classe.decorators.find((d) => d.nome === 'Processor');
      if (processor) {
        const fila = processor.textos.find((t) => !t.startsWith('#')) ?? processor.listas.name?.[0];
        const no = c.criarNo('job', fila ? `Fila ${fila}` : classe.nome);
        c.adicionarEscopo(a.caminho, no.id, classe.linhas, [classe.nome]);
        no.simbolos.push({ nome: classe.nome, tipo: 'classe', arquivo: a.caminho, linhas: classe.linhas });
      }
      for (const metodo of classe.metodos) {
        const agenda = metodo.decorators.find((d) => AGENDADORES.has(d.nome));
        if (!agenda) continue;
        const quando = agenda.textos.find((t) => !t.startsWith('#')) ?? agenda.textos[0]?.slice(1);
        const nome = `${agenda.nome} ${classe.nome}.${metodo.nome}${quando ? ` (${quando})` : ''}`;
        const no = c.criarNo('job', nome, `${classe.nome}-${metodo.nome}`);
        c.adicionarEscopo(a.caminho, no.id, metodo.linhas);
        no.simbolos.push({ nome: `${classe.nome}.${metodo.nome}`, tipo: 'metodo', arquivo: a.caminho, linhas: metodo.linhas });
      }
    }
    // Numa pasta de jobs (`workers/`, `jobs/`...), a pasta inteira já vira o job.
    if (PASTAS_JOB.has(nomeDe(pastaDe(a.caminho)))) continue;
    for (const worker of fatos.workers) {
      const no = c.criarNo('job', `Worker ${worker.nome}`);
      c.adicionarEscopo(a.caminho, no.id, [worker.linha, worker.ate ?? worker.linha]);
    }
  }
}
