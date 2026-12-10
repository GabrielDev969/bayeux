export function centavos(valor: number): number {
  return Math.round(valor * 100);
}

export function formatarPreco(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
