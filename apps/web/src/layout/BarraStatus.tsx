'use client';

import { Bot, PanelRight } from 'lucide-react';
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

/** Agentes trabalhando e esperando resposta; clicar abre o primeiro que espera (ou o primeiro ativo). */
function Agentes() {
  const { sessoesVisiveis: sessoes, abrirAgente } = useApp();
  const ativos = sessoes.filter((s) => s.sessao.estado === 'rodando' || s.sessao.estado === 'aguardando');
  const aguardando = sessoes.filter((s) => s.perguntasPendentes > 0);
  if (ativos.length === 0 && aguardando.length === 0) return null;
  const alvo = aguardando[0] ?? ativos[0]!;
  const abrir = () => void abrirAgente({ projetoId: alvo.sessao.projetoId, tarefaId: alvo.sessao.tarefaId }, alvo).catch(() => undefined);
  return (
    <button type="button" onClick={abrir} title={`Abrir ${alvo.codigo}`} className="flex items-center gap-1.5 rounded px-1 hover:bg-superficie hover:text-texto">
      <Bot size={13} strokeWidth={1.5} />
      <span>
        {ativos.length} {ativos.length === 1 ? 'agente ativo' : 'agentes ativos'}
      </span>
      {aguardando.length > 0 && (
        <span className="flex items-center gap-1 text-texto">
          · <span className="size-2 rounded-full bg-status-aguardando" aria-hidden="true" />
          {aguardando.length} aguardando você
        </span>
      )}
    </button>
  );
}

export function BarraStatus({ painelAberto, aoAlternarPainel }: { painelAberto: boolean; aoAlternarPainel: () => void }) {
  const { statusDaemon, versaoDaemon, erroDaemon } = useApp();
  return (
    <footer className="flex h-7 shrink-0 items-center justify-between border-t border-borda bg-superficie-2 px-3 text-xs text-texto-2">
      <div className="flex items-center gap-2" role="status" aria-live="polite" title={erroDaemon ?? undefined}>
        <span className={cn('size-2 rounded-full', COR[statusDaemon])} aria-hidden="true" />
        <span>{TEXTO[statusDaemon]}</span>
        {versaoDaemon && <span>· v{versaoDaemon}</span>}
      </div>
      <div className="flex items-center gap-3">
        <Agentes />
        <button
          type="button"
          aria-label={painelAberto ? 'Fechar painel do agente' : 'Abrir painel do agente'}
          aria-pressed={painelAberto}
          onClick={aoAlternarPainel}
          className="rounded p-0.5 hover:bg-superficie hover:text-texto"
        >
          <PanelRight size={14} strokeWidth={1.5} />
        </button>
      </div>
    </footer>
  );
}
