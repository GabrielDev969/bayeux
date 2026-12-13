'use client';

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { Columns2, Ellipsis, Focus, Pin, PinOff, X } from 'lucide-react';
import { ContextMenu, DropdownMenu } from 'radix-ui';
import type { ReactNode } from 'react';
import { PontoStatus } from '@/componentes/PontoStatus';
import { Dica } from '@/componentes/ui/dica';
import { useApp } from '@/estado/AppContexto';
import { colunasDeConversa, MAX_COLUNAS, type Aba } from '@/estado/abas';
import { cn, ehMac } from '@/lib/utils';

const ESTILO_MENU =
  'z-50 min-w-52 rounded-lg border border-borda bg-superficie p-1 text-[13px] text-texto shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0';
const ESTILO_ITEM = 'flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-superficie-2';

/** Ações da aba, no menu do botão "…" e no clique com o botão direito. */
function itensDaAba(aba: Aba, Item: typeof DropdownMenu.Item | typeof ContextMenu.Item, despachar: ReturnType<typeof useApp>['despacharAbas'], dividida: boolean, podeDividir: boolean, indice: number, total: number): ReactNode {
  return (
    <>
      <Item className={ESTILO_ITEM} onSelect={() => despachar({ tipo: 'fixar', id: aba.id, fixada: !aba.fixada })}>
        {aba.fixada ? <PinOff size={14} strokeWidth={1.5} /> : <Pin size={14} strokeWidth={1.5} />}
        {aba.fixada ? 'Desafixar' : 'Fixar'}
      </Item>
      <Item
        className={ESTILO_ITEM}
        disabled={!dividida && !podeDividir}
        onSelect={() => despachar(dividida ? { tipo: 'desdividir', id: aba.id } : { tipo: 'dividir', id: aba.id })}
      >
        <Columns2 size={14} strokeWidth={1.5} />
        {dividida ? 'Tirar da divisão' : 'Abrir ao lado'}
      </Item>
      <Item className={ESTILO_ITEM} disabled={indice === 0} onSelect={() => despachar({ tipo: 'mover', id: aba.id, para: indice - 1 })}>
        Mover para a esquerda
      </Item>
      <Item className={ESTILO_ITEM} disabled={indice === total - 1} onSelect={() => despachar({ tipo: 'mover', id: aba.id, para: indice + 1 })}>
        Mover para a direita
      </Item>
      <Item className={ESTILO_ITEM} onSelect={() => despachar({ tipo: 'fechar', id: aba.id })}>
        Fechar
      </Item>
      <Item className={ESTILO_ITEM} disabled={total < 2} onSelect={() => despachar({ tipo: 'fecharOutras', id: aba.id })}>
        Fechar as outras
      </Item>
    </>
  );
}

