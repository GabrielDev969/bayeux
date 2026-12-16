import { ErroDaemon } from '@/api/cliente';

export const MSG_ENTREGA_MUDOU = 'A entrega mudou desde a prévia; veja de novo.';

/**
 * 409 ao responder a pergunta `github` (a pergunta não espera mais, ou a entrega mudou depois da prévia): a mensagem
 * própria da tela. `null` para qualquer outro erro, que segue com a mensagem do daemon.
 */
export function erroDeRespostaGithub(erro: unknown, tipoDaPergunta: string): ErroDaemon | null {
  return tipoDaPergunta === 'github' && erro instanceof ErroDaemon && erro.statusCode === 409 ? new ErroDaemon(MSG_ENTREGA_MUDOU, 409) : null;
}
