'use client';

import { Tooltip } from 'radix-ui';
import type { ReactNode } from 'react';

export const ProvedorDicas = Tooltip.Provider;

/** Dica ao passar o mouse (usada na barra lateral recolhida e nos ícones). */
export function Dica({ texto, lado = 'right', children }: { texto: ReactNode; lado?: 'right' | 'top' | 'bottom'; children: ReactNode }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side={lado}
          sideOffset={6}
          className="z-50 rounded-md border border-borda bg-superficie px-2 py-1 text-xs text-texto data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0"
        >
          {texto}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
