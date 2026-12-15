/** Roda as operações de uma mesma chave (projeto) uma de cada vez, em ordem de chegada. */
export class FilaPorChave {
  private readonly filas = new Map<string, Promise<unknown>>();

  rodar<T>(chave: string, operacao: () => Promise<T>): Promise<T> {
    const anterior = this.filas.get(chave) ?? Promise.resolve();
    const atual = anterior.catch(() => undefined).then(operacao);
    this.filas.set(chave, atual);
    void atual
      .finally(() => {
        if (this.filas.get(chave) === atual) this.filas.delete(chave);
      })
      .catch(() => undefined);
    return atual;
  }

  /** Há operação rodando ou esperando nesta chave. */
  ocupada(chave: string): boolean {
    return this.filas.has(chave);
  }
}
