import type { StatusTarefa } from '@bayeux/core';

/** Status mostrado no ponto colorido da aba (cores na especificação). */
export type StatusAba = StatusTarefa;

/**
 * As abas, como as de um navegador, são dos agentes: uma aba por agente trabalhando numa tarefa
 * (especificação, "Abas"). As telas do projeto (grafo, tarefas, instruções) abrem no centro, sem aba
 * (ver `navegacao.ts`). A aba mostra a tarefa no centro e a conversa no painel da direita.
 */
export type DestinoAba = { tipo: 'agente'; projetoId: string; tarefaId: string };

export interface Aba {
  id: string;
  titulo: string;
  destino: DestinoAba;
  status?: StatusAba;
}

export interface EstadoAbas {
  abas: Aba[];
  ativa: string | null;
}

export type AcaoAbas =
  | { tipo: 'abrir'; aba: Aba }
  /** Acrescenta a aba se ainda não existir, sem trocar a ativa (agentes que já estavam rodando). */
  | { tipo: 'garantir'; aba: Aba }
  | { tipo: 'fechar'; id: string }
  | { tipo: 'ativar'; id: string }
  /** Volta para a página da janela, deixando as abas abertas. */
  | { tipo: 'desativar' }
  | { tipo: 'status'; id: string; titulo: string; status: StatusAba }
  /** Fecha todas as abas ligadas ao projeto (quando ele sai da lista). */
  | { tipo: 'fecharDoProjeto'; projetoId: string };

export function idDaAba(destino: DestinoAba): string {
  return `${destino.tipo}:${destino.tarefaId}`;
}

export function projetoDaAba(aba: Aba | undefined): string | null {
  return aba?.destino.projetoId ?? null;
}

export function novaAba(destino: DestinoAba, titulo: string, status?: StatusAba): Aba {
  return { id: idDaAba(destino), titulo, destino, ...(status ? { status } : {}) };
}

export const ESTADO_INICIAL: EstadoAbas = { abas: [], ativa: null };

/** Abrir uma aba que já existe só a ativa (e atualiza o título). `ativa: null` mostra a página da janela. */
export function reduzirAbas(estado: EstadoAbas, acao: AcaoAbas): EstadoAbas {
  switch (acao.tipo) {
    case 'abrir': {
      const existe = estado.abas.some((a) => a.id === acao.aba.id);
      const abas = existe
        ? estado.abas.map((a) =>
            a.id === acao.aba.id
              ? { ...a, titulo: acao.aba.titulo, destino: acao.aba.destino, ...(acao.aba.status ? { status: acao.aba.status } : {}) }
              : a,
          )
        : [...estado.abas, acao.aba];
      return { abas, ativa: acao.aba.id };
    }
    case 'garantir':
      return estado.abas.some((a) => a.id === acao.aba.id)
        ? estado
        : { ...estado, abas: [...estado.abas, acao.aba] };
    case 'fechar': {
      const indice = estado.abas.findIndex((a) => a.id === acao.id);
      if (indice < 0) return estado;
      const abas = estado.abas.filter((a) => a.id !== acao.id);
      let ativa = estado.ativa;
      if (estado.ativa === acao.id) {
        ativa = (abas[indice] ?? abas[indice - 1])?.id ?? null;
      }
      return { abas, ativa };
    }
    case 'desativar':
      return estado.ativa === null ? estado : { ...estado, ativa: null };
    case 'ativar':
      return estado.abas.some((a) => a.id === acao.id) ? { ...estado, ativa: acao.id } : estado;
    case 'status':
      return {
        ...estado,
        abas: estado.abas.map((a) => (a.id === acao.id ? { ...a, titulo: acao.titulo, status: acao.status } : a)),
      };
    case 'fecharDoProjeto':
      return estado.abas
        .filter((a) => projetoDaAba(a) === acao.projetoId)
        .reduce((e, a) => reduzirAbas(e, { tipo: 'fechar', id: a.id }), estado);
  }
}
