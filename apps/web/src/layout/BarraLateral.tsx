'use client';

import { BookText, FolderClosed, FolderOpen, FolderPlus, LayoutGrid, Library, ListTodo, PanelLeft, Plus, Settings, Waypoints } from 'lucide-react';
import type { ReactNode } from 'react';
import { Bay } from '@/bay/Bay';
import { Logo } from '@/componentes/Logo';
import { Dica } from '@/componentes/ui/dica';
import { useApp } from '@/estado/AppContexto';
import type { TipoPagina } from '@/estado/navegacao';
import { cn, ehMac } from '@/lib/utils';
import { AneisContas } from './AneisContas';
import { SeletorEspaco } from './SeletorEspaco';
import { SeletorProjeto } from './SeletorProjeto';
import { useAcoesProjeto } from './useAcoesProjeto';

const icone = { size: 16, strokeWidth: 1.5 };

function Item({
  rotulo,
  icone: Icone,
  ativo = false,
  recolhida,
  onClick,
}: {
  rotulo: string;
  icone: ReactNode;
  ativo?: boolean;
  recolhida: boolean;
  onClick: () => void;
}) {
  const botao = (
    <button
      type="button"
      onClick={onClick}
      aria-current={ativo ? 'page' : undefined}
      aria-label={recolhida ? rotulo : undefined}
      className={cn(
        'flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transicao transition-colors',
        recolhida && 'justify-center px-0',
        ativo ? 'bg-azul-claro text-item-ativo' : 'text-texto-2 hover:bg-superficie hover:text-texto',
      )}
    >
      <span className="shrink-0">{Icone}</span>
      {!recolhida && <span className="truncate">{rotulo}</span>}
    </button>
  );
  return recolhida ? <Dica texto={rotulo}>{botao}</Dica> : botao;
}

function Secao({ titulo, recolhida, children }: { titulo: string; recolhida: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      {recolhida ? (
        <div className="mx-2 my-2 border-t border-borda" aria-hidden="true" />
      ) : (
        <h2 className="px-2.5 pt-3 pb-1 text-[11px] font-medium tracking-wide text-texto-2 uppercase">{titulo}</h2>
      )}
      {children}
    </div>
  );
}

/**
 * Botão destacado "Nova tarefa" no topo (especificação, "Barra lateral").
 * Com um projeto em foco, a tarefa é dele; sem foco, o formulário pergunta o projeto.
 */
function BotaoNovaTarefa({ recolhida }: { recolhida: boolean }) {
  const { ir, projetoAtivo } = useApp();
  const rotulo = projetoAtivo ? `Nova tarefa em ${projetoAtivo.nome}` : 'Nova tarefa';
  const botao = (
    <button
      type="button"
      aria-label={rotulo}
      onClick={() => ir({ tipo: 'nova-tarefa' })}
      className={cn(
        'mb-2 flex h-8 w-full items-center gap-2 rounded-lg bg-primaria px-2.5 text-[13px] font-medium text-texto-primaria transicao transition-opacity hover:opacity-90',
        recolhida && 'justify-center px-0',
      )}
    >
      <Plus size={16} strokeWidth={1.75} className="shrink-0" />
      {!recolhida && <span className="truncate">Nova tarefa</span>}
    </button>
  );
  return <Dica texto={rotulo}>{botao}</Dica>;
}

/**
 * Barra lateral recolhível: projeto em foco no topo, as telas dele e os atalhos gerais.
 * Aberta mostra ícone + nome; recolhida vira a barra fina de ícones, com dica ao passar o mouse.
 */
