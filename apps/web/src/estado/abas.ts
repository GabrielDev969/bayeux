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
  /** Fixada: fica à esquerda, compacta, e não fecha com "fechar outras". */
  fixada?: boolean;
}

export interface EstadoAbas {
  abas: Aba[];
  ativa: string | null;
  /** Abas fechadas, a mais recente por último (reabrir com Cmd/Ctrl+Shift+T). */
  fechadas?: Aba[];
  /** Abas mostradas lado a lado com a ativa, em colunas de conversa. */
  divididas?: string[];
  /** Modo foco: só as conversas na tela. */
  foco?: boolean;
}

/** Quantas abas fechadas dá para reabrir. */
const MAX_FECHADAS = 20;
/** Colunas lado a lado, contando a ativa. */
export const MAX_COLUNAS = 4;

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
  | { tipo: 'fecharDoProjeto'; projetoId: string }
  | { tipo: 'fixar'; id: string; fixada: boolean }
  /** Põe a aba na posição `para` (as fixadas ficam sempre antes das outras). */
  | { tipo: 'mover'; id: string; para: number }
  | { tipo: 'fecharOutras'; id: string }
  | { tipo: 'reabrir' }
  /** Mostra a aba ao lado da ativa (ou a tira da divisão). */
  | { tipo: 'dividir'; id: string }
  | { tipo: 'desdividir'; id: string }
  | { tipo: 'foco'; ligado?: boolean }
  /** Volta abas fixadas e divisões guardadas desta janela. */
  | { tipo: 'restaurar'; abas: Aba[]; divididas: string[] };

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

/** Fixadas antes das outras, mantendo a ordem dentro de cada grupo. */
function ordenar(abas: Aba[]): Aba[] {
  return [...abas.filter((a) => a.fixada), ...abas.filter((a) => !a.fixada)];
}

