import {
  PAPEL_DO_STATUS,
  type Coluna,
  type ColunaDaTarefa,
  type QuadroBoard,
  type Tarefa,
} from '@bayeux/core';

/** Colunas do quadro em ordem. */
export function colunasOrdenadas(quadro: Pick<QuadroBoard, 'colunas'>): Coluna[] {
  return [...quadro.colunas].sort((a, b) => a.ordem - b.ordem);
}

/**
 * Tarefas que aparecem no quadro. Local ("Só no Bayeux"): as que não estão em nenhum quadro do GitHub.
 * Do GitHub: as que têm coluna nele (uma issue ligada está nesse board).
 */
export function tarefasDoQuadro(
  tarefas: Tarefa[],
  quadro: QuadroBoard,
  quadros: QuadroBoard[],
): Tarefa[] {
  if (quadro.tipo === 'github')
    return tarefas.filter((t) => t.colunas.some((c) => c.quadroId === quadro.id));
  const doGithub = new Set(quadros.filter((q) => q.tipo === 'github').map((q) => q.id));
  return tarefas.filter((t) => !t.colunas.some((c) => doGithub.has(c.quadroId)));
}

/** Linha da tarefa no quadro, ou `undefined` se ela ainda não está nele. */
export function linhaNoQuadro(tarefa: Tarefa, quadroId: string): ColunaDaTarefa | undefined {
  return tarefa.colunas.find((c) => c.quadroId === quadroId);
}

/** colunaId → tarefas em ordem de número; sem linha (ou com coluna que não existe mais) → primeira coluna `esperando`. */
export function agruparPorColuna(tarefas: Tarefa[], quadro: QuadroBoard): Record<string, Tarefa[]> {
  const colunas = colunasOrdenadas(quadro);
  const grupos: Record<string, Tarefa[]> = Object.fromEntries(
    colunas.map((c) => [c.id, [] as Tarefa[]]),
  );
  const entrada = (colunas.find((c) => c.papel === 'esperando') ?? colunas[0])?.id;
  for (const t of [...tarefas].sort((a, b) => a.numero - b.numero)) {
    const colunaId = linhaNoQuadro(t, quadro.id)?.colunaId;
    const destino = colunaId && grupos[colunaId] ? colunaId : entrada;
    if (destino) grupos[destino]!.push(t);
  }
  return grupos;
}

/** Atualização otimista: troca só a linha do quadro pedido; devolve a mesma lista se nada mudou. */
export function moverParaColuna(
  tarefas: Tarefa[],
  tarefaId: string,
  quadroId: string,
  colunaId: string,
): Tarefa[] {
  const alvo = tarefas.find((t) => t.id === tarefaId);
  if (!alvo) return tarefas;
  const atual = linhaNoQuadro(alvo, quadroId);
  if (atual?.colunaId === colunaId) return tarefas;
  const nova: ColunaDaTarefa = {
    quadroId,
    colunaId,
    mudadaEm: new Date().toISOString(),
    origem: 'usuario',
    porRepositorio: [],
  };
  const colunas = atual
    ? alvo.colunas.map((c) => (c.quadroId === quadroId ? nova : c))
    : [...alvo.colunas, nova];
  return tarefas.map((t) => (t.id === tarefaId ? { ...t, colunas } : t));
}

/** O estado interno não é do papel da coluna (ex.: movida no board enquanto o agente trabalha). */
export function estadoDiverge(t: Tarefa, coluna: Coluna): boolean {
  return PAPEL_DO_STATUS[t.status] !== coluna.papel;
}

/** "backend: Done · frontend: In progress" quando as issues da tarefa estão em colunas diferentes; senão `null`. */
export function colunasDiferentes(
  linha: ColunaDaTarefa | undefined,
  quadro: Pick<QuadroBoard, 'colunas'>,
): string | null {
  const por = linha?.porRepositorio ?? [];
  if (new Set(por.map((p) => p.colunaId)).size < 2) return null;
  const nome = (id: string) => quadro.colunas.find((c) => c.id === id)?.nome ?? '?';
  return por.map((p) => `${p.repoId}: ${nome(p.colunaId)}`).join(' · ');
}