function ItemAba({ aba, indice, total, vertical }: { aba: Aba; indice: number; total: number; vertical: boolean }) {
  const { abas, despacharAbas } = useApp();
  const ativa = aba.id === abas.ativa;
  const colunas = colunasDeConversa(abas);
  const dividida = !ativa && colunas.includes(aba.id);
  const podeDividir = !ativa && abas.ativa !== null && colunas.length < MAX_COLUNAS;
  const arrastar = useDraggable({ id: aba.id });
  const soltar = useDroppable({ id: aba.id });
  const compacta = aba.fixada && !vertical;
  const codigo = aba.titulo.split(' · ')[0] ?? aba.titulo;

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          ref={(no) => {
            arrastar.setNodeRef(no);
            soltar.setNodeRef(no);
          }}
          {...arrastar.attributes}
          {...arrastar.listeners}
          role="tab"
          aria-selected={ativa}
          aria-label={`${aba.titulo}${aba.fixada ? ' (fixada)' : ''}${dividida ? ' (ao lado)' : ''}`}
          tabIndex={0}
          style={{ transform: CSS.Translate.toString(arrastar.transform) }}
          onClick={(e) => {
            // Cliques nos menus da aba (num portal) também sobem até aqui pelo React: só valem os de dentro da aba.
            if (e.currentTarget.contains(e.target as Node)) despacharAbas({ tipo: 'ativar', id: aba.id });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') despacharAbas({ tipo: 'ativar', id: aba.id });
          }}
          onAuxClick={(e) => {
            if (e.button === 1 && !aba.fixada) despacharAbas({ tipo: 'fechar', id: aba.id });
          }}
          className={cn(
            'group relative flex h-8 shrink-0 cursor-default items-center gap-2 rounded-md text-[13px] select-none transicao transition-colors',
            compacta ? 'px-2' : 'pr-1 pl-3',
            vertical ? 'w-full' : compacta ? '' : 'max-w-56 min-w-28',
            ativa
              ? 'bg-superficie font-medium text-texto shadow-[0_0_0_1px_var(--borda)]'
              : dividida
                ? 'bg-superficie/70 text-texto shadow-[0_0_0_1px_var(--borda)]'
                : 'text-texto-2 hover:bg-superficie/60 hover:text-texto',
            soltar.isOver && !arrastar.isDragging && 'ring-2 ring-primaria/60',
            arrastar.isDragging && 'z-10 opacity-80',
          )}
        >
          {aba.fixada && <Pin size={12} strokeWidth={1.5} className="shrink-0 text-texto-2" aria-hidden="true" />}
          {aba.status && <PontoStatus status={aba.status} />}
          <span className="flex-1 truncate">{compacta ? codigo : aba.titulo}</span>
          {dividida && !compacta && <Columns2 size={12} strokeWidth={1.5} className="shrink-0 text-texto-2" aria-hidden="true" />}
          {!compacta && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  aria-label={`Ações de ${aba.titulo}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  className={cn(
                    'rounded p-0.5 text-texto-2 hover:bg-superficie-2 hover:text-texto data-[state=open]:opacity-100',
                    ativa ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
                  )}
                >
                  <Ellipsis size={14} strokeWidth={1.5} />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content sideOffset={4} align="start" className={ESTILO_MENU}>
                  {itensDaAba(aba, DropdownMenu.Item, despacharAbas, dividida, podeDividir, indice, total)}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          )}
          {!aba.fixada && (
            <button
              type="button"
              aria-label={`Fechar ${aba.titulo}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                despacharAbas({ tipo: 'fechar', id: aba.id });
              }}
              className={cn(
                'rounded p-0.5 text-texto-2 hover:bg-superficie-2 hover:text-texto',
                ativa ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
              )}
            >
              <X size={14} strokeWidth={1.5} />
            </button>
          )}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={ESTILO_MENU}>{itensDaAba(aba, ContextMenu.Item, despacharAbas, dividida, podeDividir, indice, total)}</ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

/**
 * Abas dos agentes, no topo (como no Chrome) ou na vertical, conforme as configurações. Arrastar
 * reordena; o menu da aba fixa, abre ao lado (conversas lado a lado) e fecha as outras.
 */
export function Abas({ vertical }: { vertical: boolean }) {
  const { abas, despacharAbas } = useApp();
  const sensores = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const atalhoFoco = ehMac() ? '⌘⇧F' : 'Ctrl+Shift+F';

  function aoSoltar({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const para = abas.abas.findIndex((a) => a.id === over.id);
    if (para >= 0) despacharAbas({ tipo: 'mover', id: String(active.id), para });
  }

  return (
    <div
      className={cn(
        'flex shrink-0 gap-1 bg-superficie-2 p-1.5',
        vertical ? 'w-52 flex-col border-r border-borda' : 'items-center border-b border-borda',
      )}
    >
      <DndContext sensors={sensores} onDragEnd={aoSoltar}>
        <div
          role="tablist"
          aria-label="Agentes"
          aria-orientation={vertical ? 'vertical' : 'horizontal'}
          className={cn('flex min-w-0 flex-1 gap-1', vertical ? 'flex-col overflow-y-auto' : 'items-center overflow-x-auto')}
        >
          {abas.abas.map((aba, i) => (
            <ItemAba key={aba.id} aba={aba} indice={i} total={abas.abas.length} vertical={vertical} />
          ))}
        </div>
      </DndContext>
      <Dica texto={`${abas.foco ? 'Sair do modo foco' : 'Modo foco: só as conversas'} (${atalhoFoco})`}>
        <button
          type="button"
          aria-pressed={!!abas.foco}
          aria-label={abas.foco ? 'Sair do modo foco' : 'Modo foco'}
          onClick={() => despacharAbas({ tipo: 'foco' })}
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-lg text-texto-2 hover:bg-superficie hover:text-texto',
            abas.foco && 'bg-azul-claro text-item-ativo-texto',
          )}
        >
          <Focus size={16} strokeWidth={1.5} />
        </button>
      </Dica>
    </div>
  );
}
