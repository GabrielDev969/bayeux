'use client';

import { Plus, X } from 'lucide-react';
import { PontoStatus } from '@/componentes/PontoStatus';
import { useApp } from '@/estado/AppContexto';
import type { Aba } from '@/estado/abas';
import { cn } from '@/lib/utils';

function ItemAba({ aba, ativa, vertical }: { aba: Aba; ativa: boolean; vertical: boolean }) {
  const { despacharAbas } = useApp();
  return (
    <div
      role="tab"
      aria-selected={ativa}
      tabIndex={0}
      onClick={() => despacharAbas({ tipo: 'ativar', id: aba.id })}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') despacharAbas({ tipo: 'ativar', id: aba.id });
      }}
      onAuxClick={(e) => {
        if (e.button === 1) despacharAbas({ tipo: 'fechar', id: aba.id });
      }}
      className={cn(
        'group relative flex h-8 cursor-default items-center gap-2 rounded-md pr-1 pl-3 text-[13px] select-none transicao transition-colors',
        vertical ? 'w-full' : 'max-w-56 min-w-28',
        ativa ? 'bg-superficie text-texto shadow-[0_0_0_1px_var(--borda)]' : 'text-texto-2 hover:bg-superficie/60 hover:text-texto',
      )}
    >
      {ativa && (
        <span
          aria-hidden="true"
          className={cn('cromado absolute', vertical ? 'top-2 bottom-2 left-1 w-0.5 rounded-full' : 'top-0 right-2 left-2 h-0.5 rounded-full')}
        />
      )}
      {aba.status && <PontoStatus status={aba.status} />}
      <span className="flex-1 truncate">{aba.titulo}</span>
      <button
        type="button"
        aria-label={`Fechar ${aba.titulo}`}
        onClick={(e) => {
          e.stopPropagation();
          despacharAbas({ tipo: 'fechar', id: aba.id });
        }}
        className={cn(
          'rounded p-0.5 text-texto-2 hover:bg-superficie-2 hover:text-texto',
          ativa ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
        )}
      >
        <X size={14} strokeWidth={1.5} />
      </button>
    </div>
  );
}

/** Abas no topo (como no Chrome) ou na vertical, conforme as configurações. */
export function Abas({ vertical }: { vertical: boolean }) {
  const { abas, abrirDestino } = useApp();
  return (
    <div
      role="tablist"
      aria-label="Abas"
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      className={cn(
        'flex shrink-0 gap-1 bg-superficie-2 p-1.5',
        vertical ? 'w-52 flex-col overflow-y-auto border-r border-borda' : 'items-center overflow-x-auto border-b border-borda',
      )}
    >
      {abas.abas.map((aba) => (
        <ItemAba key={aba.id} aba={aba} ativa={aba.id === abas.ativa} vertical={vertical} />
      ))}
      <button
        type="button"
        aria-label="Nova aba"
        title="Nova aba"
        onClick={() => abrirDestino({ tipo: 'projetos' }, 'Projetos')}
        className="flex size-7 shrink-0 items-center justify-center rounded-md text-texto-2 hover:bg-superficie hover:text-texto"
      >
        <Plus size={16} strokeWidth={1.5} />
      </button>
    </div>
  );
}