/**
 * Board do GitHub em que o Bayeux não escreve (sem configurar ou só de leitura): o cartão não se move por aqui
 * (o daemon responde 409). Devolve o aviso de só leitura; `null` quando dá para mover (o local sempre dá).
 */
export function soLeitura(
  quadro: Pick<QuadroBoard, 'tipo' | 'configurado' | 'permissoes'>,
): 'sem-configurar' | string | null {
  if (quadro.tipo !== 'github') return null;
  if (!quadro.configurado) return 'sem-configurar';
  if (quadro.permissoes?.escrever) return null;
  return `Só leitura: ${quadro.permissoes?.falta ?? 'falta a permissão de escrever no board.'} O Bayeux lê o board, mas não move cartões nele.`;
}

/** Quadro aberto ao entrar: o guardado se ainda existe, senão o local (senão o primeiro). */
export function quadroInicial(quadros: QuadroBoard[], guardado: string | null): QuadroBoard | null {
  return (
    quadros.find((q) => q.id === guardado) ??
    quadros.find((q) => q.tipo === 'local') ??
    quadros[0] ??
    null
  );
}

/** Quadro da tarefa no detalhe: o preferido se ela aparece nele, senão o primeiro onde aparece, senão o local. */
export function quadroDaTarefa(
  tarefa: Tarefa,
  quadros: QuadroBoard[],
  preferido: string | null,
): QuadroBoard | null {
  const ordenados = [...quadros].sort((a, b) => a.ordem - b.ordem);
  const onde = ordenados.filter((q) => tarefasDoQuadro([tarefa], q, quadros).length > 0);
  return onde.find((q) => q.id === preferido) ?? onde[0] ?? quadroInicial(quadros, null);
}

/** Chave do quadro escolhido por projeto no `localStorage`. */
export const chaveQuadro = (projetoId: string) => `bayeux:quadro:${projetoId}`;

export function lerQuadroGuardado(projetoId: string): string | null {
  try {
    return window.localStorage.getItem(chaveQuadro(projetoId));
  } catch {
    return null;
  }
}

export function guardarQuadro(projetoId: string, quadroId: string): void {
  try {
    window.localStorage.setItem(chaveQuadro(projetoId), quadroId);
  } catch {
    // Sem armazenamento: só não lembra.
  }
}

/** Insere ou substitui a tarefa vinda do daemon (eventos ou resposta). */
export function juntarTarefa(tarefas: Tarefa[], tarefa: Tarefa): Tarefa[] {
  return tarefas.some((t) => t.id === tarefa.id)
    ? tarefas.map((t) => (t.id === tarefa.id ? tarefa : t))
    : [...tarefas, tarefa];
}

/**
 * O que falta enviar ao GitHub: `enviar` (tarefa sem issue, com board no projeto), `concluir` (um envio que parou no
 * meio: issue sem item no Project ou tarefa ainda sem coluna num board) ou `null`. Issue importada sem board (sem id do
 * GitHub e sem quadro) não conta: o envio não a concluiria.
 */
export function envioPendente(
  tarefa: Tarefa,
  quadros: Pick<QuadroBoard, 'id' | 'tipo'>[],
): 'enviar' | 'concluir' | null {
  const boards = new Set(quadros.filter((q) => q.tipo === 'github').map((q) => q.id));
  if (boards.size === 0) return null;
  if (tarefa.issues.length === 0) return 'enviar';
  // Importada sem board (sem id do nó e sem quadro): o envio não consegue pô-la no Project; ligar o board resolve.
  const concluiveis = tarefa.issues.filter((i) => i.issueId || i.quadroId);
  if (concluiveis.length === 0) return null;
  const semItem = concluiveis.some((i) => !i.itemId);
  const semColuna = !tarefa.colunas.some((c) => boards.has(c.quadroId));
  return semItem || semColuna ? 'concluir' : null;
}
