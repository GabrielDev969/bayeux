import {
  rotuloArea,
  rotuloPadraoDaEtapa,
  type EstadoOrquestracao,
  type Orquestracao,
  type ResumoOrquestracao,
} from '@bayeux/core';

const hora = (iso: string) =>
  new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Linha do cartão: "Revisão · revisor · rodada 2", "Na fila · posição 2", "Bloqueada por T-003 em checkout". */
export function linhaDaEquipe(o: ResumoOrquestracao): string {
  const etapa = o.nomeEtapa ?? (o.etapa ? rotuloPadraoDaEtapa(o.etapa) : 'Equipe');
  switch (o.estado) {
    case 'fila':
      return o.posicaoFila
        ? `Na fila do orquestrador · posição ${o.posicaoFila}`
        : 'Na fila do orquestrador';
    case 'bloqueada':
      return o.bloqueadaPor
        ? `Bloqueada: ${o.bloqueadaPor.codigo} está em ${rotuloArea(o.bloqueadaPor.area)}`
        : 'Bloqueada';
    case 'pausada-limite':
      return o.retomarEm ? `Pausada pelo limite até ${hora(o.retomarEm)}` : 'Pausada pelo limite';
    case 'concluida':
      return 'Equipe entregou para revisão';
    case 'assumida':
      return 'Com você (equipe encerrada)';
    default: {
      const partes = [etapa];
      if (o.agente) partes.push(o.agente);
      if (o.rodada > 1) partes.push(`rodada ${o.rodada}`);
      if (o.estado === 'aguardando') partes.push('esperando você');
      if (o.estado === 'falhou') partes.push('falhou');
      return partes.join(' · ');
    }
  }
}

export const ROTULO_ESTADO_EQUIPE: Record<EstadoOrquestracao, string> = {
  fila: 'Na fila',
  bloqueada: 'Bloqueada',
  rodando: 'Trabalhando',
  'pausada-limite': 'Pausada pelo limite',
  aguardando: 'Esperando você',
  concluida: 'Entregue',
  falhou: 'Falhou',
  assumida: 'Com você',
};

/** "Mais uma rodada" / "Continuar" e "Assumir eu" só fazem sentido com a equipe parada. */
export function podeContinuar(estado: EstadoOrquestracao): boolean {
  return estado === 'aguardando' || estado === 'falhou' || estado === 'pausada-limite';
}

export function podeAssumir(estado: EstadoOrquestracao): boolean {
  return estado !== 'assumida' && estado !== 'concluida';
}

export function formatarUsd(v: number): string {
  return `US$ ${v.toFixed(2).replace('.', ',')}`;
}

/** "US$ 0,42 de US$ 2,00" (ou só o gasto, sem orçamento). */
export function custoDaEquipe(o: Pick<Orquestracao, 'custoUsd' | 'equipe'>): string {
  const orc = o.equipe.orcamentoPorTarefaUsd;
  return orc === null
    ? formatarUsd(o.custoUsd)
    : `${formatarUsd(o.custoUsd)} de ${formatarUsd(orc)}`;
}

/** Junta um resumo novo na lista (pelo id da tarefa). */
export function juntarResumo(
  lista: ResumoOrquestracao[],
  o: ResumoOrquestracao,
): ResumoOrquestracao[] {
  const i = lista.findIndex((x) => x.tarefaId === o.tarefaId);
  if (i < 0) return [...lista, o];
  const copia = lista.slice();
  copia[i] = o;
  return copia;
}

/** Resumo a partir da orquestração completa (evento `orquestracao.atualizada`). */
export function resumoDe(o: Orquestracao): ResumoOrquestracao {
  return {
    tarefaId: o.tarefaId,
    estado: o.estado,
    etapa: o.etapa,
    nomeEtapa: o.nomeEtapa,
    agente: o.agente,
    rodada: o.rodada,
    retornos: o.retornos,
    bloqueadaPor: o.bloqueadaPor,
    posicaoFila: o.posicaoFila,
    retomarEm: o.retomarEm,
    degrau: o.degrau,
  };
}
