import type { QuadroBoard } from '@bayeux/core';

/** Valores sem board (desenho §2). */
export const PRIORIDADES_PADRAO = ['Crítica', 'Alta', 'Média', 'Baixa'];
export const TAMANHOS_PADRAO = ['XS', 'S', 'M', 'L', 'XL'];

export interface OpcoesCampos {
  /** `null`: sem board, labels em texto livre. */
  labels: string[] | null;
  prioridades: string[];
  tamanhos: string[];
  /** `null`: sem board (o campo Item Type não aparece). */
  itemTypes: string[] | null;
}

function opcoesDoCampo(quadro: QuadroBoard, campoId: string | undefined): string[] {
  return quadro.campos.find((c) => c.id === campoId)?.opcoes.map((o) => o.nome) ?? [];
}

/** Listas do formulário de campos: as do board (padrão e campos ligados) ou, sem board, as padrão. */
export function opcoesDosCampos(quadro: QuadroBoard | null): OpcoesCampos {
  if (!quadro || quadro.tipo !== 'github')
    return {
      labels: null,
      prioridades: PRIORIDADES_PADRAO,
      tamanhos: TAMANHOS_PADRAO,
      itemTypes: null,
    };
  const prioridades = opcoesDoCampo(quadro, quadro.correspondencia.prioridade);
  const tamanhos = opcoesDoCampo(quadro, quadro.correspondencia.tamanho);
  return {
    labels: [...new Set((quadro.padrao?.labels ?? []).map((l) => l.nome))],
    prioridades: prioridades.length ? prioridades : PRIORIDADES_PADRAO,
    tamanhos: tamanhos.length ? tamanhos : TAMANHOS_PADRAO,
    itemTypes: opcoesDoCampo(quadro, quadro.correspondencia.tipoNoBoard),
  };
}

/** `2026-12-05` → `05/12`. */
export function diaMes(data: string): string {
  const [, m, d] = data.split('-');
  return `${d}/${m}`;
}

export function labelsDoCartao(labels: string[], max = 3): { visiveis: string[]; mais: number } {
  return { visiveis: labels.slice(0, max), mais: Math.max(0, labels.length - max) };
}

/** Labels digitadas separadas por vírgula. */
export function labelsDoTexto(texto: string): string[] {
  return [
    ...new Set(
      texto
        .split(',')
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ];
}
