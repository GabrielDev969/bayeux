'use client';

import { useCallback } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { obterPonte } from '@/api/ponte';
import { useApp } from '@/estado/AppContexto';

/** Ações de projeto compartilhadas pela barra de atalhos, barra lateral e tela de projetos. */
export function useAcoesProjeto() {
  const { cliente, abrirDestino, mostrarAviso } = useApp();

  const abrirProjeto = useCallback(
    (id: string, nome: string) => abrirDestino({ tipo: 'projeto', projetoId: id }, nome),
    [abrirDestino],
  );

  const abrirPasta = useCallback(async () => {
    const ponte = obterPonte();
    if (!ponte || !cliente) return;
    const pasta = await ponte.escolherPasta('Abrir pasta de projeto');
    if (!pasta) return;
    try {
      const { projeto } = await cliente.abrirProjeto(pasta);
      mostrarAviso(null);
      abrirProjeto(projeto.id, projeto.nome);
    } catch (e) {
      mostrarAviso(e instanceof ErroDaemon ? e.message : 'Não foi possível abrir a pasta.');
    }
  }, [cliente, abrirProjeto, mostrarAviso]);

  return { abrirPasta, abrirProjeto };
}
