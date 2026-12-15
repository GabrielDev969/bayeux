'use client';

import type { TipoProjeto } from '@bayeux/core';
import { useCallback } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { obterPonte } from '@/api/ponte';
import { useApp } from '@/estado/AppContexto';

/** Ações de projeto compartilhadas pela barra lateral e pela tela de projetos. */
export function useAcoesProjeto() {
  const { cliente, focarProjeto, mostrarAviso, recarregarProjetos } = useApp();

  /** Põe o projeto em foco nesta janela e mostra a visão geral dele (a tela de repositórios, num workspace). */
  const abrirProjeto = useCallback(
    (id: string, tipo?: TipoProjeto) => focarProjeto(id, { tipo: tipo === 'workspace' ? 'workspace' : 'projeto' }),
    [focarProjeto],
  );

  const abrirPasta = useCallback(async () => {
    const ponte = obterPonte();
    if (!ponte || !cliente) return;
    const pasta = await ponte.escolherPasta('Abrir pasta de projeto');
    if (!pasta) return;
    try {
      const { projeto, focoRepo } = await cliente.abrirProjeto(pasta);
      // A pasta é um repositório de um workspace conhecido (v0.12): abre o workspace, sem gravar nada no repositório.
      mostrarAviso(focoRepo ? `Esta pasta é o repositório ${focoRepo} do workspace ${projeto.nome}: o Bayeux abriu o workspace.` : null);
      await recarregarProjetos();
      abrirProjeto(projeto.id, projeto.tipo);
    } catch (e) {
      mostrarAviso(e instanceof ErroDaemon ? e.message : 'Não foi possível abrir a pasta.');
    }
  }, [cliente, abrirProjeto, mostrarAviso, recarregarProjetos]);

  return { abrirPasta, abrirProjeto };
}
