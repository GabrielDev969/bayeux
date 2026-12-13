'use client';

import { MessageSquare, X } from 'lucide-react';
import { PainelChat } from '@/chat/PainelChat';
import { useApp } from '@/estado/AppContexto';

/** Tarefa cuja conversa o painel mostra: a da aba de agente ativa ou a da página de tarefa aberta. */
function useTarefaDoPainel(): { projetoId: string; tarefaId: string } | null {
  const { abas, navegacao } = useApp();
  const aba = abas.abas.find((a) => a.id === abas.ativa);
  if (aba) return { projetoId: aba.destino.projetoId, tarefaId: aba.destino.tarefaId };
  if (navegacao.pagina.tipo === 'tarefa' && navegacao.projetoId) return { projetoId: navegacao.projetoId, tarefaId: navegacao.pagina.tarefaId };
  return null;
}

/** Painel da direita: o chat do agente da tarefa em foco. */
export function PainelDireito({ aoFechar }: { aoFechar: () => void }) {
  const alvo = useTarefaDoPainel();
  return (
    <aside aria-label="Painel do agente" className="flex w-[22rem] shrink-0 flex-col border-l border-borda bg-superficie-2">
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-borda px-3">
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
      {alvo ? (
        <PainelChat key={alvo.tarefaId} projetoId={alvo.projetoId} tarefaId={alvo.tarefaId} />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <MessageSquare size={18} strokeWidth={1.5} className="text-texto-2" />
          <p className="max-w-60 text-[13px] text-texto-2">Abra uma tarefa e escolha “Iniciar com agente”. A conversa com o agente aparece aqui.</p>
        </div>
      )}
    </aside>
  );
}
