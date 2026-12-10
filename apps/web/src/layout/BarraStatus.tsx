'use client';

import { PanelRight } from 'lucide-react';
import { useApp, type StatusDaemon } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';

const TEXTO: Record<StatusDaemon, string> = {
  'sem-ponte': 'Sem app desktop',
  iniciando: 'Iniciando daemon…',
  conectando: 'Conectando ao daemon…',
  conectado: 'Daemon conectado',
  desconectado: 'Daemon desconectado, tentando de novo…',
  erro: 'Erro no daemon',
};

const COR: Record<StatusDaemon, string> = {
  'sem-ponte': 'bg-texto-2',
  iniciando: 'bg-status-revisando',
  conectando: 'bg-status-revisando',
  conectado: 'bg-status-pronto',
  desconectado: 'bg-status-falhou',
  erro: 'bg-status-falhou',
};

export function BarraStatus({ painelAberto, aoAlternarPainel }: { painelAberto: boolean; aoAlternarPainel: () => void }) {
  const { statusDaemon, versaoDaemon, erroDaemon } = useApp();
  return (
    <footer className="flex h-7 shrink-0 items-center justify-between border-t border-borda bg-superficie-2 px-3 text-xs text-texto-2">
      <div className="flex items-center gap-2" role="status" aria-live="polite" title={erroDaemon ?? undefined}>
        <span className={cn('size-2 rounded-full', COR[statusDaemon])} aria-hidden="true" />
        <span>{TEXTO[statusDaemon]}</span>
        {versaoDaemon && <span>· v{versaoDaemon}</span>}
      </div>
      <button
        type="button"
        aria-label={painelAberto ? 'Fechar painel do agente' : 'Abrir painel do agente'}
        aria-pressed={painelAberto}
        onClick={aoAlternarPainel}
        className="rounded p-0.5 hover:bg-superficie hover:text-texto"
      >
        <PanelRight size={14} strokeWidth={1.5} />
      </button>
    </footer>
  );
}
