/** Interpreta JSON com comentários e vírgulas finais (formato do tsconfig). `undefined` se inválido. */
export function lerJsonc(texto: string): unknown {
  let saida = '';
  let emString = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]!;
    const prox = texto[i + 1];
    if (emString) {
      saida += c;
      if (c === '\\') {
        saida += prox ?? '';
        i++;
      } else if (c === '"') emString = false;
      continue;
    }
    if (c === '"') {
      emString = true;
      saida += c;
    } else if (c === '/' && prox === '/') {
      while (i < texto.length && texto[i] !== '\n') i++;
      saida += '\n';
    } else if (c === '/' && prox === '*') {
      i += 2;
      while (i < texto.length && !(texto[i] === '*' && texto[i + 1] === '/')) i++;
      i++;
    } else {
      saida += c;
    }
  }
  // Vírgulas finais (fora de strings, já que as strings não têm `,}` relevantes após a limpeza acima).
  saida = saida.replace(/,(\s*[}\]])/g, '$1');
  try {
    return JSON.parse(saida);
  } catch {
    return undefined;
  }
}
