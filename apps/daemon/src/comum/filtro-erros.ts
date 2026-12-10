import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { ErroApi } from '@bayeux/core';
import type { Response } from 'express';

/** Padroniza erros no formato `{ statusCode, mensagem, detalhes? }`. */
@Catch()
export class FiltroErros implements ExceptionFilter {
  private readonly logger = new Logger('Erros');

  catch(erro: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    let corpo: ErroApi;

    if (erro instanceof HttpException) {
      const statusCode = erro.getStatus();
      const resposta = erro.getResponse();
      if (typeof resposta === 'object' && resposta && 'mensagem' in resposta) {
        const r = resposta as { mensagem: string; detalhes?: unknown };
        corpo = { statusCode, mensagem: r.mensagem, detalhes: r.detalhes };
      } else {
        corpo = { statusCode, mensagem: erro.message };
      }
    } else {
      this.logger.error(erro);
      corpo = { statusCode: HttpStatus.INTERNAL_SERVER_ERROR, mensagem: 'Erro interno do daemon.' };
    }
    res.status(corpo.statusCode).json(corpo);
  }
}
