'use client';

import type { GitDaTarefa, GitTarefa } from '@bayeux/core';
import { useCallback, useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { useApp } from '@/estado/AppContexto';
import { aplicarGitDaTarefa } from './estado';

export interface GitDaTarefaVivo {
  /** Git da tarefa de um repositório só; `null` sem git e na tarefa de workspace. */
  git: GitTarefa | null;
  /** Tarefa de workspace (v0.12): um por repositório, na ordem da tarefa. */
  repositorios: GitTarefa[];
  /** A primeira leitura já voltou (para não mostrar "sem branch" enquanto carrega). */
  carregado: boolean;
  /** Por que a leitura falhou (`null` sem erro); `tentarDeNovo` lê de novo. */
  erro: string | null;
  tentarDeNovo: () => void;
  /** Troca o git todo (resposta de uma ação que devolve `GitDaTarefa`). */
  definir: (g: GitDaTarefa) => void;
  /** Lê de novo (depois de publicar ou remover worktrees num workspace: a resposta traz só um repositório). */
  recarregar: () => Promise<void>;
}

/** Branch, worktree, PR e CI da tarefa, atualizados pelo evento `tarefa.git` (com ou sem `repoId`). */
export function useGitDaTarefa(projetoId: string, tarefaId: string): GitDaTarefaVivo {
  const { cliente, ouvirEventos } = useApp();
  const [estado, setEstado] = useState<GitDaTarefa>({ git: null, repositorios: [] });
  const [carregado, setCarregado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);

  const recarregar = useCallback(async () => {
    if (!cliente) return;
    const g = await cliente.gitDaTarefa(projetoId, tarefaId);
    setEstado(g);
    setCarregado(true);
    setErro(null);
  }, [cliente, projetoId, tarefaId]);

  useEffect(() => {
    let vivo = true;
    setErro(null);
    cliente
      ?.gitDaTarefa(projetoId, tarefaId)
      .then((g) => {
        if (!vivo) return;
        setEstado(g);
        setCarregado(true);
      })
      .catch((e: unknown) => vivo && setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível ler o git da tarefa.'));
    return () => {
      vivo = false;
    };
  }, [cliente, projetoId, tarefaId, tentativa]);

  useEffect(
    () => ouvirEventos((e) => e.tipo === 'tarefa.git' && e.tarefaId === tarefaId && setEstado((atual) => aplicarGitDaTarefa(atual, e.git))),
    [ouvirEventos, tarefaId],
  );

  const tentarDeNovo = useCallback(() => setTentativa((t) => t + 1), []);
  return { git: estado.git, repositorios: estado.repositorios, carregado, erro, tentarDeNovo, definir: setEstado, recarregar };
}
