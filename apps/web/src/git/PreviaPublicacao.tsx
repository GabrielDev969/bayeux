'use client';

import type { GitDoProjeto, GitTarefa, PreviaDaTarefa, PreviaPublicacao as Previa } from '@bayeux/core';
import {
  ChevronDown,
  ChevronRight,
  GitBranch,
  GitCommitHorizontal,
  CircleAlert,
  GitPullRequest,
  Info,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import Markdown from 'react-markdown';
import { ErroDaemon } from '@/api/cliente';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { aoAprovarPorRepositorio } from './estado';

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

/** Leitura da prévia de "Ao aprovar", com o erro e "Tentar de novo" (a aprovação espera a prévia carregar). */
export interface LeituraDaPrevia {
  dados: PreviaDaTarefa | null;
  erro: string | null;
  tentar: () => void;
}

/** Lê `GET …/git/previa` quando `ligado`; refaz quando `chave` muda (uma entrega nova) e em "Tentar de novo". */
export function useLeituraDaPrevia(projetoId: string, tarefaId: string, ligado: boolean, chave?: string): LeituraDaPrevia {
  const { cliente } = useApp();
  const [dados, setDados] = useState<PreviaDaTarefa | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    if (!cliente || !ligado) return;
    let vivo = true;
    setDados(null);
    setErro(null);
    cliente
      .previasDaTarefa(projetoId, tarefaId)
      .then((p) => vivo && setDados(p))
      .catch((e: unknown) => vivo && setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível montar a prévia do que vai para o GitHub.'));
    return () => {
      vivo = false;
    };
  }, [cliente, projetoId, tarefaId, ligado, chave, tentativa]);
  return { dados, erro, tentar: () => setTentativa((t) => t + 1) };
}

/** Erro da prévia: sem ela, a aprovação fica travada até carregar. */
function ErroDaPrevia({ leitura }: { leitura: LeituraDaPrevia }) {
  if (!leitura.erro) return <p className="text-[12px] text-texto-2">Montando a prévia do que vai para o GitHub…</p>;
  return (
    <div role="alert" className="flex flex-col gap-1.5 rounded-md border border-borda bg-superficie-2 p-2 text-[12px] text-texto">
      <p className="flex items-start gap-1.5">
        <CircleAlert size={14} strokeWidth={1.5} className="mt-px shrink-0 text-status-falhou" />
        {leitura.erro} Aprovar fica desligado até a prévia carregar.
      </p>
      <Botao tamanho="pequeno" className="self-start" onClick={leitura.tentar}>
        <RefreshCw size={14} strokeWidth={1.5} /> Tentar de novo
      </Botao>
    </div>
  );
}

/**
 * "Ao aprovar": o commit, a branch e o PR que a aprovação vai criar, com o corpo do PR em markdown.
 * Sem worktree num projeto git, explica por que aprovar não abre PR.
 */
