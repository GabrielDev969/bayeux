import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { TOKEN_SESSAO_GH } from '../gh-leitura/token-sessao';
import { tokenValido } from './token';

/**
 * Exige `Authorization: Bearer <token>` em todas as rotas da API. As rotas marcadas com `TokenDaSessaoGh` (o `gh` só
 * de leitura do agente, v0.15) não aceitam o token do daemon: conferem o token da sessão no guarda delas.
 */
@Injectable()
export class TokenGuard implements CanActivate {
  constructor(
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
    private readonly reflector: Reflector,
  ) {}

  canActivate(contexto: ExecutionContext): boolean {
    if (this.reflector.getAllAndOverride<boolean>(TOKEN_SESSAO_GH, [contexto.getHandler(), contexto.getClass()])) return true;
    const req = contexto.switchToHttp().getRequest<Request>();
    const [tipo, token] = (req.headers.authorization ?? '').split(' ');
    if (tipo !== 'Bearer' || !tokenValido(token, this.opcoes.token)) {
      throw new UnauthorizedException('Token ausente ou inválido.');
    }
    return true;
  }
}
