import type { StatusTarefa } from '@bayeux/core';

/** Status mostrado no ponto colorido da aba (cores na especificação). */
export type StatusAba = StatusTarefa;

export type DestinoAba =
  | { tipo: 'projetos' }
  | { tipo: 'configuracoes' }
  | { tipo: 'projeto'; projetoId: string }
  /** `noId`: nó a selecionar ao abrir (paleta de comandos). */
  | { tipo: 'grafo'; projetoId: string; noId?: string }
  | { tipo: 'instrucoes'; projetoId: string }
  | { tipo: 'tarefas'; projetoId: string }
  | { tipo: 'nova-tarefa'; projetoId: string }
  | { tipo: 'tarefa'; projetoId: string; tarefaId: string };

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
  | { tipo: 'fechar'; id: string }
  | { tipo: 'ativar'; id: string }
  | { tipo: 'renomear'; id: string; titulo: string }
  | { tipo: 'status'; id: string; titulo: string; status: StatusAba }
  /** Fecha todas as abas ligadas ao projeto (quando ele sai da lista). */
  | { tipo: 'fecharDoProjeto'; projetoId: string };

export function idDaAba(destino: DestinoAba): string {
  if (destino.tipo === 'tarefa') return `tarefa:${destino.tarefaId}`;
  return 'projetoId' in destino ? `${destino.tipo}:${destino.projetoId}` : destino.tipo;
}

/** Projeto da aba, se ela for de um projeto. */
export function projetoDaAba(aba: Aba | undefined): string | null {
  return aba && 'projetoId' in aba.destino ? aba.destino.projetoId : null;
}

export function novaAba(destino: DestinoAba, titulo: string, status?: StatusAba): Aba {
  return { id: idDaAba(destino), titulo, destino, ...(status ? { status } : {}) };
}

export const ESTADO_INICIAL: EstadoAbas = {
  abas: [novaAba({ tipo: 'projetos' }, 'Projetos')],
  ativa: 'projetos',
};

/** Abrir uma aba que já existe só a ativa (e atualiza o título). */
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
    case 'ativar':
      return estado.abas.some((a) => a.id === acao.id) ? { ...estado, ativa: acao.id } : estado;
    case 'renomear':
      return {
        ...estado,
        abas: estado.abas.map((a) => (a.id === acao.id ? { ...a, titulo: acao.titulo } : a)),
      };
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