export function AoAprovar({
  projetoId,
  comWorktree,
  leitura,
}: {
  projetoId: string;
  comWorktree: boolean;
  leitura: LeituraDaPrevia;
}) {
  const { cliente } = useApp();
  const previa = leitura.dados?.previa ?? null;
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
  if (!leitura.dados) return <ErroDaPrevia leitura={leitura} />;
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

/** Avisos de um repositório antes de aprovar (ex.: mudanças em `.bayeux/` que ficam fora do PR). */
function AvisosDaPrevia({ avisos }: { avisos: string[] }) {
  return avisos.map((aviso) => (
    <p key={aviso} role="status" className="flex items-start gap-1.5 text-texto" data-testid="aviso-previa">
      <CircleAlert size={14} strokeWidth={1.5} className="mt-px shrink-0 text-status-aguardando" />
      {aviso}
    </p>
  ));
}

/** Prévias de cada repositório da tarefa de workspace (v0.12); refaz quando `chave` muda. */
export function usePreviasDosRepositorios(projetoId: string, tarefaId: string, ligado: boolean, chave?: string): Previa[] | null {
  const { cliente } = useApp();
  const [previas, setPrevias] = useState<PreviaDaTarefa | null>(null);
  useEffect(() => {
    if (!cliente || !ligado) return;
    let vivo = true;
    cliente
      .previasDaTarefa(projetoId, tarefaId)
      .then((p) => vivo && setPrevias(p))
      .catch(() => vivo && setPrevias(null));
    return () => {
      vivo = false;
    };
  }, [cliente, projetoId, tarefaId, ligado, chave]);
  return previas?.repositorios ?? null;
}

function curtoCorpo(texto: string): string {
  return texto.length > 160 ? `${texto.slice(0, 159)}…` : texto;
}

/** "Ao aprovar" numa tarefa de workspace: um bloco por repositório com mudanças e os que ficam de fora. */
export function AoAprovarWorkspace({
  repositorios,
  leitura,
}: {
  repositorios: Pick<GitTarefa, 'repoId'>[];
  leitura: LeituraDaPrevia;
}) {
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  if (!leitura.dados) return <ErroDaPrevia leitura={leitura} />;
  const linhas = aoAprovarPorRepositorio(repositorios, leitura.dados.repositorios);
  return (
    <div className="flex flex-col gap-2 text-[12px]" data-testid="previa-publicacao-workspace">
      <h4 className="text-[11px] font-medium tracking-wide text-texto-2 uppercase">Ao aprovar</h4>
      {linhas.map((l) =>
        l.tipo !== 'enviar' ? (
          <div key={l.repoId} className="flex flex-col gap-1">
            <p className="text-texto-2">
              <span className="font-medium text-texto">{l.repoId}</span> ·{' '}
              {l.tipo === 'sem-mudancas' ? 'sem mudanças — nada será enviado' : 'sem worktree — nada será enviado'}
            </p>
            {l.tipo === 'sem-mudancas' && <AvisosDaPrevia avisos={l.avisos} />}
          </div>
        ) : (
          <div key={l.repoId} className="flex flex-col gap-1 rounded-md border border-borda p-2">
            <span className="font-medium text-texto">{l.repoId}</span>
            <AvisosDaPrevia avisos={l.previa.avisos} />
            <p className="flex min-w-0 items-center gap-1.5 text-texto-2">
              <GitCommitHorizontal size={14} strokeWidth={1.5} className="shrink-0" />
              <span className="shrink-0">Commit</span>
              <code className="min-w-0 truncate font-mono text-[11px] text-texto" title={l.previa.tituloCommit}>
                {l.previa.tituloCommit}
              </code>
            </p>
            {l.previa.corpoCommit && <p className="text-[11px] text-texto-2">{curtoCorpo(l.previa.corpoCommit)}</p>}
            <p className="flex min-w-0 items-center gap-1.5 text-texto-2">
              <GitBranch size={14} strokeWidth={1.5} className="shrink-0" />
              <span className="shrink-0">Push</span>
              <code className="min-w-0 truncate font-mono text-[11px] text-texto" title={l.previa.branch}>
                {l.previa.branch}
              </code>
              <span className="shrink-0">→ {l.previa.base}</span>
            </p>
            <p className="flex min-w-0 items-center gap-1.5 text-texto-2">
              <GitPullRequest size={14} strokeWidth={1.5} className="shrink-0" />
              {l.previa.prExistente ? (
                <span className="min-w-0 truncate">
                  Novo commit no PR #{l.previa.prExistente.numero}
                  {l.previa.repo ? ` em ${l.previa.repo}` : ''}
                </span>
              ) : (
                <span className="min-w-0 truncate" title={l.previa.tituloPr}>
                  PR <span className="text-texto">{l.previa.tituloPr}</span>
                  {l.previa.repo ? ` em ${l.previa.repo}` : ''}
                </span>
              )}
            </p>
            {!l.previa.prExistente && (
              <>
                <button
                  type="button"
                  aria-expanded={abertos.has(l.repoId)}
                  onClick={() =>
                    setAbertos((a) => {
                      const novo = new Set(a);
                      if (novo.has(l.repoId)) novo.delete(l.repoId);
                      else novo.add(l.repoId);
                      return novo;
                    })
                  }
                  className="flex items-center gap-1 self-start text-texto-2 hover:text-texto"
                >
                  {abertos.has(l.repoId) ? <ChevronDown size={12} strokeWidth={1.5} /> : <ChevronRight size={12} strokeWidth={1.5} />}
                  Ver a descrição do PR de {l.repoId}
                </button>
                {abertos.has(l.repoId) && <MarkdownDoPr texto={l.previa.corpoPr} />}
              </>
            )}
          </div>
        ),
      )}
    </div>
  );
}
