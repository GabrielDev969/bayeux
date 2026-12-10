'use client';

import { MessageSquare, X } from 'lucide-react';

/** Painel do chat do agente da aba ativa. Na v0.1 fica reservado; o chat chega numa próxima versão. */
export function PainelDireito({ aoFechar }: { aoFechar: () => void }) {
  return (
    <aside aria-label="Painel do agente" className="flex w-80 shrink-0 flex-col border-l border-borda bg-superficie-2">
      <header className="flex h-11 items-center justify-between border-b border-borda px-3">
        <span className="text-[13px] font-medium">Agente</span>
        <button
          type="button"
          aria-label="Fechar painel"
          onClick={aoFechar}
          className="rounded-md p-1 text-texto-2 hover:bg-superficie hover:text-texto"
        >
          <X size={16} strokeWidth={1.5} />
        </button>
      </header>
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
        <MessageSquare size={18} strokeWidth={1.5} className="text-texto-2" />
        <p className="max-w-56 text-[13px] text-texto-2">
          O chat do agente chega numa próxima versão. Aqui você vai conversar com o agente da aba ativa.
        </p>
      </div>
    </aside>
  );
}
