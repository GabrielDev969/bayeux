import type { Coluna, PapelColuna, PermissoesBoard, QuadroBoard } from '@bayeux/core';

/** O momento em que o sistema move a tarefa para a coluna escolhida, por papel. */
export const ROTULO_MOMENTO: Record<PapelColuna, string> = {
  esperando: 'Volta para a fila',
  trabalhando: 'Agente começa',
  aguardando: 'Agente pergunta',
  revisao: 'Entregue para revisar',
  pronto: 'Aprovado e PR aberto',
  bloqueado: 'Bloqueado',
  falhou: 'Falhou',
};

export function resumoPermissoes(p: PermissoesBoard): string {
  if (!p.ler) return p.falta ? `Sem acesso: ${p.falta}` : 'Sem acesso';
  if (!p.escrever) return p.falta ? `Só leitura: ${p.falta}` : 'Só leitura';
  return p.falta ? `Lê e escreve: ${p.falta}` : 'Lê e escreve';
}

export function colunasDoPapel(quadro: Pick<QuadroBoard, 'colunas'>, papel: PapelColuna): Coluna[] {
  return quadro.colunas.filter((c) => c.papel === papel).sort((a, b) => a.ordem - b.ordem);
}

export function temBoardLigado(quadros: Pick<QuadroBoard, 'tipo'>[]): boolean {
  return quadros.some((q) => q.tipo === 'github');
}

/** Novas ordens de duas colunas vizinhas ao subir (-1) ou descer (1) uma; `null` na ponta. */
export function trocarOrdem(
  colunas: Coluna[],
  id: string,
  sentido: -1 | 1,
): { id: string; ordem: number }[] | null {
  const l = [...colunas].sort((a, b) => a.ordem - b.ordem);
  const i = l.findIndex((c) => c.id === id);
  const j = i + sentido;
  if (i < 0 || j < 0 || j >= l.length) return null;
  const a = l[i]!;
  const b = l[j]!;
  return [
    { id: a.id, ordem: b.ordem },
    { id: b.id, ordem: a.ordem },
  ];
}
