'use client';

import type { GitDoProjeto, StatusNaIssue } from '@bayeux/core';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Segmentado } from '@/componentes/ui/segmentado';
import { useApp } from '@/estado/AppContexto';

/**
 * O que o Bayeux escreve nas issues importadas dos repositórios do workspace. O padrão é "Nada": as issues
 * são do time, e o status do board entra na v0.13.
 */
export function StatusNasIssues({ projetoId }: { projetoId: string }) {
  const { cliente } = useApp();
  const [git, setGit] = useState<GitDoProjeto | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    cliente
      ?.gitDoProjeto(projetoId)
      .then(setGit)
      .catch((e: unknown) => setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível ler a configuração.'));
  }, [cliente, projetoId]);

  if (!git) return erro ? <Aviso>{erro}</Aviso> : null;

  const mudar = (statusNaIssue: StatusNaIssue) => {
    setErro(null);
    cliente
      ?.configurarGitProjeto(projetoId, { statusNaIssue })
      .then(setGit)
      .catch((e: unknown) => setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível salvar.'));
  };

  return (
    <section className="flex flex-col gap-2" aria-label="Issues importadas">
      <h2 className="text-[13px] font-medium text-texto">Issues importadas</h2>
      {erro && <Aviso>{erro}</Aviso>}
      <div className="flex items-center justify-between gap-4">
        <span className="text-[13px] text-texto">
          Status nas issues
          <span className="block text-[12px] text-texto-2">
            O que o Bayeux escreve na issue do GitHub quando a tarefa muda de status. Em “Nada”, a issue fica
            como o time deixou.
          </span>
        </span>
        <Segmentado<StatusNaIssue>
          rotulo="Status nas issues importadas"
          valor={git.statusNaIssue}
          aoMudar={mudar}
          opcoes={[
            { valor: 'nenhum', rotulo: 'Nada' },
            { valor: 'comentario', rotulo: 'Comentário' },
            { valor: 'label', rotulo: 'Label bayeux:*' },
          ]}
        />
      </div>
    </section>
  );
}
