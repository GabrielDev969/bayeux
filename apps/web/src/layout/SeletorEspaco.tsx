'use client';

import { Check, ChevronsUpDown, Users } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { Dica } from '@/componentes/ui/dica';
import { useApp } from '@/estado/AppContexto';
import { nomeDaConta } from '@/estado/contas';
import { cn } from '@/lib/utils';

/**
 * "Espaços" por conta na barra lateral (ex.: Pessoal, Trabalho): filtra projetos, tarefas e conversas
 * desta janela. Só aparece com mais de uma conta.
 */
export function SeletorEspaco({ recolhida }: { recolhida: boolean }) {
  const { contas, espaco, mudarEspaco } = useApp();
  if (!contas || contas.contas.length < 2) return null;
  const rotulo = espaco ? nomeDaConta(espaco, contas) : 'Todas as contas';
  const gatilho = (
    <DropdownMenu.Trigger asChild>
      <button
        type="button"
        aria-label={`Espaço: ${rotulo}. Trocar espaço`}
        className={cn(
          'flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] text-texto-2 transicao transition-colors hover:bg-superficie hover:text-texto data-[state=open]:bg-superficie',
          recolhida && 'justify-center px-0',
          espaco && 'text-texto',
        )}
      >
        <Users size={16} strokeWidth={1.5} className="shrink-0" />
        {!recolhida && (
          <>
            <span className="flex-1 truncate">{rotulo}</span>
            <ChevronsUpDown size={14} strokeWidth={1.5} className="shrink-0" />
          </>
        )}
      </button>
    </DropdownMenu.Trigger>
  );
  return (
    <DropdownMenu.Root>
      {recolhida ? <Dica texto={`Espaço: ${rotulo}`}>{gatilho}</Dica> : gatilho}
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="right"
          align="end"
          sideOffset={6}
          className="z-50 w-56 rounded-lg border border-borda bg-superficie p-1 text-[13px] text-texto shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0"
        >
          <DropdownMenu.Label className="px-2 py-1 text-[11px] font-medium tracking-wide text-texto-2 uppercase">Espaço</DropdownMenu.Label>
          {[{ id: null as string | null, nome: 'Todas as contas' }, ...contas.contas.map((c) => ({ id: c.id as string | null, nome: c.nome }))].map((o) => (
            <DropdownMenu.Item
              key={o.id ?? 'todas'}
              onSelect={() => mudarEspaco(o.id)}
              className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-superficie-2"
            >
              <span className="flex-1 truncate">{o.nome}</span>
              {espaco === o.id && <Check size={14} strokeWidth={1.5} aria-label="atual" />}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
