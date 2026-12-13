'use client';

import { useCallback } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { obterPonte } from '@/api/ponte';
import { useApp } from '@/estado/AppContexto';

/** Ações de projeto compartilhadas pela barra lateral e pela tela de projetos. */
export function useAcoesProjeto() {
  const { cliente, focarProjeto, mostrarAviso, recarregarProjetos } = useApp();

  /** Põe o projeto em foco nesta janela e mostra a visão geral dele. */
  const abrirProjeto = useCallback((id: string) => focarProjeto(id, { tipo: 'projeto' }), [focarProjeto]);

  const abrirPasta = useCallback(async () => {
    const ponte = obterPonte();
    if (!ponte || !cliente) return;
    const pasta = await ponte.escolherPasta('Abrir pasta de projeto');
    if (!pasta) return;
    try {
      const { projeto } = await cliente.abrirProjeto(pasta);
      mostrarAviso(null);
      await recarregarProjetos();
      abrirProjeto(projeto.id);
    } catch (e) {
      mostrarAviso(e instanceof ErroDaemon ? e.message : 'Não foi possível abrir a pasta.');
    }
  }, [cliente, abrirProjeto, mostrarAviso, recarregarProjetos]);

  return { abrirPasta, abrirProjeto };
}
