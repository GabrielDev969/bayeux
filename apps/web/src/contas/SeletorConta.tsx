'use client';

import { Check, ChevronDown, UserRound } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { useApp } from '@/estado/AppContexto';
import { descreverConta, nomeDaConta } from '@/estado/contas';

/**
 * Escolha da conta (projeto, tarefa ou conversa nova). `null` usa a do nível de cima, que aparece
 * como "herdada" (ex.: "Do projeto: Trabalho").
 */
export function SeletorConta({
  valor,
  herdada,
  aoEscolher,
  desativado = false,
  lado = 'bottom',
  rotulo = 'Conta',
}: {
  valor: string | null;
  /** Conta que vale quando `valor` é `null`, e de onde ela vem. */
  herdada: { contaId: string; origem: string };
  aoEscolher: (contaId: string | null) => void;
  desativado?: boolean;
  lado?: 'top' | 'bottom';
  rotulo?: string;
}) {
  const { contas } = useApp();
  if (!contas) return null;
  const efetiva = valor ?? herdada.contaId;
  const nome = nomeDaConta(efetiva, contas);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          disabled={desativado}
          aria-label={`${rotulo}: ${nome}. Trocar conta`}
          className="flex h-8 max-w-48 items-center gap-1.5 rounded-lg px-2 text-[12px] text-texto-2 hover:bg-superficie-2 hover:text-texto disabled:opacity-50 data-[state=open]:bg-superficie-2"
        >
          <UserRound size={14} strokeWidth={1.5} className="shrink-0" />
          <span className="truncate">{nome}</span>
          <ChevronDown size={12} strokeWidth={1.5} className="shrink-0" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side={lado}
          align="start"
          sideOffset={4}
          className="z-50 w-72 rounded-lg border border-borda bg-superficie p-1 text-[13px] text-texto shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0"
        >
          <DropdownMenu.Label className="px-2 py-1 text-[11px] font-medium tracking-wide text-texto-2 uppercase">{rotulo}</DropdownMenu.Label>
          <DropdownMenu.Item
            onSelect={() => aoEscolher(null)}
            className="flex cursor-default items-start gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-superficie-2"
          >
            <span className="flex-1">
              <span className="block">{herdada.origem}</span>
              <span className="block text-[12px] text-texto-2">{nomeDaConta(herdada.contaId, contas)}</span>
            </span>
            {valor === null && <Check size={14} strokeWidth={1.5} className="mt-0.5" aria-label="atual" />}
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-borda" />
          {contas.contas.map((c) => (
            <DropdownMenu.Item
              key={c.id}
              onSelect={() => aoEscolher(c.id)}
              className="flex cursor-default items-start gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-superficie-2"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate">{c.nome}</span>
                <span className="block truncate text-[12px] text-texto-2">{descreverConta(c)}</span>
              </span>
              {valor === c.id && <Check size={14} strokeWidth={1.5} className="mt-0.5" aria-label="atual" />}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
