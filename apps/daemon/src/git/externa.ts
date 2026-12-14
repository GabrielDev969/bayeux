/** Quem é "de dentro" do repositório; o resto só dispara agente com aprovação. */
const ASSOCIACOES_DE_DENTRO = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/**
 * Pessoa de fora: quem não é dono, membro nem colaborador. A associação vale para o repositório da issue,
 * então uma issue de outro repositório (num GitHub Project) é sempre tratada como de fora.
 */
export function issueExterna(
  associacao: string,
  repoDaIssue?: string,
  repoDoProjeto?: string | null,
): boolean {
  if (
    repoDaIssue !== undefined &&
    (!repoDoProjeto || repoDaIssue.toLowerCase() !== repoDoProjeto.toLowerCase())
  )
    return true;
  return !ASSOCIACOES_DE_DENTRO.has(associacao.toUpperCase());
}
