import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const variantes = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transicao transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variante: {
        primaria: 'bg-primaria text-texto-primaria hover:opacity-90',
        secundaria: 'border border-borda bg-superficie text-texto hover:bg-superficie-2',
        fantasma: 'text-texto-2 hover:bg-superficie-2 hover:text-texto',
        perigo: 'border border-borda bg-superficie text-status-falhou hover:bg-superficie-2',
      },
      tamanho: {
        normal: 'h-9 px-3.5 text-sm',
        pequeno: 'h-8 px-2.5 text-[13px]',
        icone: 'size-8',
      },
    },
    defaultVariants: { variante: 'secundaria', tamanho: 'normal' },
  },
);

export interface PropsBotao extends ComponentProps<'button'>, VariantProps<typeof variantes> {
  comoFilho?: boolean;
}

export function Botao({ className, variante, tamanho, comoFilho, type = 'button', ...props }: PropsBotao) {
  const Componente = comoFilho ? Slot.Root : 'button';
  return <Componente type={type} className={cn(variantes({ variante, tamanho }), className)} {...props} />;
}
