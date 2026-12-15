'use client';

import { DESCRICAO_MODO, MODOS_PERMISSAO, ROTULO_MODO, type ModoPermissao } from '@bayeux/core';
import { Check, ChevronDown, FilePen, ListChecks, ShieldQuestion, Sparkles } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';

export const ICONE_MODO: Record<ModoPermissao, typeof FilePen> = {
  perguntar: ShieldQuestion,
  'aceitar-edicoes': FilePen,
  plano: ListChecks,
  auto: Sparkles,
};

/** Modo de permissão do agente, como o Shift+Tab do Claude Code. */
export function SeletorModo({
  modo,
  aoEscolher,
  desativado = false,
  avisos = {},
}: {
  modo: ModoPermissao;
  aoEscolher: (modo: ModoPermissao) => void;
  desativado?: boolean;
  /** Observação por modo, mostrada abaixo da descrição (ex.: por que Planejar não serve para equipes que escrevem). */
  avisos?: Partial<Record<ModoPermissao, string>>;
}) {
  const Icone = ICONE_MODO[modo];
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          disabled={desativado}
          aria-label={`Modo: ${ROTULO_MODO[modo]}. Trocar modo`}
          title={DESCRICAO_MODO[modo]}
          className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12px] text-texto-2 hover:bg-superficie-2 hover:text-texto disabled:opacity-50 data-[state=open]:bg-superficie-2"
        >
          <Icone size={14} strokeWidth={1.5} />
          {ROTULO_MODO[modo]}
          <ChevronDown size={12} strokeWidth={1.5} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="start"
          sideOffset={4}
          className="z-50 w-72 rounded-lg border border-borda bg-superficie p-1 text-[13px] text-texto shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0"
        >
          <DropdownMenu.Label className="px-2 py-1 text-[11px] font-medium tracking-wide text-texto-2 uppercase">Modo do agente</DropdownMenu.Label>
          {MODOS_PERMISSAO.map((m) => {
            const I = ICONE_MODO[m];
            return (
              <DropdownMenu.Item
                key={m}
                onSelect={() => aoEscolher(m)}
                className="flex cursor-default items-start gap-2 rounded-md px-2 py-1.5 outline-none data-[highlighted]:bg-superficie-2"
              >
                <I size={14} strokeWidth={1.5} className="mt-0.5 shrink-0 text-texto-2" />
                <span className="flex-1">
                  <span className="block">{ROTULO_MODO[m]}</span>
                  <span className="block text-[12px] text-texto-2">{DESCRICAO_MODO[m]}</span>
                  {avisos[m] && <span className="mt-0.5 block text-[12px] text-texto">Atenção: {avisos[m]}</span>}
                </span>
                {m === modo && <Check size={14} strokeWidth={1.5} className="mt-0.5" aria-label="atual" />}
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
