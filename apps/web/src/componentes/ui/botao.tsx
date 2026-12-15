import { cva, type VariantProps } from 'class-variance-authority';
import { LoaderCircle } from 'lucide-react';
import { Slot } from 'radix-ui';
import { Children, Fragment, isValidElement, type ComponentProps, type ReactNode } from 'react';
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
  /** Ação em andamento: mostra o giro, desativa o botão e avisa leitores de tela (aria-busy). */
  carregando?: boolean;
}

export function Botao({
  className,
  variante,
  tamanho,
  comoFilho,
  carregando = false,
  disabled,
  children,
  type = 'button',
  ...props
}: PropsBotao) {
  if (comoFilho) {
    const Filho = comoFilho ? Slot.Root : 'button';
    return (
      <Filho
        type={type}
        className={cn(variantes({ variante, tamanho }), className)}
        {...props}
        disabled={disabled}
      >
        {children}
      </Filho>
    );
  }
  const giro = (
    <LoaderCircle
      aria-hidden
      data-testid="botao-carregando"
      className="animate-spin motion-reduce:animate-none"
      strokeWidth={1.5}
    />
  );
  return (
    <button
      type={type}
      className={cn(variantes({ variante, tamanho }), className)}
      disabled={disabled || carregando}
      aria-busy={carregando || undefined}
      {...props}
    >
      {carregando ? (
        tamanho === 'icone' ? (
          giro
        ) : (
          <>
            {giro}
            {semIcone(children)}
          </>
        )
      ) : (
        children
      )}
    </button>
  );
}

/** Tira os ícones (svg) do conteúdo enquanto o giro ocupa o lugar deles. */
function semIcone(children: ReactNode): ReactNode {
  return Children.map(children, (c) =>
    isValidElement(c) && typeof c.type !== 'string' && c.type !== Fragment ? null : c,
  );
}
