'use client';

import type { QuadroBoard } from '@bayeux/core';
import { Check } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import type { ReactNode } from 'react';
import { COR_STATUS } from '@/componentes/PontoStatus';
import { cn } from '@/lib/utils';
import { colunasOrdenadas } from './quadro';

export interface AcaoMenu {
  rotulo: string;
  icone: ReactNode;
  aoEscolher: () => void;
}

/** Ponto com a cor da coluna (token `status-*`); o nome vem ao lado, então é decorativo. */
export function PontoColuna({
  cor,
  className,
}: {
  cor: keyof typeof COR_STATUS;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn('inline-block size-2 shrink-0 rounded-full', COR_STATUS[cor], className)}
    />
  );
}

/** Menu "Mover para…" com as colunas do quadro (alternativa ao arrastar, também pelo teclado), e ações antes delas. */
export function MenuColuna({
  quadro,
  atual,
  aoEscolher,
  acoes = [],
  children,
}: {
  quadro: QuadroBoard | null;
  /** Coluna atual da tarefa nesse quadro. */
  atual: string | null;
  aoEscolher: (colunaId: string) => void;
  acoes?: AcaoMenu[];
  children: ReactNode;
}) {
  const colunas = quadro ? colunasOrdenadas(quadro) : [];
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{children}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          className="z-50 max-h-[70vh] min-w-44 overflow-y-auto rounded-lg border border-borda bg-superficie p-1 text-[13px] text-texto shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0"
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
          {acoes.length > 0 && colunas.length > 0 && (
            <DropdownMenu.Separator className="my-1 h-px bg-borda" />
          )}
          {colunas.length > 0 && (
            <DropdownMenu.Label className="px-2 py-1 text-[11px] font-medium tracking-wide text-texto-2 uppercase">
              Mover para
            </DropdownMenu.Label>
          )}
          {colunas.map((c) => (
            <DropdownMenu.Item
              key={c.id}
              onSelect={() => aoEscolher(c.id)}
              className="flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none data-[highlighted]:bg-superficie-2"
            >
              <PontoColuna cor={c.cor} />
              <span className="flex-1">{c.nome}</span>
              {c.id === atual && <Check size={14} strokeWidth={1.5} aria-label="atual" />}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
