'use client';

import { ROTULO_DECISAO_PR, ROTULO_ESTADO_CI, type EstadoCheck, type GitDoProjeto, type GitTarefa, type Tarefa, type TarefaDetalhe } from '@bayeux/core';
import { Check, CircleAlert, CircleDashed, ExternalLink, GitBranch, GitPullRequest, Minus, RefreshCw, ShieldAlert, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';
import { useGitDaTarefa } from './useGitDaTarefa';
import { MarkdownDoPr, usePreviaPublicacao } from './PreviaPublicacao';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

const ROTULO_PR = { aberto: 'aberto', mergeado: 'mergeado', fechado: 'fechado' } as const;

function IconeCheck({ estado }: { estado: EstadoCheck }) {
  const props = { size: 13, strokeWidth: 1.5, className: 'mt-px shrink-0' };
  if (estado === 'passou') return <Check {...props} aria-label="Passou" className={cn(props.className, 'text-status-pronto')} />;
  if (estado === 'falhou') return <X {...props} aria-label="Falhou" className={cn(props.className, 'text-status-falhou')} />;
  if (estado === 'pendente') return <CircleDashed {...props} aria-label="Rodando" className={cn(props.className, 'text-texto-2')} />;
  return <Minus {...props} aria-label="Neutro" className={cn(props.className, 'text-texto-2')} />;
}

const COR_CI = { pendente: 'text-texto-2', passou: 'text-status-pronto', falhou: 'text-status-falhou', 'sem-ci': 'text-texto-2' } as const;

function Titulo({ children }: { children: string }) {
  return <h2 className="mt-5 mb-1.5 text-[11px] font-medium tracking-wide text-texto-2 uppercase">{children}</h2>;
}

/** Origem da tarefa (issue do GitHub) e o aviso de pessoa de fora, com a aprovação antes do agente. */
export function OrigemTarefa({ projetoId, tarefa, aoAtualizar, aoErro }: { projetoId: string; tarefa: Tarefa; aoAtualizar: (d: TarefaDetalhe) => void; aoErro: (m: string) => void }) {
  const { cliente } = useApp();
  const [ocupado, setOcupado] = useState(false);
  const origem = tarefa.origem;
  if (!origem || !cliente) return null;
  const pendente = origem.externa && !origem.aprovadaEm;

  async function aprovar() {
    setOcupado(true);
    try {
      aoAtualizar(await cliente!.aprovarOrigem(projetoId, tarefa.id));
    } catch (e) {
      aoErro(mensagem(e, 'Não foi possível aprovar a issue.'));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <>
      <Titulo>Origem</Titulo>
      <a href={origem.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-texto underline-offset-2 hover:underline">
        {origem.repo}#{origem.numero}
        <ExternalLink size={12} strokeWidth={1.5} className="text-texto-2" />
      </a>
      <p className="text-[11px] text-texto-2">
        Issue de @{origem.autor}
        {origem.externa ? ' · pessoa de fora do repositório' : ''}
      </p>
      {pendente && (
        <div role="alert" className="mt-2 flex flex-col gap-2 rounded-lg border border-borda bg-superficie-2 px-2.5 py-2">
          <p className="flex items-start gap-1.5 text-[12px] text-texto">
            <ShieldAlert size={14} strokeWidth={1.5} className="mt-px shrink-0 text-status-falhou" />
            Esta issue veio de alguém de fora. Leia o pedido antes: o agente só começa depois que você aprovar.
          </p>
          <Botao tamanho="pequeno" variante="primaria" disabled={ocupado} onClick={() => void aprovar()}>
            Aprovar issue de pessoa de fora
          </Botao>
        </div>
      )}
      {origem.externa && origem.aprovadaEm && <p className="text-[11px] text-texto-2">Aprovada por você.</p>}
    </>
  );
}

/** Branch, worktree, PR e CI da tarefa (v0.9). */
/**
 * A tarefa ainda não tem branch: diz por quê, para o usuário não procurar o PR que não existe
 * (projeto sem git, opção desligada, ou conversa iniciada antes da v0.9, que fica na pasta do projeto).
 */
function GitSemBranch({ projetoId }: { projetoId: string }) {
  const { cliente } = useApp();
  const [projeto, setProjeto] = useState<GitDoProjeto | null>(null);
  useEffect(() => {
    let vivo = true;
    cliente
      ?.gitDoProjeto(projetoId)
      .then((g) => vivo && setProjeto(g))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [cliente, projetoId]);
  if (!projeto) return null;
  const texto = !projeto.git
    ? 'A pasta do projeto não é um repositório git: as tarefas rodam direto nela, sem branch nem PR.'
    : !projeto.worktreeAtivo
      ? 'Branch e worktree por tarefa está desligado na tela do projeto: as tarefas rodam na pasta do projeto, sem PR.'
      : 'Sem branch nem PR. A branch é criada quando o agente começa, e o PR quando você aprova a entrega. Conversas que começaram antes da v0.9 continuam na pasta do projeto: para ter branch e PR, crie uma tarefa nova.';
  return (
    <>
      <Titulo>Git</Titulo>
      <p className="text-[12px] text-texto-2" data-testid="git-sem-branch">
        {texto}
        {projeto.repo && <span className="mt-1 block font-mono text-[11px]">{projeto.repo}</span>}
      </p>
    </>
  );
}

export function PainelGitTarefa({ projetoId, tarefaId, aoErro }: { projetoId: string; tarefaId: string; aoErro: (m: string) => void }) {
  const { cliente } = useApp();
  const [git, setGit, carregado] = useGitDaTarefa(projetoId, tarefaId);
  const [ocupado, setOcupado] = useState<'publicar' | 'ci' | 'worktree' | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  // Descrição do PR, montada dos entregáveis do worktree (como foi enviada).
  const previa = usePreviaPublicacao(projetoId, tarefaId, !!git?.pr && !!git.worktree, git?.pr ? `${git.pr.numero}` : undefined);
  if (!cliente) return null;
  if (!git) return carregado ? <GitSemBranch projetoId={projetoId} /> : null;

  async function executar(qual: 'publicar' | 'ci' | 'worktree', acao: () => Promise<GitTarefa | null>, padrao: string) {
    setOcupado(qual);
    try {
      setGit(await acao());
    } catch (e) {
      aoErro(mensagem(e, padrao));
    } finally {
      setOcupado(null);
      setConfirmando(false);
    }
  }

  const ci = git.ci;
  return (
    <>
      <Titulo>Git</Titulo>
      <div className="flex flex-col gap-1">
        <span className="flex min-w-0 items-center gap-1.5 text-texto" title={git.branch}>
          <GitBranch size={13} strokeWidth={1.5} className="shrink-0 text-texto-2" />
          <span className="truncate font-mono text-[12px]">{git.branch}</span>
        </span>
        <span className="text-[11px] text-texto-2">
          a partir de {git.base}
          {git.worktree ? ' · worktree ativo' : ' · worktree removido'}
        </span>
        {git.worktree && (
          <span className="truncate font-mono text-[11px] text-texto-2" title={git.worktree}>
            {git.worktree}
          </span>
        )}
      </div>

      {git.erroPublicacao && (
        <div role="alert" className="mt-2 flex flex-col gap-2 rounded-lg border border-borda bg-superficie-2 px-2.5 py-2">
          <p className="flex items-start gap-1.5 text-[12px] text-texto">
            <CircleAlert size={14} strokeWidth={1.5} className="mt-px shrink-0 text-status-falhou" />
            {git.erroPublicacao}
          </p>
          <Botao tamanho="pequeno" disabled={ocupado !== null} onClick={() => void executar('publicar', () => cliente.publicarTarefa(projetoId, tarefaId), 'Não foi possível abrir o PR.')}>
            <RefreshCw size={14} strokeWidth={1.5} /> {ocupado === 'publicar' ? 'Enviando…' : 'Tentar de novo'}
          </Botao>
        </div>
      )}

      {git.pr && (
        <div className="mt-2 flex flex-col gap-1">
          <a href={git.pr.url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-texto underline-offset-2 hover:underline">
            <GitPullRequest size={13} strokeWidth={1.5} className="shrink-0 text-texto-2" />
            PR #{git.pr.numero}
            <span className="text-texto-2">· {ROTULO_PR[git.pr.estado]}</span>
            {git.pr.estado === 'aberto' && git.pr.decisao && git.pr.decisao !== 'pendente' && (
              <span className={git.pr.decisao === 'mudancas' ? 'text-status-falhou' : 'text-status-pronto'}>· {ROTULO_DECISAO_PR[git.pr.decisao]}</span>
            )}
            <ExternalLink size={12} strokeWidth={1.5} className="text-texto-2" />
          </a>
          {previa && (
            <details className="text-[12px]">
              <summary className="cursor-pointer text-texto-2 hover:text-texto">Descrição do PR</summary>
              <p className="mt-1 font-mono text-[11px] text-texto-2">{previa.tituloCommit}</p>
              <div className="mt-1">
                <MarkdownDoPr texto={previa.corpoPr} />
              </div>
            </details>
          )}
          {ci && (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className={cn('text-[12px] font-medium', COR_CI[ci.estado])}>{ROTULO_ESTADO_CI[ci.estado]}</span>
                {git.pr.estado === 'aberto' && (
                  <Botao
                    tamanho="icone"
                    variante="fantasma"
                    className="size-6"
                    aria-label="Verificar o CI agora"
                    title="Verificar o CI agora"
                    disabled={ocupado !== null}
                    onClick={() => void executar('ci', () => cliente.verificarCi(projetoId, tarefaId), 'Não foi possível ler o CI.')}
                  >
                    <RefreshCw size={12} strokeWidth={1.5} className={cn(ocupado === 'ci' && 'animate-spin')} />
                  </Botao>
                )}
              </div>
              {ci.checks.length > 0 && (
                <ul className="flex flex-col gap-0.5" aria-label="Checks do CI">
                  {ci.checks.map((c) => (
                    <li key={c.nome} className="flex items-start gap-1.5 text-[12px]">
                      <IconeCheck estado={c.estado} />
                      {c.url ? (
                        <a href={c.url} target="_blank" rel="noreferrer" className="truncate text-texto underline-offset-2 hover:underline">
                          {c.nome}
                        </a>
                      ) : (
                        <span className="truncate text-texto">{c.nome}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {ci.resumo && (
                <details className="text-[12px]">
                  <summary className="cursor-pointer text-texto">Resumo da falha</summary>
                  <p className="mt-1 whitespace-pre-wrap text-texto-2">{ci.resumo}</p>
                </details>
              )}
            </div>
          )}
        </div>
      )}

      {git.worktree &&
        (confirmando ? (
          <div className="mt-2 flex flex-col gap-1.5">
            <p className="text-[12px] text-texto">Remover o worktree? O que não foi commitado nele se perde; a branch fica.</p>
            <div className="flex gap-2">
              <Botao
                tamanho="pequeno"
                variante="perigo"
                disabled={ocupado !== null}
                onClick={() => void executar('worktree', () => cliente.removerWorktree(projetoId, tarefaId), 'Não foi possível remover o worktree.')}
              >
                Remover
              </Botao>
              <Botao tamanho="pequeno" variante="fantasma" onClick={() => setConfirmando(false)}>
                Cancelar
              </Botao>
            </div>
          </div>
        ) : (
          <Botao tamanho="pequeno" variante="fantasma" className="mt-2 self-start" onClick={() => setConfirmando(true)}>
            <Trash2 size={14} strokeWidth={1.5} /> Remover worktree
          </Botao>
        ))}
    </>
  );
}
