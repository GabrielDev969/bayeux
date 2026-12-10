import type { StatusAba } from '@/estado/abas';
import { cn } from '@/lib/utils';

export const ROTULO_STATUS: Record<StatusAba, string> = {
  estudando: 'Estudando',
  trabalhando: 'Trabalhando',
  revisando: 'Revisando',
  testando: 'Testando',
  pronto: 'Pronto',
  aguardando: 'Aguardando você',
  falhou: 'Falhou',
};

const COR: Record<StatusAba, string> = {
  estudando: 'bg-status-estudando',
  trabalhando: 'bg-status-trabalhando',
  revisando: 'bg-status-revisando',
  testando: 'bg-status-testando',
  pronto: 'bg-status-pronto',
  aguardando: 'bg-status-aguardando',
  falhou: 'bg-status-falhou',
};

export function PontoStatus({ status, className }: { status: StatusAba; className?: string }) {
  return (
    <span
      role="img"
      aria-label={ROTULO_STATUS[status]}
      title={ROTULO_STATUS[status]}
      className={cn('inline-block size-2 shrink-0 rounded-full', COR[status], className)}
    />
  );
}
