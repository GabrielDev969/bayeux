import { formatarPreco } from '@/lib/dinheiro';

export function ResumoCarrinho() {
  return <p>Total: {formatarPreco(1990)}</p>;
}
