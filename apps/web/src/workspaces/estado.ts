import type { EventoClone, PapelRepositorio, RepositorioDoWorkspace } from '@bayeux/core';

/** Andamento de um clone na linha do repositório. */
export interface EstadoClone {
  estado: EventoClone['estado'];
  percentual: number | null;
  fase?: string;
  mensagem?: string;
}

/** Último evento `workspace.clone` de cada repositório (uma nova tentativa limpa o erro anterior). */
export function estadoDoClone(eventos: EventoClone[]): Record<string, EstadoClone> {
  const r: Record<string, EstadoClone> = {};
  for (const e of eventos) {
    r[e.repoId] = {
      estado: e.estado,
      percentual: e.percentual ?? null,
      ...(e.fase ? { fase: e.fase } : {}),
      ...(e.mensagem ? { mensagem: e.mensagem } : {}),
    };
  }
  return r;
}

const ORDEM_PAPEL: Record<PapelRepositorio, number> = { infra: 0, backend: 1, frontend: 2, outro: 3 };

/** Mesma ordem do daemon: infra, backend, frontend, outro e depois `ordem`. */
export function ordenarPorPapel<T extends Pick<RepositorioDoWorkspace, 'papel' | 'ordem'>>(repos: T[]): T[] {
  return [...repos].sort((a, b) => ORDEM_PAPEL[a.papel] - ORDEM_PAPEL[b.papel] || a.ordem - b.ordem);
}

/**
 * Sobe (`-1`) ou desce (`1`) um repositório entre os do mesmo papel (o papel manda na ordem geral).
 * Devolve só as mudanças de `ordem` a enviar ao daemon; vazio nas pontas.
 */
export function moverRepositorio(
  repos: RepositorioDoWorkspace[],
  repoId: string,
  delta: -1 | 1,
): { repoId: string; ordem: number }[] {
  const alvo = repos.find((r) => r.id === repoId);
  if (!alvo) return [];
  const grupo = ordenarPorPapel(repos.filter((r) => r.papel === alvo.papel));
  const de = grupo.findIndex((r) => r.id === repoId);
  const para = de + delta;
  if (para < 0 || para >= grupo.length) return [];
  const novo = [...grupo];
  const [movido] = novo.splice(de, 1);
  novo.splice(para, 0, movido!);
  const repetidas = new Set(grupo.map((r) => r.ordem)).size !== grupo.length;
  const base = grupo[0]!.ordem;
  const ordens = repetidas ? novo.map((_, i) => base + i) : grupo.map((r) => r.ordem);
  const antes = new Map(grupo.map((r) => [r.id, r.ordem]));
  return novo.flatMap((r, i) => (antes.get(r.id) === ordens[i] ? [] : [{ repoId: r.id, ordem: ordens[i]! }]));
}

/** Pedido que originou um clone (para "Tentar de novo"). */
export interface PedidoClone {
  url: string;
  repo?: string;
}

export interface CloneEmAndamento extends EstadoClone {
  pedido?: PedidoClone;
}

/** Clones por workspace e por repositório: fica no app, então sobrevive a trocar de tela. */
export type ClonesPorWorkspace = Record<string, Record<string, CloneEmAndamento>>;

export type AcaoClones =
  | { tipo: 'evento'; evento: EventoClone }
  | { tipo: 'pedido'; workspaceId: string; repoId: string; pedido: PedidoClone }
  | { tipo: 'descartar'; workspaceId: string; repoId: string };

/**
 * Evento do clone → estado: começa, anda, termina (`concluido` sai quando a lista do workspace já o mostra,
 * por `descartar`) ou falha (o erro fica até descartar ou tentar de novo). Eventos de outro workspace não se misturam.
 */
export function reduzirClones(estado: ClonesPorWorkspace, acao: AcaoClones): ClonesPorWorkspace {
  switch (acao.tipo) {
    case 'evento': {
      const { workspaceId, repoId } = acao.evento;
      const atual = estado[workspaceId] ?? {};
      const pedido = atual[repoId]?.pedido;
      return {
        ...estado,
        [workspaceId]: { ...atual, [repoId]: { ...estadoDoClone([acao.evento])[repoId]!, ...(pedido ? { pedido } : {}) } },
      };
    }
    case 'pedido': {
      const atual = estado[acao.workspaceId] ?? {};
      return {
        ...estado,
        [acao.workspaceId]: { ...atual, [acao.repoId]: { ...(atual[acao.repoId] ?? { estado: 'clonando', percentual: null }), pedido: acao.pedido } },
      };
    }
    case 'descartar': {
      const { [acao.repoId]: _fora, ...resto } = estado[acao.workspaceId] ?? {};
      return { ...estado, [acao.workspaceId]: resto };
    }
  }
}
