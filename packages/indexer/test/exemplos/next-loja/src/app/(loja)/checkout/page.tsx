'use client';

import { ResumoCarrinho } from '@/components/checkout/ResumoCarrinho';
import { BotaoPagar } from './BotaoPagar';

export default function Checkout() {
  async function pagar() {
    await fetch('/api/pagamentos', { method: 'POST' });
  }
  return (
    <main>
      <ResumoCarrinho />
      <BotaoPagar aoPagar={pagar} />
    </main>
  );
}
