import Stripe from 'stripe';
import { centavos } from '@/lib/dinheiro';

const stripe = new Stripe(process.env.STRIPE_KEY ?? '');

export async function POST(req: Request) {
  const { total } = await req.json();
  const sessao = await stripe.checkout.sessions.create({ mode: 'payment', line_items: [{ price_data: { unit_amount: centavos(total) } }] });
  return Response.json({ url: sessao.url });
}
