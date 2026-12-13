/** Dólares com centavos (ou "menos de US$ 0,01"). */
export function formatarDolar(valor: number): string {
  if (valor > 0 && valor < 0.01) return 'menos de US$ 0,01';
  return `US$ ${valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
