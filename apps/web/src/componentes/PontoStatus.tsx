import { ROTULO_STATUS_TAREFA, type StatusTarefa } from '@bayeux/core';
import { cn } from '@/lib/utils';

export const ROTULO_STATUS = ROTULO_STATUS_TAREFA;

/** Classes de fundo de cada status (tokens `--status-*`). */
export const COR_STATUS: Record<StatusTarefa, string> = {
  'na-fila': 'bg-status-na-fila',
  estudando: 'bg-status-estudando',
  trabalhando: 'bg-status-trabalhando',
  revisando: 'bg-status-revisando',
  testando: 'bg-status-testando',
  'para-revisar': 'bg-status-para-revisar',
  pronto: 'bg-status-pronto',
  aguardando: 'bg-status-aguardando',
  bloqueado: 'bg-status-bloqueado',
  falhou: 'bg-status-falhou',
};

export function PontoStatus({ status, className }: { status: StatusTarefa; className?: string }) {
  return (
    <span
      role="img"
      aria-label={ROTULO_STATUS[status]}
      title={ROTULO_STATUS[status]}
      className={cn('inline-block size-2 shrink-0 rounded-full', COR_STATUS[status], className)}
    />
  );
}
