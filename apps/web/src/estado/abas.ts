/** Status mostrado no ponto colorido da aba (cores na especificação). */
export type StatusAba =
  | 'estudando'
  | 'trabalhando'
  | 'revisando'
  | 'testando'
  | 'pronto'
  | 'aguardando'
  | 'falhou';

export type DestinoAba =
  | { tipo: 'projetos' }
  | { tipo: 'configuracoes' }
  | { tipo: 'projeto'; projetoId: string }
  | { tipo: 'grafo'; projetoId: string }
  | { tipo: 'instrucoes'; projetoId: string };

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
  | { tipo: 'renomear'; id: string; titulo: string };

export function idDaAba(destino: DestinoAba): string {
  return 'projetoId' in destino ? `${destino.tipo}:${destino.projetoId}` : destino.tipo;
}

export function novaAba(destino: DestinoAba, titulo: string): Aba {
  return { id: idDaAba(destino), titulo, destino };
}

export const ESTADO_INICIAL: EstadoAbas = {
  abas: [novaAba({ tipo: 'projetos' }, 'Projetos')],
  ativa: 'projetos',
};

/** Ids das abas ligadas a um projeto (fechadas quando ele sai da lista). */
export function abasDoProjeto(projetoId: string): string[] {
  return (['projeto', 'grafo', 'instrucoes'] as const).map((tipo) => idDaAba({ tipo, projetoId }));
}

/** Abrir uma aba que já existe só a ativa (e atualiza o título). */
export function reduzirAbas(estado: EstadoAbas, acao: AcaoAbas): EstadoAbas {
  switch (acao.tipo) {
    case 'abrir': {
      const existe = estado.abas.some((a) => a.id === acao.aba.id);
      const abas = existe
        ? estado.abas.map((a) => (a.id === acao.aba.id ? { ...a, titulo: acao.aba.titulo } : a))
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
  }
}
