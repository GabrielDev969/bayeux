import { ehCandidato } from '@bayeux/indexer';
import { watch, type FSWatcher } from 'node:fs';
import { sep } from 'node:path';

interface Observacao {
  watcher: FSWatcher;
  pendentes: Set<string>;
  timer: NodeJS.Timeout | null;
}

/**
 * Observa a pasta de cada projeto com `fs.watch` recursivo (Node 24, nas três plataformas).
 * Junta as mudanças e chama `aoMudar` depois de `esperaMs` sem novas mudanças.
 * Só repassa caminhos que podem afetar o grafo; as regras de `.gitignore` ficam com a reindexação.
 */
export class Observador {
  private readonly observacoes = new Map<string, Observacao>();

  constructor(
    private readonly aoMudar: (projetoId: string, caminhos: string[]) => void,
    private readonly aoFalhar: (projetoId: string, erro: Error) => void,
    private readonly esperaMs = 500,
  ) {}

  observando(projetoId: string): boolean {
    return this.observacoes.has(projetoId);
  }

  ligar(projetoId: string, raiz: string): void {
    if (this.observacoes.has(projetoId)) return;
    let watcher: FSWatcher;
    try {
      watcher = watch(raiz, { recursive: true, persistent: false });
    } catch (erro) {
      this.aoFalhar(projetoId, erro as Error);
      return;
    }
    const observacao: Observacao = { watcher, pendentes: new Set(), timer: null };
    watcher.on('change', (_tipo, nome) => {
      if (!nome) return;
      const caminho = String(nome).split(sep).join('/');
      if (!ehCandidato(caminho)) return;
      observacao.pendentes.add(caminho);
      if (observacao.timer) clearTimeout(observacao.timer);
      observacao.timer = setTimeout(() => {
        observacao.timer = null;
        const caminhos = [...observacao.pendentes];
        observacao.pendentes.clear();
        this.aoMudar(projetoId, caminhos);
      }, this.esperaMs);
    });
    watcher.on('error', (erro) => {
      this.desligar(projetoId);
      this.aoFalhar(projetoId, erro);
    });
    this.observacoes.set(projetoId, observacao);
  }

  desligar(projetoId: string): void {
    const observacao = this.observacoes.get(projetoId);
    if (!observacao) return;
    if (observacao.timer) clearTimeout(observacao.timer);
    observacao.watcher.close();
    this.observacoes.delete(projetoId);
  }

  desligarTodos(): void {
    for (const id of [...this.observacoes.keys()]) this.desligar(id);
  }
}
