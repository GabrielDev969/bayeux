'use client';

import type { GitTarefa } from '@bayeux/core';
import { useEffect, useState } from 'react';
import { useApp } from '@/estado/AppContexto';

/**
 * Branch, worktree, PR e CI da tarefa, atualizados pelo evento `tarefa.git`. `null`: a tarefa ainda não tem git.
 * O terceiro item diz se a primeira leitura já voltou (para não mostrar "sem branch" enquanto carrega).
 */
export function useGitDaTarefa(projetoId: string, tarefaId: string): [GitTarefa | null, (g: GitTarefa | null) => void, boolean] {
  const { cliente, ouvirEventos } = useApp();
  const [git, setGit] = useState<GitTarefa | null>(null);
  const [carregado, setCarregado] = useState(false);

  useEffect(() => {
    let vivo = true;
    cliente
      ?.gitDaTarefa(projetoId, tarefaId)
      .then((g) => {
        if (!vivo) return;
        setGit(g);
        setCarregado(true);
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [cliente, projetoId, tarefaId]);

  useEffect(() => ouvirEventos((e) => e.tipo === 'tarefa.git' && e.tarefaId === tarefaId && setGit(e.git)), [ouvirEventos, tarefaId]);

  return [git, setGit, carregado];
}
