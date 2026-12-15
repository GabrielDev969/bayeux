'use client';

import type { QuadroBoard } from '@bayeux/core';
import { useCallback, useEffect, useState } from 'react';
import { useApp } from '@/estado/AppContexto';

const ouvintes = new Set<() => void>();

/** Avisa as telas que mostram os quadros (a seção Board, o Git do projeto, o workspace) que algo mudou. */
export function avisarQuadros(): void {
  for (const o of ouvintes) o();
}

/** Quadros do projeto; recarrega quando uma tela os muda e quando o board do GitHub traz mudança. */
export function useQuadros(projetoId: string): {
  quadros: QuadroBoard[] | null;
  recarregar: () => Promise<void>;
} {
  const { cliente, ouvirEventos } = useApp();
  const [quadros, setQuadros] = useState<QuadroBoard[] | null>(null);

  const recarregar = useCallback(async () => {
    if (!cliente) return;
    try {
      setQuadros((await cliente.quadros(projetoId)).quadros);
    } catch {
      setQuadros((q) => q ?? []);
    }
  }, [cliente, projetoId]);

  useEffect(() => {
    void recarregar();
    const o = () => void recarregar();
    ouvintes.add(o);
    return () => void ouvintes.delete(o);
  }, [recarregar]);

  useEffect(
    () =>
      ouvirEventos((e) => {
        if (e.tipo === 'tarefa.board' && e.projetoId === projetoId) void recarregar();
      }),
    [ouvirEventos, projetoId, recarregar],
  );

  return { quadros, recarregar };
}
