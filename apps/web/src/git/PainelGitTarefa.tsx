'use client';

import { ROTULO_DECISAO_PR, ROTULO_ESTADO_CI, type EstadoCheck, type GitDoProjeto, type GitTarefa, type PreviaPublicacao, type Tarefa, type TarefaDetalhe } from '@bayeux/core';
import { Check, CircleAlert, CircleDashed, ExternalLink, FolderGit2, GitBranch, GitPullRequest, Minus, RefreshCw, ShieldAlert, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';
import { repositoriosComCiFalho, soSemMudancasComWorktree } from './estado';
import { useGitDaTarefa } from './useGitDaTarefa';
import { MarkdownDoPr, usePreviaPublicacao, usePreviasDosRepositorios } from './PreviaPublicacao';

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

type Acao = 'publicar' | 'ci' | 'worktree';

/** Descrição do PR, montada dos entregáveis do worktree (como foi enviada). */
function DescricaoPr({ previa }: { previa: PreviaPublicacao | null }) {
  if (!previa) return null;
  return (
    <details className="text-[12px]">
      <summary className="cursor-pointer text-texto-2 hover:text-texto">Descrição do PR</summary>
      <p className="mt-1 font-mono text-[11px] text-texto-2">{previa.tituloCommit}</p>
      <div className="mt-1">
        <MarkdownDoPr texto={previa.corpoPr} />
      </div>
    </details>
  );
}

/** Branch, worktree, erro de publicação, PR e CI de um git (o da tarefa, ou o de um repositório do workspace). */
function BlocoGit({
  git,
  ocupado,
  aoPublicar,
  aoVerificarCi,
  descricaoPr,
}: {
  git: GitTarefa;
  ocupado: Acao | null;
  aoPublicar: () => void;
  aoVerificarCi: () => void;
  descricaoPr?: React.ReactNode;
}) {
  const ci = git.ci;
  return (
    <>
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
        {git.semMudancas && (
          <p className="text-[12px] text-texto-2">
            Sem mudanças: o agente não mexeu neste repositório, que ficou sem commit e sem PR.
            {git.worktree ? ' O worktree fica até você removê-lo.' : ''}
          </p>
        )}
      </div>

      {git.erroPublicacao && (
        <div role="alert" className="mt-2 flex flex-col gap-2 rounded-lg border border-borda bg-superficie-2 px-2.5 py-2">
          <p className="flex items-start gap-1.5 text-[12px] text-texto">
            <CircleAlert size={14} strokeWidth={1.5} className="mt-px shrink-0 text-status-falhou" />
            {git.erroPublicacao}
          </p>
          <Botao tamanho="pequeno" disabled={ocupado !== null} onClick={aoPublicar}>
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
          {descricaoPr}
          {ci && (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className={cn('text-[12px] font-medium', COR_CI[ci.estado])}>{ROTULO_ESTADO_CI[ci.estado]}</span>
                {git.pr.estado === 'aberto' && (
                  <Botao
                    tamanho="icone"
                    variante="fantasma"
                    className="size-6"
                    aria-label={git.repoId ? `Verificar o CI de ${git.repoId} agora` : 'Verificar o CI agora'}
                    title="Verificar o CI agora"
                    disabled={ocupado !== null}
                    onClick={aoVerificarCi}
                  >
                    <RefreshCw size={12} strokeWidth={1.5} className={cn(ocupado === 'ci' && 'animate-spin')} />
                  </Botao>
                )}
              </div>
              {ci.checks.length > 0 && (
                <ul className="flex flex-col gap-0.5" aria-label={git.repoId ? `Checks do CI de ${git.repoId}` : 'Checks do CI'}>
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
    </>
  );
}

/** Confirmação do "Remover worktree": num workspace, remove o de todos os repositórios da tarefa. */
function RemoverWorktree({
  workspace,
  ocupado,
  aoRemover,
}: {
  workspace: boolean;
  ocupado: Acao | null;
  aoRemover: () => Promise<void>;
}) {
  const [confirmando, setConfirmando] = useState(false);
  if (!confirmando)
    return (
      <Botao tamanho="pequeno" variante="fantasma" className="mt-2 self-start" onClick={() => setConfirmando(true)}>
        <Trash2 size={14} strokeWidth={1.5} /> {workspace ? 'Remover os worktrees' : 'Remover worktree'}
      </Botao>
    );
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <p className="text-[12px] text-texto">
        {workspace
          ? 'Remover os worktrees de todos os repositórios desta tarefa? O que não foi commitado em cada um deles se perde; as branches ficam.'
          : 'Remover o worktree? O que não foi commitado nele se perde; a branch fica.'}
      </p>
      <div className="flex gap-2">
        <Botao tamanho="pequeno" variante="perigo" disabled={ocupado !== null} onClick={() => void aoRemover().finally(() => setConfirmando(false))}>
          Remover
        </Botao>
        <Botao tamanho="pequeno" variante="fantasma" onClick={() => setConfirmando(false)}>
          Cancelar
        </Botao>
      </div>
    </div>
  );
}

export function PainelGitTarefa({ projetoId, tarefaId, aoErro }: { projetoId: string; tarefaId: string; aoErro: (m: string) => void }) {
  const { cliente } = useApp();
  const { git, repositorios, carregado, definir, recarregar } = useGitDaTarefa(projetoId, tarefaId);
  const [ocupado, setOcupado] = useState<Acao | null>(null);
  // Descrição do PR, montada dos entregáveis do worktree (como foi enviada).
  const previa = usePreviaPublicacao(projetoId, tarefaId, !!git?.pr && !!git.worktree, git?.pr ? `${git.pr.numero}` : undefined);
  const comPrs = repositorios.filter((r) => r.pr && r.worktree);
  const previasDosRepos = usePreviasDosRepositorios(projetoId, tarefaId, comPrs.length > 0, comPrs.map((r) => `${r.repoId}#${r.pr!.numero}`).join(','));
  if (!cliente) return null;
  const workspace = repositorios.length > 0;
  if (!git && !workspace) return carregado ? <GitSemBranch projetoId={projetoId} /> : null;

  async function executar(qual: Acao, acao: () => Promise<unknown>, padrao: string) {
    setOcupado(qual);
    try {
      await acao();
    } catch (e) {
      aoErro(mensagem(e, padrao));
    } finally {
      setOcupado(null);
    }
  }

  /** Relê o git da tarefa depois de uma ação que deu certo; se só a releitura falhar, diz isso (a ação valeu). */
  const reler = async (feito: string) => {
    try {
      await recarregar();
    } catch (e) {
      aoErro(`${feito}, mas não foi possível atualizar o painel do git: ${mensagem(e, 'erro ao ler o daemon')}. Abra a tarefa de novo.`);
    }
  };
  // Publicar e remover worktree devolvem só um repositório: relê o git da tarefa inteira.
  const publicar = () =>
    void executar(
      'publicar',
      async () => {
        await cliente.publicarTarefa(projetoId, tarefaId);
        await reler(workspace ? 'Os PRs foram enviados' : 'O PR foi enviado');
      },
      workspace ? 'Não foi possível abrir os PRs.' : 'Não foi possível abrir o PR.',
    );
  const verificarCi = () => void executar('ci', async () => definir(await cliente.verificarCi(projetoId, tarefaId)), 'Não foi possível ler o CI.');
  const removerWorktree = () =>
    executar(
      'worktree',
      async () => {
        await cliente.removerWorktree(projetoId, tarefaId);
        await reler(workspace ? 'Os worktrees foram removidos' : 'O worktree foi removido');
      },
      workspace ? 'Não foi possível remover os worktrees.' : 'Não foi possível remover o worktree.',
    );

  if (workspace) {
    const ciFalho = repositoriosComCiFalho(repositorios);
    return (
      <>
        <Titulo>Git · repositórios</Titulo>
        {ciFalho.length > 0 && (
          <p role="status" className="mb-1 flex items-center gap-1.5 text-[12px] text-texto">
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-status-falhou" />
            CI falhou em {ciFalho.join(', ')}
          </p>
        )}
        {soSemMudancasComWorktree(repositorios) && (
          <p className="mb-1 text-[12px] text-texto-2">
            Nenhum repositório teve mudanças: não houve commit nem PR. Os worktrees ficam até você removê-los.
          </p>
        )}
        <ul className="flex flex-col gap-3" aria-label="Git de cada repositório">
          {repositorios.map((r) => (
            <li key={r.repoId} className="flex flex-col rounded-lg border border-borda px-2.5 py-2">
              <h3 className="mb-1 flex items-center gap-1.5 text-[12px] font-medium text-texto">
                <FolderGit2 size={13} strokeWidth={1.5} className="shrink-0 text-texto-2" />
                {r.repoId}
                {r.repo && <span className="truncate font-normal text-texto-2">· {r.repo}</span>}
              </h3>
              <BlocoGit
                git={r}
                ocupado={ocupado}
                aoPublicar={publicar}
                aoVerificarCi={verificarCi}
                descricaoPr={<DescricaoPr previa={previasDosRepos?.find((p) => p.repoId === r.repoId) ?? null} />}
              />
            </li>
          ))}
        </ul>
        {repositorios.some((r) => r.worktree) && <RemoverWorktree workspace ocupado={ocupado} aoRemover={removerWorktree} />}
      </>
    );
  }

  const unico = git!;
  return (
    <>
      <Titulo>Git</Titulo>
      <BlocoGit
        git={unico}
        ocupado={ocupado}
        aoPublicar={publicar}
        aoVerificarCi={verificarCi}
        descricaoPr={<DescricaoPr previa={previa} />}
      />
      {unico.worktree && <RemoverWorktree workspace={false} ocupado={ocupado} aoRemover={removerWorktree} />}
    </>
  );
}
