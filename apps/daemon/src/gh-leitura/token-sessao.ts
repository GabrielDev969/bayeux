import { SetMetadata, type CanActivate, type ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { GhSessoesService, type SessaoGh } from './gh-sessoes.service';

/** Rota que aceita só o token de uma sessão do agente (`gh` só de leitura), nunca o do daemon. */
export const TOKEN_SESSAO_GH = 'bayeux:token-sessao-gh';
export const TokenDaSessaoGh = () => SetMetadata(TOKEN_SESSAO_GH, true);

/** Pedido já conferido: a sessão dona do token. */
export type PedidoComSessaoGh = Request & { sessaoGh?: SessaoGh };

/** Confere o token da sessão do agente (`Authorization: Bearer <token da sessão>`). */
@Injectable()
export class SessaoGhGuard implements CanActivate {
  constructor(private readonly sessoes: GhSessoesService) {}

  canActivate(contexto: ExecutionContext): boolean {
    const req = contexto.switchToHttp().getRequest<PedidoComSessaoGh>();
    const [tipo, token] = (req.headers.authorization ?? '').split(' ');
    const sessao = tipo === 'Bearer' ? this.sessoes.conferir(token) : null;
    if (!sessao) throw new UnauthorizedException('Token ausente ou inválido.');
    req.sessaoGh = sessao;
    return true;
  }
}
