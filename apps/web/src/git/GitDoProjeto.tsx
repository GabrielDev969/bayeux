'use client';

import {
  PADROES_GIT_PADRAO,
  type ConfigGitProjetoPatch,
  type GitDoProjeto as EstadoGitProjeto,
  type PadroesGit,
  type StatusNaIssue,
} from '@bayeux/core';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada } from '@/componentes/ui/campo';
import { Segmentado } from '@/componentes/ui/segmentado';
import { useApp } from '@/estado/AppContexto';
import { temBoardLigado } from '@/quadros/proposta';
import { useQuadros } from '@/quadros/useQuadros';

/** Liga o projeto a um repositório do GitHub (cria o `origin` se faltar). */
function LigarRepositorio({
  atual,
  aoLigar,
}: {
  atual: string | null;
  aoLigar: (repo: string) => void;
}) {
  const [aberto, setAberto] = useState(!atual);
  const [texto, setTexto] = useState(atual ?? '');
  if (!aberto) {
    return (
      <button
        type="button"
        className="self-start text-[12px] text-texto-2 underline-offset-2 hover:text-texto hover:underline"
        onClick={() => setAberto(true)}
      >
        Trocar o repositório do GitHub
      </button>
    );
  }
  return (
    <form
      className="flex flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (texto.trim()) aoLigar(texto.trim());
      }}
    >
      <label className="text-[12px] text-texto-2" htmlFor="repo-github">
        Repositório no GitHub (dono/nome ou link)
      </label>
      <div className="flex gap-2">
        <Entrada
          id="repo-github"
          value={texto}
          placeholder="https://github.com/dono/projeto"
          onChange={(e) => setTexto(e.target.value)}
          className="text-[13px]"
        />
        <Botao type="submit" tamanho="pequeno" disabled={!texto.trim()}>
          Ligar
        </Botao>
      </div>
      <span className="text-[11px] text-texto-2">
        Sem remoto origin, o Bayeux cria um apontando para o GitHub. Com outro origin, o projeto
        passa a usar esse repositório nos PRs e issues.
      </span>
    </form>
  );
}

const CAMPOS_MODELO: {
  chave: 'modeloBranch' | 'modeloCommit' | 'modeloTituloPr';
  rotulo: string;
  exemplo: 'branch' | 'commit' | 'tituloPr';
}[] = [
  { chave: 'modeloBranch', rotulo: 'Branch', exemplo: 'branch' },
  { chave: 'modeloCommit', rotulo: 'Commit', exemplo: 'commit' },
  { chave: 'modeloTituloPr', rotulo: 'Título do PR', exemplo: 'tituloPr' },
];

