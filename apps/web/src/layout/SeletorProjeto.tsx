'use client';

import { AppWindow, Check, ChevronsUpDown, FolderClosed, LayoutGrid, Layers } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { Dica } from '@/componentes/ui/dica';
import { useApp } from '@/estado/AppContexto';
import { cn, ehMac } from '@/lib/utils';

const MAX_PROJETOS = 12;
const item = 'flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none data-[highlighted]:bg-superficie-2';
const titulo = 'px-2 pt-1.5 pb-1 text-[11px] font-medium tracking-wide text-texto-2 uppercase';

/** Inicial do projeto, mostrada na barra recolhida. */
const inicial = (nome: string) => nome.trim().charAt(0).toUpperCase() || '?';

/**
 * Projeto em foco nesta janela. Tarefas, grafo e instruções mostram só esse projeto;
 * outra janela pode ficar com outro projeto ao mesmo tempo.
 */
export function SeletorProjeto({ recolhida }: { recolhida: boolean }) {
  const { projetosVisiveis: projetos, projetoAtivo, focarProjeto, ir, novaJanela } = useApp();
  const atalhoJanela = ehMac() ? '⇧⌘N' : 'Ctrl+Shift+N';
  const rotulo = projetoAtivo ? `Projeto em foco: ${projetoAtivo.nome}. Trocar projeto` : 'Escolher projeto';

  const gatilho = (
    <DropdownMenu.Trigger asChild>
      <button
        type="button"
        aria-label={rotulo}
        className={cn(
          'mb-2 flex h-9 w-full items-center gap-2 rounded-lg border border-borda bg-superficie px-2 text-left text-[13px] transicao transition-colors hover:bg-fundo',
          recolhida && 'justify-center px-0',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'flex size-5 shrink-0 items-center justify-center rounded text-[11px] font-semibold',
            projetoAtivo ? 'bg-primaria text-texto-primaria' : 'bg-superficie-2 text-texto-2',
          )}
        >
          {projetoAtivo ? inicial(projetoAtivo.nome) : <FolderClosed size={12} strokeWidth={1.5} />}
        </span>
        {!recolhida && (
          <>
            <span className={cn('min-w-0 flex-1 truncate', projetoAtivo ? 'font-medium text-texto' : 'text-texto-2')}>
              {projetoAtivo?.nome ?? 'Escolher projeto'}
            </span>
            <ChevronsUpDown size={14} strokeWidth={1.5} className="shrink-0 text-texto-2" />
          </>
        )}
      </button>
    </DropdownMenu.Trigger>
  );

  return (
    <DropdownMenu.Root>
      {recolhida ? <Dica texto={projetoAtivo?.nome ?? 'Escolher projeto'}>{gatilho}</Dica> : gatilho}
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          side={recolhida ? 'right' : 'bottom'}
          sideOffset={4}
          className="z-50 w-64 rounded-lg border border-borda bg-superficie p-1 text-[13px] text-texto shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0"
        >
          <DropdownMenu.Label className={titulo}>Projetos</DropdownMenu.Label>
          {projetos.length === 0 && <p className="px-2 py-1.5 text-texto-2">Nenhum projeto aberto ainda.</p>}
          {projetos.slice(0, MAX_PROJETOS).map((p) => (
            <DropdownMenu.Item key={p.id} onSelect={() => focarProjeto(p.id, p.tipo === 'workspace' ? { tipo: 'workspace' } : undefined)} className={item}>
              {p.tipo === 'workspace' ? (
                <Layers aria-label="Workspace" size={14} strokeWidth={1.5} className="shrink-0 text-texto-2" />
              ) : (
                <FolderClosed size={14} strokeWidth={1.5} className="shrink-0 text-texto-2" />
              )}
              <span className="min-w-0 flex-1 truncate">{p.nome}</span>
              {p.id === projetoAtivo?.id && <Check size={14} strokeWidth={1.5} aria-label="em foco" />}
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Item onSelect={() => ir({ tipo: 'projetos' })} className={item}>
            <LayoutGrid size={14} strokeWidth={1.5} className="shrink-0 text-texto-2" />
            <span className="flex-1">Todos os projetos</span>
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-borda" />
          <DropdownMenu.Label className={titulo}>Janelas</DropdownMenu.Label>
          {projetos
            .filter((p) => p.id !== projetoAtivo?.id)
            .slice(0, MAX_PROJETOS)
            .map((p) => (
              <DropdownMenu.Item key={p.id} onSelect={() => novaJanela(p.id)} className={item}>
                <AppWindow size={14} strokeWidth={1.5} className="shrink-0 text-texto-2" />
                <span className="min-w-0 flex-1 truncate">Abrir {p.nome} em nova janela</span>
              </DropdownMenu.Item>
            ))}
          <DropdownMenu.Item onSelect={() => novaJanela()} className={item}>
            <AppWindow size={14} strokeWidth={1.5} className="shrink-0 text-texto-2" />
            <span className="flex-1">Nova janela</span>
            <span className="text-[12px] text-texto-2">{atalhoJanela}</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
