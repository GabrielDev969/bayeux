import type { AnaliseImportacao, AplicarImportacao, ItemImportacao, ResultadoImportacao, SugestaoImportacao } from '@bayeux/core';

/** Escolha do usuário para um item da análise. */
export interface EscolhaItem {
  destino: SugestaoImportacao;
  /** "Li e quero importar mesmo assim": exigido quando o filtro de injeção achou algo no item. */
  liOsAchados: boolean;
}

export type Escolhas = Record<string, EscolhaItem>;

/** Destinos que o tipo aceita: regras só vão para as instruções do workspace. */
export function destinosDoItem(item: Pick<ItemImportacao, 'tipo'>): SugestaoImportacao[] {
  return item.tipo === 'regras' ? ['workspace', 'ignorar'] : ['workspace', 'biblioteca', 'ignorar'];
}

/** Escolhas iniciais: a sugestão da IA (dentro do que o tipo aceita), sem confirmar achados. */
export function escolhasIniciais(analise: AnaliseImportacao): Escolhas {
  return Object.fromEntries(
    analise.itens.map((i) => [i.id, { destino: destinosDoItem(i).includes(i.sugestao) ? i.sugestao : 'ignorar', liOsAchados: false }]),
  );
}

export interface ResumoImportacao {
  /** O que vai no `POST /importacao/aplicar`. */
  itens: AplicarImportacao['itens'];
  /** Itens com achados de injeção confirmados ("Li e quero importar mesmo assim"): o daemon exige a lista. */
  confirmarAchados: string[];
  /** Itens com achados de injeção que o usuário quer importar mas ainda não confirmou. */
  aConfirmar: string[];
  /** Itens marcados para importar que têm caminhos fixos (a correção vale para eles). */
  comCaminhosFixos: number;
  /** Texto do botão. */
  rotulo: string;
}

/**
 * Pedido de importação a partir das escolhas: só os itens com destino; os com achados de injeção só entram
 * depois do "Li e quero importar mesmo assim". "Corrigir caminhos fixos" vale só para quem tem caminhos fixos.
 */
export function resumoDaImportacao(analise: AnaliseImportacao, escolhas: Escolhas, corrigirCaminhos: boolean): ResumoImportacao {
  const itens: AplicarImportacao['itens'] = [];
  const aConfirmar: string[] = [];
  const confirmarAchados: string[] = [];
  let comCaminhosFixos = 0;
  for (const item of analise.itens) {
    const escolha = escolhas[item.id];
    if (!escolha || escolha.destino === 'ignorar' || !destinosDoItem(item).includes(escolha.destino)) continue;
    if (item.achadosInjecao.length && !escolha.liOsAchados) {
      aConfirmar.push(item.id);
      continue;
    }
    if (item.achadosInjecao.length) confirmarAchados.push(item.id);
    const fixos = item.caminhosFixos.length > 0;
    if (fixos) comCaminhosFixos++;
    itens.push({ id: item.id, destino: escolha.destino as 'workspace' | 'biblioteca', corrigirCaminhos: corrigirCaminhos && fixos });
  }
  const n = itens.length;
  return { itens, confirmarAchados, aConfirmar, comCaminhosFixos, rotulo: n === 0 ? 'Nada para importar' : n === 1 ? 'Importar 1 item' : `Importar ${n} itens` };
}

/** Motivo de um item ignorado, com o nome dele e o que fazer quando a análise venceu. */
export function explicarIgnorados(resultado: Pick<ResultadoImportacao, 'ignorados'>, analise: AnaliseImportacao): { nome: string; motivo: string }[] {
  return resultado.ignorados.map((i) => {
    const nome = analise.itens.find((x) => x.id === i.id)?.nome ?? i.id;
    const vencida = /última análise|analise a pasta de novo/i.test(i.motivo);
    return {
      nome,
      motivo: vencida ? 'Este item não está mais na análise do daemon (houve outra análise deste projeto depois desta): faça a análise de novo.' : i.motivo,
    };
  });
}
