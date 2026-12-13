import { Label as RadixLabel } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export function Entrada({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        'h-9 w-full rounded-lg border border-borda bg-superficie px-3 text-sm text-texto placeholder:text-texto-2 transicao transition-colors focus-visible:border-primaria',
        className,
      )}
      {...props}
    />
  );
}

export function Rotulo({ className, ...props }: ComponentProps<typeof RadixLabel.Root>) {
  return <RadixLabel.Root className={cn('text-[13px] font-medium text-texto', className)} {...props} />;
}

export function AreaTexto({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      className={cn(
        'w-full resize-y rounded-lg border border-borda bg-superficie px-3 py-2 text-sm text-texto placeholder:text-texto-2 transicao transition-colors focus-visible:border-primaria',
        className,
      )}
      {...props}
    />
  );
}
