/** O Bay espera uma resposta: perguntou algo (em qualquer frase), monta um rascunho ou tem um cartão para o "sim". */
export function esperaRespostaDoUsuario(texto: string, temRascunho: boolean, temCartao: boolean): boolean {
  return temRascunho || temCartao || texto.includes('?');
}
