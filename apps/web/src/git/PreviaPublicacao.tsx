'use client';

import type { GitDoProjeto, PreviaPublicacao as Previa } from '@bayeux/core';
import {
  ChevronDown,
  ChevronRight,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Info,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import Markdown from 'react-markdown';
import { useApp } from '@/estado/AppContexto';

/** Markdown do PR, sem links nem imagens que carreguem (o texto veio dos entregáveis do agente). */
export function MarkdownDoPr({ texto }: { texto: string }) {
  return (
    <div className="nota-markdown max-h-80 overflow-auto rounded-md border border-borda bg-fundo p-2 text-[12px] break-words text-texto">
      <Markdown
        urlTransform={() => ''}
        components={{
          a: ({ children }) => <span className="underline">{children}</span>,
          img: ({ alt }) => <span className="text-texto-2">[imagem{alt ? `: ${alt}` : ''}]</span>,
        }}
      >
        {texto}
      </Markdown>
    </div>
  );
}

/** Prévia lida do daemon; refaz quando `chave` muda (uma entrega nova). */
export function usePreviaPublicacao(
  projetoId: string,
  tarefaId: string,
  ligado: boolean,
  chave?: string,
): Previa | null {
  const { cliente } = useApp();
  const [previa, setPrevia] = useState<Previa | null>(null);
  useEffect(() => {
    if (!cliente || !ligado) return;
    let vivo = true;
    cliente
      .previaPublicacao(projetoId, tarefaId)
      .then((p) => vivo && setPrevia(p))
      .catch(() => vivo && setPrevia(null));
    return () => {
      vivo = false;
    };
  }, [cliente, projetoId, tarefaId, ligado, chave]);
  return previa;
}

/**
 * "Ao aprovar": o commit, a branch e o PR que a aprovação vai criar, com o corpo do PR em markdown.
 * Sem worktree num projeto git, explica por que aprovar não abre PR.
 */
export function AoAprovar({
  projetoId,
  tarefaId,
  comWorktree,
  chave,
}: {
  projetoId: string;
  tarefaId: string;
  comWorktree: boolean;
  chave?: string;
}) {
  const { cliente } = useApp();
  const previa = usePreviaPublicacao(projetoId, tarefaId, comWorktree, chave);
  const [projeto, setProjeto] = useState<GitDoProjeto | null>(null);
  const [aberto, setAberto] = useState(false);

  useEffect(() => {
    if (!cliente || comWorktree) return;
    let vivo = true;
    cliente
      .gitDoProjeto(projetoId)
      .then((g) => vivo && setProjeto(g))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [cliente, projetoId, comWorktree]);

  if (!comWorktree) {
    if (!projeto?.git) return null;
    return (
      <p
        className="flex items-start gap-1.5 rounded-md border border-borda bg-superficie p-2 text-[12px] text-texto-2"
        data-testid="sem-worktree"
      >
        <Info size={14} strokeWidth={1.5} className="mt-px shrink-0" />
        <span>
          Esta tarefa trabalha direto na pasta do projeto, sem branch própria: a conversa começou
          antes da v0.9
          {projeto.usarWorktree ? '' : ' ou a opção “Branch e worktree por tarefa” está desligada'}.
          Aprovar não faz commit nem abre PR; as mudanças ficam na pasta para você commitar. Para
          ter branch e PR, crie uma tarefa nova.
        </span>
      </p>
    );
  }
  if (!previa) return null;

  return (
    <div className="flex flex-col gap-1.5 text-[12px]" data-testid="previa-publicacao">
      <h4 className="text-[11px] font-medium tracking-wide text-texto-2 uppercase">Ao aprovar</h4>
      <p className="flex min-w-0 items-center gap-1.5 text-texto-2">
        <GitCommitHorizontal size={14} strokeWidth={1.5} className="shrink-0" />
        <span className="shrink-0">Commit</span>
        <code
          className="min-w-0 truncate font-mono text-[11px] text-texto"
          title={previa.tituloCommit}
        >
          {previa.tituloCommit}
        </code>
      </p>
      <p className="flex min-w-0 items-center gap-1.5 text-texto-2">
        <GitBranch size={14} strokeWidth={1.5} className="shrink-0" />
        <span className="shrink-0">Push</span>
        <code className="min-w-0 truncate font-mono text-[11px] text-texto" title={previa.branch}>
          {previa.branch}
        </code>
        <span className="shrink-0">→ {previa.base}</span>
      </p>
      <p className="flex min-w-0 items-center gap-1.5 text-texto-2">
        <GitPullRequest size={14} strokeWidth={1.5} className="shrink-0" />
        {previa.prExistente ? (
          <span className="min-w-0 truncate">
            Novo commit no PR #{previa.prExistente.numero}
            {previa.repo ? ` em ${previa.repo}` : ''}
          </span>
        ) : (
          <span className="min-w-0 truncate" title={previa.tituloPr}>
            PR <span className="text-texto">{previa.tituloPr}</span>
            {previa.repo ? ` em ${previa.repo}` : ''}
          </span>
        )}
      </p>
      {!previa.prExistente && (
        <>
          <button
            type="button"
            onClick={() => setAberto((v) => !v)}
            aria-expanded={aberto}
            className="flex items-center gap-1 self-start text-texto-2 hover:text-texto"
          >
            {aberto ? (
              <ChevronDown size={12} strokeWidth={1.5} />
            ) : (
              <ChevronRight size={12} strokeWidth={1.5} />
            )}
            Ver a descrição do PR
          </button>
          {aberto && <MarkdownDoPr texto={previa.corpoPr} />}
        </>
      )}
      {previa.corpoCommit && (
        <p className="text-[11px] text-texto-2">
          Corpo do commit:{' '}
          <span className="text-texto">
            {previa.corpoCommit.length > 160
              ? `${previa.corpoCommit.slice(0, 159)}…`
              : previa.corpoCommit}
          </span>
        </p>
      )}
    </div>
  );
}
