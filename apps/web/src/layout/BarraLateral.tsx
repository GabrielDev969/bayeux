'use client';

import { FolderClosed, FolderOpen, FolderPlus, LayoutGrid, ListTodo, PanelLeft, Plus, Settings, Waypoints } from 'lucide-react';
import type { ReactNode } from 'react';
import { Logo } from '@/componentes/Logo';
import { Dica } from '@/componentes/ui/dica';
import { useApp } from '@/estado/AppContexto';
import { projetoDaAba } from '@/estado/abas';
import { cn, ehMac } from '@/lib/utils';
import { useAcoesProjeto } from './useAcoesProjeto';

const MAX_RECENTES = 8;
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

/** Botão destacado "Nova tarefa" no topo (especificação, "Barra lateral"). */
function BotaoNovaTarefa({ recolhida, projeto }: { recolhida: boolean; projeto: { id: string; nome: string } }) {
  const { abrirDestino } = useApp();
  const rotulo = `Nova tarefa em ${projeto.nome}`;
  const botao = (
    <button
      type="button"
      aria-label={rotulo}
      onClick={() => abrirDestino({ tipo: 'nova-tarefa', projetoId: projeto.id }, `Nova tarefa · ${projeto.nome}`)}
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
 * Barra lateral recolhível, com os atalhos principais no topo.
 * Aberta mostra ícone + nome; recolhida vira a barra fina de ícones, com dica ao passar o mouse.
 */
export function BarraLateral({ recolhida, aoCriarProjeto }: { recolhida: boolean; aoCriarProjeto: () => void }) {
  const { projetos, abas, abrirDestino, atualizarConfiguracoes } = useApp();
  const { abrirPasta, abrirProjeto } = useAcoesProjeto();
  const recentes = projetos.slice(0, MAX_RECENTES);
  // Projeto da aba ativa ou, sem ela, o mais recente: alvo de Grafo, Tarefas e Nova tarefa.
  const idAtivo = projetoDaAba(abas.abas.find((a) => a.id === abas.ativa));
  const projetoAtual = projetos.find((p) => p.id === idAtivo) ?? projetos[0];
  const ativaComeca = (prefixo: string) => abas.ativa?.startsWith(prefixo) ?? false;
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

      {projetoAtual && <BotaoNovaTarefa recolhida={recolhida} projeto={projetoAtual} />}

      <div className="flex flex-col gap-0.5">
        <Item rotulo="Abrir pasta" icone={<FolderOpen {...icone} />} recolhida={recolhida} onClick={() => void abrirPasta()} />
        <Item rotulo="Criar projeto" icone={<FolderPlus {...icone} />} recolhida={recolhida} onClick={aoCriarProjeto} />
      </div>

      <Secao titulo="Navegação" recolhida={recolhida}>
        <Item
          rotulo="Projetos"
          icone={<LayoutGrid {...icone} />}
          ativo={abas.ativa === 'projetos'}
          recolhida={recolhida}
          onClick={() => abrirDestino({ tipo: 'projetos' }, 'Projetos')}
        />
        {projetoAtual && (
          <Item
            rotulo="Tarefas"
            icone={<ListTodo {...icone} />}
            ativo={ativaComeca('tarefas:') || ativaComeca('tarefa:')}
            recolhida={recolhida}
            onClick={() => abrirDestino({ tipo: 'tarefas', projetoId: projetoAtual.id }, `Tarefas · ${projetoAtual.nome}`)}
          />
        )}
        {projetoAtual && (
          <Item
            rotulo="Grafo"
            icone={<Waypoints {...icone} />}
            ativo={ativaComeca('grafo:')}
            recolhida={recolhida}
            onClick={() => abrirDestino({ tipo: 'grafo', projetoId: projetoAtual.id }, `Grafo · ${projetoAtual.nome}`)}
          />
        )}
      </Secao>

      {!recolhida && (
        <Secao titulo="Recentes" recolhida={recolhida}>
          {recentes.length === 0 ? (
            <p className="px-2.5 py-1 text-[13px] text-texto-2">Nenhum projeto aberto ainda.</p>
          ) : (
            <ul className="flex flex-col gap-0.5" aria-label="Projetos recentes">
              {recentes.map((p) => (
                <li key={p.id}>
                  <Item
                    rotulo={p.nome}
                    icone={<FolderClosed {...icone} />}
                    ativo={abas.ativa === `projeto:${p.id}`}
                    recolhida={false}
                    onClick={() => abrirProjeto(p.id, p.nome)}
                  />
                </li>
              ))}
            </ul>
          )}
        </Secao>
      )}

      <div className="flex-1" />
      <Item
        rotulo="Configurações"
        icone={<Settings {...icone} />}
        ativo={abas.ativa === 'configuracoes'}
        recolhida={recolhida}
        onClick={() => abrirDestino({ tipo: 'configuracoes' }, 'Configurações')}
      />
    </aside>
  );
}