/** Padrões de nome de branch, commit e PR, branch base e skill de padrões. */
function PadroesDoProjeto({
  git,
  aoSalvar,
}: {
  git: EstadoGitProjeto;
  aoSalvar: (p: PadroesGit) => void;
}) {
  const [rascunho, setRascunho] = useState<PadroesGit>(git.padroes);
  useEffect(() => setRascunho(git.padroes), [git.padroes]);
  const mudou = JSON.stringify(rascunho) !== JSON.stringify(git.padroes);
  return (
    <fieldset
      className="flex flex-col gap-2 rounded-lg border border-borda p-3"
      aria-label="Padrões de git do projeto"
    >
      <legend className="px-1 text-[13px] font-medium text-texto">
        Padrões de branch, commit e PR
      </legend>
      <p className="text-[12px] text-texto-2">
        Use <code className="font-mono">{'{tipo}'}</code> (feat, fix…),{' '}
        <code className="font-mono">{'{codigo}'}</code> (T-012),{' '}
        <code className="font-mono">{'{numero}'}</code>,{' '}
        <code className="font-mono">{'{issue}'}</code>,{' '}
        <code className="font-mono">{'{slug}'}</code>,{' '}
        <code className="font-mono">{'{titulo}'}</code>,{' '}
        <code className="font-mono">{'{escopo}'}</code> e{' '}
        <code className="font-mono">{'{resumo}'}</code> (os dois últimos o agente manda na entrega).
        Variável vazia some com o separador ao lado.
      </p>
      <label className="flex flex-col gap-1 text-[12px] text-texto-2">
        Branch base (de onde as tarefas saem e para onde vão os PRs)
        <Entrada
          value={rascunho.branchBase ?? ''}
          placeholder={
            git.branchPadrao ? `${git.branchPadrao} (padrão do remoto)` : 'padrão do remoto'
          }
          onChange={(e) => setRascunho({ ...rascunho, branchBase: e.target.value.trim() || null })}
          className="font-mono text-[12px]"
        />
      </label>
      {CAMPOS_MODELO.map((c) => (
        <label key={c.chave} className="flex flex-col gap-1 text-[12px] text-texto-2">
          {c.rotulo}
          <Entrada
            value={rascunho[c.chave]}
            onChange={(e) => setRascunho({ ...rascunho, [c.chave]: e.target.value })}
            className="font-mono text-[12px]"
          />
          {git.exemplos && !mudou && (
            <span className="text-[11px]">
              ex.: <code className="font-mono text-texto">{git.exemplos[c.exemplo]}</code>
            </span>
          )}
        </label>
      ))}
      <label className="flex flex-col gap-1 text-[12px] text-texto-2">
        Skill com os padrões de commit e PR (o agente segue ao entregar)
        <select
          className="h-8 rounded-md border border-borda bg-superficie px-2 text-[13px] text-texto"
          value={rascunho.skillPadroes ?? ''}
          onChange={(e) => setRascunho({ ...rascunho, skillPadroes: e.target.value || null })}
        >
          <option value="">Nenhuma</option>
          {git.skills.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        {git.skills.length === 0 && (
          <span className="text-[11px]">
            Nenhuma skill em .claude/skills deste projeto. Adicione pela Biblioteca.
          </span>
        )}
      </label>
      <div className="flex items-center gap-2">
        <Botao
          tamanho="pequeno"
          variante="primaria"
          disabled={!mudou}
          onClick={() => aoSalvar(rascunho)}
        >
          Salvar padrões
        </Botao>
        <Botao
          tamanho="pequeno"
          variante="fantasma"
          onClick={() => setRascunho({ ...PADROES_GIT_PADRAO })}
        >
          Voltar ao padrão do Bayeux
        </Botao>
      </div>
      <span className="text-[11px] text-texto-2">
        Valem para as tarefas que ainda não começaram (a branch é criada quando o agente começa).
      </span>
    </fieldset>
  );
}

/** Projeto → Git: repositório, branch e worktree por tarefa, padrões de nomes e status nas issues. */
export function GitDoProjeto({ projetoId }: { projetoId: string }) {
  const { cliente } = useApp();
  const [git, setGit] = useState<EstadoGitProjeto | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const { quadros } = useQuadros(projetoId);
  const comBoard = quadros !== null && temBoardLigado(quadros);

  useEffect(() => {
    cliente
      ?.gitDoProjeto(projetoId)
      .then(setGit)
      .catch((e: unknown) =>
        setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível ler o git do projeto.'),
      );
  }, [cliente, projetoId]);

  if (!git) return erro ? <Aviso>{erro}</Aviso> : null;

  const mudar = (mudanca: ConfigGitProjetoPatch) => {
    setErro(null);
    cliente
      ?.configurarGitProjeto(projetoId, mudanca)
      .then(setGit)
      .catch((e: unknown) =>
        setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível salvar.'),
      );
  };

  return (
    <section className="flex flex-col gap-2" aria-label="Git e GitHub">
      <h2 className="text-[13px] font-medium text-texto">Git e GitHub</h2>
      {!git.git ? (
        <p className="text-[13px] text-texto-2">
          A pasta não é um repositório git: as tarefas trabalham direto nela, sem branch nem PR.
          Rode `git init` e faça o primeiro commit para ligar ao GitHub.
        </p>
      ) : (
        <>
          <p className="text-[13px] text-texto-2">
            {git.repo
              ? `GitHub: ${git.repo}`
              : git.remoto
                ? `Remoto: ${git.remoto} (não é do GitHub: sem PR)`
                : 'Sem remoto origin: sem push nem PR.'}
            {git.padroes.branchBase
              ? ` · base ${git.padroes.branchBase}`
              : git.branchPadrao
                ? ` · base ${git.branchPadrao}`
                : ''}
          </p>
          <LigarRepositorio
            key={git.repo ?? ''}
            atual={git.repo}
            aoLigar={(repoGithub) => mudar({ repoGithub })}
          />
          <label className="flex items-start gap-2 text-[13px] text-texto">
            <input
              type="checkbox"
              className="mt-0.5 accent-primaria"
              checked={git.usarWorktree}
              onChange={(e) => mudar({ usarWorktree: e.target.checked })}
            />
            <span>
              Branch e worktree por tarefa
              <span className="block text-[12px] text-texto-2">
                Cada tarefa trabalha na própria branch, numa cópia fora da pasta do projeto. Ao
                aprovar a entrega, o Bayeux faz o commit, o push e abre o PR. Vale para as tarefas
                que ainda não começaram.
              </span>
            </span>
          </label>
          <PadroesDoProjeto git={git} aoSalvar={(padroes) => mudar({ padroes })} />
          {git.repo && comBoard && (
            <p className="text-[13px] text-texto-2">Com board ligado, o status vai pelo board.</p>
          )}
          {git.repo && !comBoard && (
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
