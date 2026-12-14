'use client';

import type { Linguagem } from '@bayeux/core';
import { cn } from '@/lib/utils';
import { ORDEM_LINGUAGENS, ROTULO_LINGUAGEM } from './modelos';

/** Escolha de várias linguagens (nenhuma marcada = qualquer linguagem). */
export function ChipsLinguagem({
  valor,
  aoMudar,
  rotulo,
  desabilitado,
}: {
  valor: readonly Linguagem[];
  aoMudar: (v: Linguagem[]) => void;
  rotulo: string;
  desabilitado?: boolean;
}) {
  return (
    <div role="group" aria-label={rotulo} className="flex flex-wrap gap-1.5">
      {ORDEM_LINGUAGENS.map((l) => {
        const marcado = valor.includes(l);
        return (
          <button
            key={l}
            type="button"
            aria-pressed={marcado}
            disabled={desabilitado}
            onClick={() =>
              aoMudar(
                marcado
                  ? valor.filter((x) => x !== l)
                  : ORDEM_LINGUAGENS.filter((x) => x === l || valor.includes(x)),
              )
            }
            className={cn(
              'h-7 rounded-md border px-2.5 text-[13px] transicao transition-colors disabled:opacity-50',
              marcado
                ? 'border-primaria bg-azul-claro text-item-ativo-texto'
                : 'border-borda bg-superficie text-texto-2 hover:text-texto',
            )}
          >
            {ROTULO_LINGUAGEM[l]}
          </button>
        );
      })}
    </div>
  );
}
