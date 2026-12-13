import type { Complexidade, DetalhesTarefa } from '@bayeux/core';

/** O que a heurística sabe da tarefa antes de ela existir. */
export interface SinaisComplexidade {
  detalhes: DetalhesTarefa;
  /** Lugares do grafo escolhidos no "Onde". */
  locais: number;
  /** Arquivos prováveis distintos. */
  arquivos: number;
  /** Ligações (entrada + saída) dos nós escolhidos. */
  vizinhos: number;
}

export interface SugestaoComplexidade {
  nivel: Complexidade;
  pontos: number;
  motivos: string[];
}

/** Limites da heurística, em constantes para os testes. */
export const LIMITES = {
  locaisMuitos: 3,
  locaisDemais: 6,
  arquivosMuitos: 3,
  arquivosDemais: 8,
  vizinhosMuitos: 10,
  criteriosMuitos: 4,
  /** Até aqui é simples; a partir de `complexa`, complexa. */
  simples: 0,
  complexa: 3,
} as const;

/** Palavras que indicam bug sutil ou mudança grande (sem acento, minúsculas). */
const PALAVRAS_DIFICEIS = [
  'intermitente',
  'as vezes',
  'aleatori',
  'concorren',
  'race condition',
  'arquitetura',
  'migracao',
  'seguranca',
  'desempenho',
  'performance',
  'vazamento',
];

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

function textoDos(detalhes: DetalhesTarefa): string {
  return Object.entries(detalhes)
    .filter(([chave]) => chave !== 'tipo')
    .map(([, valor]) => (Array.isArray(valor) ? valor.join(' ') : String(valor)))
    .join(' ');
}

/**
 * Sugere simples, média ou complexa somando pontos por tipo, tamanho do lugar no grafo,
 * critérios de aceite e palavras que indicam dificuldade. O usuário pode trocar.
 */
export function sugerirComplexidade(s: SinaisComplexidade): SugestaoComplexidade {
  let pontos = 0;
  const motivos: string[] = [];
  const somar = (n: number, motivo: string) => {
    pontos += n;
    motivos.push(motivo);
  };

  const tipo = s.detalhes.tipo;
  if (tipo === 'feature') somar(1, 'Nova feature costuma tocar várias camadas.');
  if (tipo === 'refatoracao') somar(1, 'Refatoração mexe em código que outros usam.');
  if (tipo === 'documentacao') somar(-1, 'Documentação não altera código.');

  if (s.locais === 0) somar(1, 'Nenhum lugar do grafo escolhido: o agente vai precisar procurar.');
  else if (s.locais >= LIMITES.locaisDemais) somar(2, `${s.locais} lugares do grafo escolhidos.`);
  else if (s.locais >= LIMITES.locaisMuitos) somar(1, `${s.locais} lugares do grafo escolhidos.`);

  if (s.arquivos > LIMITES.arquivosDemais) somar(2, `${s.arquivos} arquivos prováveis.`);
  else if (s.arquivos > LIMITES.arquivosMuitos) somar(1, `${s.arquivos} arquivos prováveis.`);

  if (s.vizinhos > LIMITES.vizinhosMuitos) somar(1, `Os lugares escolhidos têm ${s.vizinhos} ligações no grafo.`);

  if (s.detalhes.criterios.length >= LIMITES.criteriosMuitos) {
    somar(1, `${s.detalhes.criterios.length} critérios de aceite.`);
  }

  const texto = normalizar(textoDos(s.detalhes));
  const achadas = PALAVRAS_DIFICEIS.filter((p) => texto.includes(p));
  if (achadas.length > 0) somar(1, `O pedido fala em ${achadas.map((p) => `"${p}"`).join(', ')}.`);

  const nivel: Complexidade = pontos <= LIMITES.simples ? 'simples' : pontos >= LIMITES.complexa ? 'complexa' : 'media';
  if (motivos.length === 0) motivos.push('Pedido pequeno e bem localizado.');
  return { nivel, pontos, motivos };
}