export function BarraLateral({ recolhida, aoCriarProjeto }: { recolhida: boolean; aoCriarProjeto: () => void }) {
  const { projetoAtivo, navegacao, abas, ir, atualizarConfiguracoes } = useApp();
  const { abrirPasta } = useAcoesProjeto();
  // Com uma aba de agente ativa, nenhuma página fica marcada.
  const em = (...tipos: TipoPagina[]) => abas.ativa === null && tipos.includes(navegacao.pagina.tipo);
  const rotuloAlternar = `${recolhida ? 'Expandir' : 'Recolher'} barra lateral (${ehMac() ? '⌘B' : 'Ctrl+B'})`;

  const alternar = (
    <Dica texto={rotuloAlternar}>
      <button
        type="button"
        aria-label={rotuloAlternar}
        onClick={() => atualizarConfiguracoes({ barraLateralRecolhida: !recolhida }).catch(() => undefined)}
        className="flex size-8 shrink-0 items-center justify-center rounded-lg text-texto-2 transicao transition-colors hover:bg-superficie hover:text-texto"
      >
        <PanelLeft size={18} strokeWidth={1.5} />
      </button>
    </Dica>
  );

  return (
    <aside
      aria-label="Barra lateral"
      data-recolhida={recolhida}
      className={cn(
        'flex shrink-0 flex-col overflow-hidden border-r border-borda bg-superficie-2 px-2 py-2 transicao transition-[width]',
        recolhida ? 'w-12' : 'w-60',
      )}
    >
      <div className={cn('mb-1 flex h-8 items-center', recolhida ? 'justify-center' : 'gap-2 pl-1.5')}>
        {!recolhida && (
          <>
            <Logo />
            <span className="flex-1 truncate text-sm font-semibold text-texto">Bayeux</span>
          </>
        )}
        {alternar}
      </div>

      <SeletorProjeto recolhida={recolhida} />
      <BotaoNovaTarefa recolhida={recolhida} />

      {projetoAtivo && (
        <nav aria-label={`Projeto ${projetoAtivo.nome}`}>
          <Secao titulo="Projeto" recolhida={recolhida}>
            <Item rotulo="Visão geral" icone={<FolderClosed {...icone} />} ativo={em('projeto')} recolhida={recolhida} onClick={() => ir({ tipo: 'projeto' })} />
            <Item
              rotulo="Tarefas"
              icone={<ListTodo {...icone} />}
              ativo={em('tarefas', 'tarefa', 'nova-tarefa')}
              recolhida={recolhida}
              onClick={() => ir({ tipo: 'tarefas' })}
            />
            <Item rotulo="Grafo" icone={<Waypoints {...icone} />} ativo={em('grafo')} recolhida={recolhida} onClick={() => ir({ tipo: 'grafo' })} />
            <Item
              rotulo="Instruções para IA"
              icone={<BookText {...icone} />}
              ativo={em('instrucoes', 'importacao')}
              recolhida={recolhida}
              onClick={() => ir({ tipo: 'instrucoes' })}
            />
          </Secao>
        </nav>
      )}

      <Secao titulo="Geral" recolhida={recolhida}>
        <Item rotulo="Todos os projetos" icone={<LayoutGrid {...icone} />} ativo={em('projetos')} recolhida={recolhida} onClick={() => ir({ tipo: 'projetos' })} />
        <Item rotulo="Biblioteca" icone={<Library {...icone} />} ativo={em('biblioteca')} recolhida={recolhida} onClick={() => ir({ tipo: 'biblioteca' })} />
        <Item rotulo="Abrir pasta" icone={<FolderOpen {...icone} />} recolhida={recolhida} onClick={() => void abrirPasta()} />
        <Item rotulo="Criar projeto" icone={<FolderPlus {...icone} />} recolhida={recolhida} onClick={aoCriarProjeto} />
      </Secao>

      <div className="flex-1" />
      {/* Bay (v0.11): o assistente fica à vista, no pé da barra, sem cobrir nada. */}
      <Bay recolhida={recolhida} />
      <AneisContas recolhida={recolhida} ativo={em('limites')} />
      <SeletorEspaco recolhida={recolhida} />
      <Item
        rotulo="Configurações"
        icone={<Settings {...icone} />}
        ativo={em('configuracoes')}
        recolhida={recolhida}
        onClick={() => ir({ tipo: 'configuracoes' })}
      />
    </aside>
  );
}
