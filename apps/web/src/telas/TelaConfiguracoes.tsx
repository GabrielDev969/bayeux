'use client';

import type { IconeApp, PosicaoAbas, Tema } from '@bayeux/core';
import type { ReactNode } from 'react';
import { Segmentado } from '@/componentes/ui/segmentado';
import { SecaoBay } from '@/bay/SecaoBay';
import { SecaoContas } from '@/contas/SecaoContas';
import { SecaoGithub } from '@/git/SecaoGithub';
import { SecaoNotificacoes } from '@/git/SecaoNotificacoes';
import { useApp } from '@/estado/AppContexto';
import { ehMac } from '@/lib/utils';

function Linha({
  titulo,
  descricao,
  children,
}: {
  titulo: string;
  descricao?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-6 py-4">
      <div>
        <div className="font-medium text-texto">{titulo}</div>
        {descricao && <div className="mt-0.5 text-[13px] text-texto-2">{descricao}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function TelaConfiguracoes() {
  const { configuracoes, atualizarConfiguracoes, versaoDaemon, mostrarAviso } = useApp();
  const salvar = (patch: Parameters<typeof atualizarConfiguracoes>[0]) =>
    atualizarConfiguracoes(patch).catch((e: unknown) =>
      mostrarAviso(e instanceof Error ? e.message : 'Não foi possível salvar.'),
    );
  const atalho = ehMac() ? '⌘B' : 'Ctrl+B';

  return (
    <div className="mx-auto flex max-w-2xl flex-col px-8 py-10">
      <h1 className="text-xl font-semibold text-texto">Configurações</h1>
      <div className="mt-6 divide-y divide-borda">
        <SecaoContas />
        <SecaoGithub />
        <SecaoNotificacoes />
        <SecaoBay />
        <Linha titulo="Tema" descricao="Sistema segue a aparência do sistema operacional.">
          <Segmentado<Tema>
            rotulo="Tema"
            valor={configuracoes.tema}
            aoMudar={(tema) => void salvar({ tema })}
            opcoes={[
              { valor: 'sistema', rotulo: 'Sistema' },
              { valor: 'claro', rotulo: 'Claro' },
              { valor: 'escuro', rotulo: 'Escuro' },
            ]}
          />
        </Linha>
        <Linha
          titulo="Ícone do app"
          descricao="No Dock, enquanto o app está aberto. No Finder fica sempre o escuro."
        >
          <Segmentado<IconeApp>
            rotulo="Ícone do app"
            valor={configuracoes.iconeApp}
            aoMudar={(iconeApp) => void salvar({ iconeApp })}
            opcoes={[
              { valor: 'escuro', rotulo: 'Escuro' },
              { valor: 'claro', rotulo: 'Claro' },
              { valor: 'tema', rotulo: 'Seguir o tema' },
            ]}
          />
        </Linha>
        <Linha
          titulo="Posição das abas"
          descricao="Na vertical funciona melhor com muitas abas abertas."
        >
          <Segmentado<PosicaoAbas>
            rotulo="Posição das abas"
            valor={configuracoes.posicaoAbas}
            aoMudar={(posicaoAbas) => void salvar({ posicaoAbas })}
            opcoes={[
              { valor: 'topo', rotulo: 'Topo' },
              { valor: 'vertical', rotulo: 'Vertical' },
            ]}
          />
        </Linha>
        <Linha titulo="Barra lateral" descricao={`Também alterna com ${atalho}.`}>
          <Segmentado<'aberta' | 'recolhida'>
            rotulo="Barra lateral"
            valor={configuracoes.barraLateralRecolhida ? 'recolhida' : 'aberta'}
            aoMudar={(v) => void salvar({ barraLateralRecolhida: v === 'recolhida' })}
            opcoes={[
              { valor: 'aberta', rotulo: 'Aberta' },
              { valor: 'recolhida', rotulo: 'Recolhida' },
            ]}
          />
        </Linha>
        <Linha
          titulo="Biblioteca"
          descricao={
            configuracoes.bibliotecaPorConta
              ? 'Cada conta tem a sua biblioteca de padrões, skills, agentes e equipes.'
              : 'Todas as contas usam a mesma biblioteca.'
          }
        >
          <Segmentado<'separada' | 'compartilhada'>
            rotulo="Biblioteca por conta"
            valor={configuracoes.bibliotecaPorConta ? 'separada' : 'compartilhada'}
            aoMudar={(v) => void salvar({ bibliotecaPorConta: v === 'separada' })}
            opcoes={[
              { valor: 'separada', rotulo: 'Separada por conta' },
              { valor: 'compartilhada', rotulo: 'Compartilhada' },
            ]}
          />
        </Linha>
        <Linha
          titulo="Agentes ao mesmo tempo"
          descricao="Máximo de agentes trabalhando juntos na máquina; as outras tarefas esperam na fila do orquestrador."
        >
          <Segmentado<string>
            rotulo="Agentes ao mesmo tempo"
            valor={String(configuracoes.maxAgentesSimultaneos)}
            aoMudar={(v) => void salvar({ maxAgentesSimultaneos: Number(v) })}
            opcoes={['1', '2', '3', '4', '6'].map((n) => ({ valor: n, rotulo: n }))}
          />
        </Linha>
        <Linha titulo="Idioma" descricao="Outros idiomas ficam para depois.">
          <span className="text-texto-2">Português (Brasil)</span>
        </Linha>
        <Linha titulo="Versão">
          <span className="font-mono text-xs text-texto-2">daemon v{versaoDaemon ?? '—'}</span>
        </Linha>
      </div>
    </div>
  );
}
