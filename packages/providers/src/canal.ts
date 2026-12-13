/** Fila assíncrona com um leitor: quem produz chama `enviar`, quem consome usa `for await`. */
export class Canal<T> implements AsyncIterable<T> {
  private readonly itens: T[] = [];
  private esperando: ((r: IteratorResult<T>) => void) | null = null;
  private fechado = false;

  enviar(item: T): void {
    if (this.fechado) return;
    if (this.esperando) {
      const acordar = this.esperando;
      this.esperando = null;
      acordar({ value: item, done: false });
    } else {
      this.itens.push(item);
    }
  }

  fechar(): void {
    this.fechado = true;
    if (this.esperando) {
      const acordar = this.esperando;
      this.esperando = null;
      acordar({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        const item = this.itens.shift();
        if (item !== undefined) return Promise.resolve({ value: item, done: false });
        if (this.fechado) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolver) => {
          this.esperando = resolver;
        });
      },
    };
  }
}
