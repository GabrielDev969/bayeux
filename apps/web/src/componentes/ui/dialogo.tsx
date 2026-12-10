'use client';

import { X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const Dialogo = Dialog.Root;
export const FecharDialogo = Dialog.Close;

export function ConteudoDialogo({
  titulo,
  descricao,
  children,
  className,
  ...props
}: ComponentProps<typeof Dialog.Content> & { titulo: string; descricao?: ReactNode }) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
      <Dialog.Content
        className={cn(
          'fixed top-1/2 left-1/2 z-50 w-[min(440px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-borda bg-superficie p-5 text-texto data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
          className,
        )}
        {...props}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <Dialog.Title className="text-base font-semibold">{titulo}</Dialog.Title>
            {descricao ? (
              <Dialog.Description className="mt-1 text-[13px] text-texto-2">{descricao}</Dialog.Description>
            ) : (
              <Dialog.Description className="sr-only">{titulo}</Dialog.Description>
            )}
          </div>
          <Dialog.Close className="rounded-md p-1 text-texto-2 hover:bg-superficie-2 hover:text-texto" aria-label="Fechar">
            <X size={16} strokeWidth={1.5} />
          </Dialog.Close>
        </div>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  );
}
