/**
 * Nome da coluna como o agente o vê: vem do board (texto de terceiros), então sem crases nem quebras de linha e
 * com no máximo 40 caracteres. `mover_coluna` compara por este nome.
 */
export function nomeDaColunaNoPrompt(nome: string): string {
  return nome
    .replace(/[`\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
    .trim();
}
