import { Injectable } from '@nestjs/common';
import Stripe from 'stripe';
import { PrismaService } from '../comum/prisma.service';

@Injectable()
export class PagamentosService {
  private readonly stripe = new Stripe(process.env.STRIPE_KEY ?? '');

  constructor(private readonly prisma: PrismaService) {}

  async pagar() {
    const sessao = await this.stripe.checkout.sessions.create({ mode: 'payment' });
    return this.prisma.pedido.create({ data: { total: 100, clienteId: 1, sessao: sessao.id } });
  }
}