/** Colunas de conversa da tela: a ativa e as divididas (sem repetir, só abas que existem). */
export function colunasDeConversa(estado: EstadoAbas): string[] {
  if (!estado.ativa) return [];
  const ids = [estado.ativa, ...(estado.divididas ?? [])].filter((id): id is string => !!id && estado.abas.some((a) => a.id === id));
  return [...new Set(ids)].slice(0, MAX_COLUNAS);
}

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
      return { ...estado, abas, ativa: acao.aba.id };
    }
    case 'garantir':
      return estado.abas.some((a) => a.id === acao.aba.id)
        ? estado
        : { ...estado, abas: [...estado.abas, acao.aba] };
    case 'fechar': {
      const indice = estado.abas.findIndex((a) => a.id === acao.id);
      if (indice < 0) return estado;
      const fechada = estado.abas[indice] as Aba;
      const abas = estado.abas.filter((a) => a.id !== acao.id);
      let ativa = estado.ativa;
      if (estado.ativa === acao.id) {
        // Com divisão, a próxima coluna vira a ativa; sem ela, a vizinha.
        const proxima = (estado.divididas ?? []).find((id) => id !== acao.id && abas.some((a) => a.id === id));
        ativa = proxima ?? (abas[indice] ?? abas[indice - 1])?.id ?? null;
      }
      const divididas = (estado.divididas ?? []).filter((id) => id !== acao.id && id !== ativa);
      const fechadas = [...(estado.fechadas ?? []).filter((a) => a.id !== fechada.id), fechada].slice(-MAX_FECHADAS);
      return { ...estado, abas, ativa, divididas, fechadas, foco: abas.length ? estado.foco : false };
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
    case 'fecharDoProjeto': {
      const depois = estado.abas
        .filter((a) => projetoDaAba(a) === acao.projetoId)
        .reduce((e, a) => reduzirAbas(e, { tipo: 'fechar', id: a.id }), estado);
      // O projeto saiu da lista: as abas dele não voltam pelo "reabrir".
      return { ...depois, fechadas: (depois.fechadas ?? []).filter((a) => projetoDaAba(a) !== acao.projetoId) };
    }
    case 'fixar': {
      if (!estado.abas.some((a) => a.id === acao.id)) return estado;
      const abas = estado.abas.map((a) => (a.id === acao.id ? { ...a, fixada: acao.fixada } : a));
      // Fixar leva a aba para o fim das fixadas; soltar, para o começo das outras.
      const aba = abas.find((a) => a.id === acao.id) as Aba;
      const resto = abas.filter((a) => a.id !== acao.id);
      const fixadas = resto.filter((a) => a.fixada);
      const outras = resto.filter((a) => !a.fixada);
      return { ...estado, abas: [...fixadas, aba, ...outras] };
    }
    case 'mover': {
      const aba = estado.abas.find((a) => a.id === acao.id);
      if (!aba) return estado;
      const resto = estado.abas.filter((a) => a.id !== acao.id);
      const para = Math.max(0, Math.min(acao.para, resto.length));
      return { ...estado, abas: ordenar([...resto.slice(0, para), aba, ...resto.slice(para)]) };
    }
    case 'fecharOutras':
      return estado.abas
        .filter((a) => a.id !== acao.id && !a.fixada)
        .reduce((e, a) => reduzirAbas(e, { tipo: 'fechar', id: a.id }), reduzirAbas(estado, { tipo: 'ativar', id: acao.id }));
    case 'reabrir': {
      const fechadas = [...(estado.fechadas ?? [])];
      const aba = fechadas.pop();
      if (!aba) return estado;
      return { ...reduzirAbas({ ...estado, fechadas }, { tipo: 'abrir', aba }), abas: ordenar([...estado.abas.filter((a) => a.id !== aba.id), aba]) };
    }
    case 'dividir': {
      if (!estado.abas.some((a) => a.id === acao.id)) return estado;
      if (estado.ativa === null) return { ...estado, ativa: acao.id };
      if (acao.id === estado.ativa || estado.divididas?.includes(acao.id)) return estado;
      const divididas = [...(estado.divididas ?? []), acao.id].slice(-(MAX_COLUNAS - 1));
      return { ...estado, divididas };
    }
    case 'desdividir':
      return { ...estado, divididas: (estado.divididas ?? []).filter((id) => id !== acao.id) };
    case 'foco': {
      const ligado = acao.ligado ?? !estado.foco;
      // Sem aba aberta não há conversa para focar.
      if (ligado && estado.abas.length === 0) return estado;
      return { ...estado, foco: ligado, ativa: ligado && estado.ativa === null ? (estado.abas[0]?.id ?? null) : estado.ativa };
    }
    case 'restaurar': {
      const novas = acao.abas.filter((a) => !estado.abas.some((b) => b.id === a.id));
      const abas = ordenar([...estado.abas, ...novas]);
      const divididas = acao.divididas.filter((id) => abas.some((a) => a.id === id));
      return { ...estado, abas, divididas };
    }
  }
}

/** Chave das abas fixadas e da divisão desta janela no `localStorage`. */
export const CHAVE_ABAS = 'bayeux.abas';

interface AbasGuardadas {
  abas: Aba[];
  divididas: string[];
}

/** O que volta ao reabrir o app: as abas fixadas e as divididas (sem status, que vem do daemon). */
export function guardarAbas(estado: EstadoAbas): AbasGuardadas {
  const divididas = estado.divididas ?? [];
  const abas = estado.abas
    .filter((a) => a.fixada || divididas.includes(a.id) || (divididas.length > 0 && a.id === estado.ativa))
    .map(({ status: _status, ...a }) => a);
  return { abas, divididas: estado.ativa && divididas.length ? [estado.ativa, ...divididas] : divididas };
}

/** Lê o que foi guardado, descartando o que não tiver a forma esperada. */
export function lerAbasGuardadas(texto: string | null): AbasGuardadas {
  try {
    const dados = JSON.parse(texto ?? '') as Partial<AbasGuardadas>;
    const abas = (Array.isArray(dados.abas) ? dados.abas : []).filter(
      (a): a is Aba =>
        !!a && typeof a.id === 'string' && typeof a.titulo === 'string' && a.destino?.tipo === 'agente' && typeof a.destino.projetoId === 'string' && typeof a.destino.tarefaId === 'string',
    );
    const divididas = (Array.isArray(dados.divididas) ? dados.divididas : []).filter((id): id is string => typeof id === 'string');
    return { abas: abas.map((a) => ({ ...a, id: idDaAba(a.destino) })), divididas };
  } catch {
    return { abas: [], divididas: [] };
  }
}
