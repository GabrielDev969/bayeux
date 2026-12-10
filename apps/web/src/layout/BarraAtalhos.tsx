'use client';

import { FolderOpen, FolderPlus, PanelLeft, Settings } from 'lucide-react';
import { Logo } from '@/componentes/Logo';
import { Dica } from '@/componentes/ui/dica';
import { useApp } from '@/estado/AppContexto';
import { ehMac } from '@/lib/utils';
import { useAcoesProjeto } from './useAcoesProjeto';

function BotaoAtalho({ rotulo, onClick, children, ativo }: { rotulo: string; onClick: () => void; children: React.ReactNode; ativo?: boolean }) {
  return (
    <Dica texto={rotulo}>
      <button
        type="button"
        aria-label={rotulo}
        onClick={onClick}
        className={`flex size-8 items-center justify-center rounded-lg transicao transition-colors hover:bg-superficie hover:text-texto ${ativo ? 'text-texto' : 'text-texto-2'}`}
      >
        {children}
      </button>
    </Dica>
  );
}

/** Barra fina à esquerda com os atalhos principais. */
export function BarraAtalhos({ aoCriarProjeto }: { aoCriarProjeto: () => void }) {
  const { configuracoes, atualizarConfiguracoes, abrirDestino, abas } = useApp();
  const { abrirPasta } = useAcoesProjeto();
  const atalho = ehMac() ? '⌘B' : 'Ctrl+B';
  const icone = { size: 18, strokeWidth: 1.5 };

  return (
    <nav aria-label="Atalhos" className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-borda bg-superficie-2 py-2">
      <div className="mb-2 flex size-8 items-center justify-center">
        <Logo />
      </div>
      <BotaoAtalho
        rotulo={`${configuracoes.barraLateralRecolhida ? 'Expandir' : 'Recolher'} barra lateral (${atalho})`}
        onClick={() => atualizarConfiguracoes({ barraLateralRecolhida: !configuracoes.barraLateralRecolhida }).catch(() => undefined)}
      >
        <PanelLeft {...icone} />
      </BotaoAtalho>
      <BotaoAtalho rotulo="Abrir pasta" onClick={() => void abrirPasta()}>
        <FolderOpen {...icone} />
      </BotaoAtalho>
      <BotaoAtalho rotulo="Criar projeto" onClick={aoCriarProjeto}>
        <FolderPlus {...icone} />
      </BotaoAtalho>
      <div className="flex-1" />
      <BotaoAtalho
        rotulo="Configurações"
        ativo={abas.ativa === 'configuracoes'}
        onClick={() => abrirDestino({ tipo: 'configuracoes' }, 'Configurações')}
      >
        <Settings {...icone} />
      </BotaoAtalho>
    </nav>
  );
}
