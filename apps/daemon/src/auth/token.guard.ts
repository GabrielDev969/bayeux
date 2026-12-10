import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { tokenValido } from './token';

/** Exige `Authorization: Bearer <token>` em todas as rotas da API. */
@Injectable()
export class TokenGuard implements CanActivate {
  constructor(@Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon) {}

  canActivate(contexto: ExecutionContext): boolean {
    const req = contexto.switchToHttp().getRequest<Request>();
    const [tipo, token] = (req.headers.authorization ?? '').split(' ');
    if (tipo !== 'Bearer' || !tokenValido(token, this.opcoes.token)) {
      throw new UnauthorizedException('Token ausente ou inválido.');
    }
    return true;
  }
}
