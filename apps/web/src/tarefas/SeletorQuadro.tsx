'use client';

import type { QuadroBoard } from '@bayeux/core';
import { KanbanSquare } from 'lucide-react';

/** Troca rápida entre os quadros do projeto: "Só no Bayeux" e um por board ligado (desenho §9). */
export function SeletorQuadro({
  quadros,
  valor,
  aoEscolher,
}: {
  quadros: QuadroBoard[];
  valor: string | null;
  aoEscolher: (quadroId: string) => void;
}) {
  if (quadros.length < 2) return null;
  const ordenados = [...quadros].sort((a, b) => a.ordem - b.ordem);
  return (
    <label className="flex items-center gap-1.5 text-[12px] text-texto-2">
      <KanbanSquare size={14} strokeWidth={1.5} aria-hidden />
      <select
        aria-label="Quadro"
        className="h-7 max-w-48 rounded-md border border-borda bg-superficie px-1.5 text-[12px] text-texto"
        value={valor ?? ''}
        onChange={(e) => aoEscolher(e.target.value)}
      >
        {ordenados.map((q) => (
          <option key={q.id} value={q.id}>
            {q.nome}
          </option>
        ))}
      </select>
    </label>
  );
}
