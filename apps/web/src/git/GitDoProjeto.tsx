'use client';

import type { ConfigGitProjetoPatch, GitDoProjeto as EstadoGitProjeto, StatusNaIssue } from '@bayeux/core';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Segmentado } from '@/componentes/ui/segmentado';
import { useApp } from '@/estado/AppContexto';

/** Projeto → Git: branch e worktree por tarefa e como o status volta para a issue de origem. */
export function GitDoProjeto({ projetoId }: { projetoId: string }) {
  const { cliente } = useApp();
  const [git, setGit] = useState<EstadoGitProjeto | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    cliente
      ?.gitDoProjeto(projetoId)
      .then(setGit)
      .catch((e: unknown) => setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível ler o git do projeto.'));
  }, [cliente, projetoId]);

  if (!git) return erro ? <Aviso>{erro}</Aviso> : null;

  const mudar = (mudanca: ConfigGitProjetoPatch) => {
    setErro(null);
    cliente
      ?.configurarGitProjeto(projetoId, mudanca)
      .then(setGit)
      .catch((e: unknown) => setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível salvar.'));
  };

  return (
    <section className="flex flex-col gap-2" aria-label="Git e GitHub">
      <h2 className="text-[13px] font-medium text-texto">Git e GitHub</h2>
      {!git.git ? (
        <p className="text-[13px] text-texto-2">A pasta não é um repositório git: as tarefas trabalham direto nela, sem branch nem PR.</p>
      ) : (
        <>
          <p className="text-[13px] text-texto-2">
            {git.repo ? `GitHub: ${git.repo}` : git.remoto ? `Remoto: ${git.remoto} (não é do GitHub: sem PR)` : 'Sem remoto origin: sem push nem PR.'}
            {git.branchPadrao ? ` · base ${git.branchPadrao}` : ''}
          </p>
          <label className="flex items-start gap-2 text-[13px] text-texto">
            <input type="checkbox" className="mt-0.5 accent-primaria" checked={git.usarWorktree} onChange={(e) => mudar({ usarWorktree: e.target.checked })} />
            <span>
              Branch e worktree por tarefa
              <span className="block text-[12px] text-texto-2">
                Cada tarefa trabalha na própria branch, numa cópia fora da pasta do projeto. Ao aprovar a entrega, o Bayeux faz o commit, o push e abre o PR.
                Vale para as tarefas que ainda não começaram.
              </span>
            </span>
          </label>
          {git.repo && (
            <div className="flex items-center justify-between gap-4">
              <span className="text-[13px] text-texto">Status nas issues importadas</span>
              <Segmentado<StatusNaIssue>
                rotulo="Status nas issues importadas"
                valor={git.statusNaIssue}
                aoMudar={(statusNaIssue) => mudar({ statusNaIssue })}
                opcoes={[
                  { valor: 'label', rotulo: 'Label bayeux:*' },
                  { valor: 'comentario', rotulo: 'Comentário' },
                  { valor: 'nenhum', rotulo: 'Nada' },
                ]}
              />
            </div>
          )}
        </>
      )}
      {erro && <Aviso>{erro}</Aviso>}
    </section>
  );
}
