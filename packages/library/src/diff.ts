import type { LinhaDiff } from '@bayeux/core';

/** Acima disso (linhas de `a` × linhas de `b`), o diff não procura linhas em comum: mostra tudo que saiu e tudo que entrou. */
const LIMITE_CELULAS = 4_000_000;

function linhas(texto: string): string[] {
  if (texto === '') return [];
  const lista = texto.replace(/\r\n/g, '\n').split('\n');
  if (lista[lista.length - 1] === '') lista.pop();
  return lista;
}

/**
 * Diff de linhas pela maior subsequência comum. `maxLinhas` corta a saída (para a tela);
 * `cortado` diz se cortou.
 */
export function diffLinhas(antes: string, depois: string, maxLinhas = 2000): { linhas: LinhaDiff[]; cortado: boolean } {
  const a = linhas(antes);
  const b = linhas(depois);
  const saida: LinhaDiff[] = [];

  // Começo e fim iguais saem sem entrar na tabela.
  let inicio = 0;
  while (inicio < a.length && inicio < b.length && a[inicio] === b[inicio]) inicio++;
  let fimA = a.length;
  let fimB = b.length;
  while (fimA > inicio && fimB > inicio && a[fimA - 1] === b[fimB - 1]) {
    fimA--;
    fimB--;
  }
  for (let i = 0; i < inicio; i++) saida.push({ tipo: 'igual', texto: a[i]! });

  const meioA = a.slice(inicio, fimA);
  const meioB = b.slice(inicio, fimB);
  const n = meioA.length;
  const m = meioB.length;
  if (n * m > LIMITE_CELULAS) {
    for (const t of meioA) saida.push({ tipo: 'removida', texto: t });
    for (const t of meioB) saida.push({ tipo: 'adicionada', texto: t });
  } else {
    // tabela[i][j] = tamanho da maior subsequência comum de meioA[i..] e meioB[j..]
    const tabela: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        tabela[i]![j] = meioA[i] === meioB[j] ? tabela[i + 1]![j + 1]! + 1 : Math.max(tabela[i + 1]![j]!, tabela[i]![j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (meioA[i] === meioB[j]) {
        saida.push({ tipo: 'igual', texto: meioA[i]! });
        i++;
        j++;
      } else if (tabela[i + 1]![j]! >= tabela[i]![j + 1]!) {
        saida.push({ tipo: 'removida', texto: meioA[i++]! });
      } else {
        saida.push({ tipo: 'adicionada', texto: meioB[j++]! });
      }
    }
    while (i < n) saida.push({ tipo: 'removida', texto: meioA[i++]! });
    while (j < m) saida.push({ tipo: 'adicionada', texto: meioB[j++]! });
  }

  for (let i = fimA; i < a.length; i++) saida.push({ tipo: 'igual', texto: a[i]! });
  const cortado = saida.length > maxLinhas;
  return { linhas: cortado ? saida.slice(0, maxLinhas) : saida, cortado };
}
