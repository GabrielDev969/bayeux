import type { StatusTarefa } from '@bayeux/core';
import { PontoStatus, ROTULO_STATUS } from '@/componentes/PontoStatus';
import { cn } from '@/lib/utils';

/** Classes do fundo a 15% de cada status (especificação: etiquetas com fundo a 15% de opacidade). */
export const FUNDO_STATUS: Record<StatusTarefa, string> = {
  'na-fila': 'bg-status-na-fila/15',
  estudando: 'bg-status-estudando/15',
  trabalhando: 'bg-status-trabalhando/15',
  revisando: 'bg-status-revisando/15',
  testando: 'bg-status-testando/15',
  'para-revisar': 'bg-status-para-revisar/15',
  pronto: 'bg-status-pronto/15',
  aguardando: 'bg-status-aguardando/15',
  bloqueado: 'bg-status-bloqueado/15',
  falhou: 'bg-status-falhou/15',
};

/** Etiqueta de status: ponto colorido + texto em `--texto` sobre o fundo a 15%. */
export function EtiquetaStatus({ status, className }: { status: StatusTarefa; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[12px] text-texto', FUNDO_STATUS[status], className)}>
      <PontoStatus status={status} />
      {ROTULO_STATUS[status]}
    </span>
  );
}
