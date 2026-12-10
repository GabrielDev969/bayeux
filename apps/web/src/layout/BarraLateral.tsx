'use client';

import { FolderClosed, FolderOpen, LayoutGrid, Settings } from 'lucide-react';
import type { ReactNode } from 'react';
import { Botao } from '@/componentes/ui/botao';
import { Dica } from '@/componentes/ui/dica';
import { useApp } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';
import { useAcoesProjeto } from './useAcoesProjeto';

const MAX_RECENTES = 8;
const icone = { size: 16, strokeWidth: 1.5 };

function Item({
  rotulo,
  icone: Icone,
  ativo,
  recolhida,
  onClick,
}: {
  rotulo: string;
  icone: ReactNode;
  ativo: boolean;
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
      {!recolhida && <h2 className="px-2.5 pt-3 pb-1 text-[11px] font-medium tracking-wide text-texto-2 uppercase">{titulo}</h2>}
      {children}
    </div>
  );
}

/** Barra lateral recolhível: navegação, recentes e rodapé. */
export function BarraLateral({ recolhida, aoCriarProjeto }: { recolhida: boolean; aoCriarProjeto: () => void }) {
  const { projetos, abas, abrirDestino } = useApp();
  const { abrirPasta, abrirProjeto } = useAcoesProjeto();
  const recentes = projetos.slice(0, MAX_RECENTES);

  return (
    <aside
      aria-label="Barra lateral"
      data-recolhida={recolhida}
      className={cn(
        'flex shrink-0 flex-col overflow-hidden border-r border-borda bg-superficie-2 px-2 py-2 transicao transition-[width]',
        recolhida ? 'w-12' : 'w-60',
      )}
    >
      <Secao titulo="Navegação" recolhida={recolhida}>
        <Item
          rotulo="Projetos"
          icone={<LayoutGrid {...icone} />}
          ativo={abas.ativa === 'projetos'}
          recolhida={recolhida}
          onClick={() => abrirDestino({ tipo: 'projetos' }, 'Projetos')}
        />
      </Secao>

      {!recolhida && (
        <Secao titulo="Recentes" recolhida={recolhida}>
          {recentes.length === 0 ? (
            <div className="flex flex-col gap-2 px-2.5 py-1 text-[13px] text-texto-2">
              <p>Nenhum projeto aberto ainda.</p>
              <div className="flex gap-1.5">
                <Botao tamanho="pequeno" onClick={() => void abrirPasta()}>
                  <FolderOpen strokeWidth={1.5} /> Abrir
                </Botao>
                <Botao tamanho="pequeno" variante="fantasma" onClick={aoCriarProjeto}>
                  Criar
                </Botao>
              </div>
            </div>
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
