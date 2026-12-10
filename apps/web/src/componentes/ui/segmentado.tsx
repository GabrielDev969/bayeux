'use client';

import { ToggleGroup } from 'radix-ui';
import { cn } from '@/lib/utils';

interface Opcao<T extends string> {
  valor: T;
  rotulo: string;
}

/** Escolha única entre poucas opções (tema, posição das abas). */
export function Segmentado<T extends string>({
  valor,
  opcoes,
  aoMudar,
  rotulo,
}: {
  valor: T;
  opcoes: Opcao<T>[];
  aoMudar: (valor: T) => void;
  rotulo: string;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      value={valor}
      aria-label={rotulo}
      onValueChange={(v) => v && aoMudar(v as T)}
      className="inline-flex rounded-lg border border-borda bg-superficie-2 p-0.5"
    >
      {opcoes.map((o) => (
        <ToggleGroup.Item
          key={o.valor}
          value={o.valor}
          className={cn(
            'h-7 rounded-md px-3 text-[13px] text-texto-2 transicao transition-colors hover:text-texto',
            'data-[state=on]:bg-superficie data-[state=on]:text-texto data-[state=on]:shadow-[0_0_0_1px_var(--borda)]',
          )}
        >
          {o.rotulo}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
