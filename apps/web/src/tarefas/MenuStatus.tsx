'use client';

import { STATUS_TAREFA, type StatusTarefa } from '@bayeux/core';
import { Check } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import type { ReactNode } from 'react';
import { PontoStatus, ROTULO_STATUS } from '@/componentes/PontoStatus';

export interface AcaoMenu {
  rotulo: string;
  icone: ReactNode;
  aoEscolher: () => void;
}

/** Menu "Mover para…" com os nove status (alternativa ao arrastar, também pelo teclado), e ações antes deles. */
export function MenuStatus({
  atual,
  aoEscolher,
  acoes = [],
  children,
}: {
  atual: StatusTarefa;
  aoEscolher: (status: StatusTarefa) => void;
  acoes?: AcaoMenu[];
  children: ReactNode;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{children}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          className="z-50 min-w-44 rounded-lg border border-borda bg-superficie p-1 text-[13px] text-texto shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0"
        >
          {acoes.map((a) => (
            <DropdownMenu.Item
              key={a.rotulo}
              onSelect={a.aoEscolher}
              className="flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none data-[highlighted]:bg-superficie-2 [&_svg]:size-3.5 [&_svg]:text-texto-2"
            >
              {a.icone}
              <span className="flex-1">{a.rotulo}</span>
            </DropdownMenu.Item>
          ))}
          {acoes.length > 0 && <DropdownMenu.Separator className="my-1 h-px bg-borda" />}
          <DropdownMenu.Label className="px-2 py-1 text-[11px] font-medium tracking-wide text-texto-2 uppercase">Mover para</DropdownMenu.Label>
          {STATUS_TAREFA.map((s) => (
            <DropdownMenu.Item
              key={s}
              onSelect={() => aoEscolher(s)}
              className="flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none data-[highlighted]:bg-superficie-2"
            >
              <PontoStatus status={s} />
              <span className="flex-1">{ROTULO_STATUS[s]}</span>
              {s === atual && <Check size={14} strokeWidth={1.5} aria-label="atual" />}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
