import { CircleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

export function Aviso({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-borda bg-superficie-2 px-3 py-2 text-[13px] text-texto">
      <CircleAlert size={16} strokeWidth={1.5} className="mt-px shrink-0 text-status-falhou" />
      <div>{children}</div>
    </div>
  );
}
