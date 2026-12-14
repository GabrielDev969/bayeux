import type { TipoTarefa } from '@bayeux/core';
import { realpath } from 'node:fs/promises';
import { posix } from 'node:path';
import { git, mensagemDoGit, type OpcoesGit } from '../comum/git';

/**
 * Operações locais do git para as tarefas (v0.9): detectar o repositório, ler o `origin`, criar e
 * remover worktrees, commit e push. Tudo pelo `git` seguro de `comum/git.ts` (sem hooks nem filtros).
 */

export class ErroGit extends Error {}

const TEMPO_REDE_MS = 120_000;

async function exigir(
  raiz: string,
  args: string[],
  padrao: string,
  opcoes?: OpcoesGit,
): Promise<string> {
  const r = await git(raiz, args, opcoes);
  if (r.codigo !== 0) throw new ErroGit(mensagemDoGit(r, padrao));
  return r.saida;
}

/** Raiz do repositório que contém a pasta (`null` se não for git). */
export async function raizDoRepositorio(pasta: string): Promise<string | null> {
  const r = await git(pasta, ['rev-parse', '--show-toplevel']);
  if (r.codigo !== 0) return null;
  const topo = r.saida.trim();
  return topo ? realpath(topo).catch(() => topo) : null;
}

/** Remove usuário e senha de uma URL de remoto antes de mostrar ou guardar. */
export function semCredenciais(url: string): string {
  return url.replace(/^(\w+:\/\/)[^/@]+@/, '$1');
}

export async function urlDoOrigin(raiz: string): Promise<string | null> {
  const r = await git(raiz, ['remote', 'get-url', 'origin']);
  return r.codigo === 0 ? r.saida.trim() || null : null;
}

/**
 * `owner/nome` do GitHub a partir da URL do remoto (https, ssh e scp). `bayeux.github` na configuração
 * do repositório (`git config bayeux.github dono/nome`) vale primeiro: espelhos e testes com remoto local.
 */
export function repoDoGithub(url: string | null, configurado?: string | null): string | null {
  if (configurado && /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(configurado)) return configurado;
  if (!url) return null;
  const m =
    /^(?:https?:\/\/(?:[^/@]+@)?|ssh:\/\/(?:[^/@]+@)?|[^@/\s]+@)github\.com[:/]([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(
      url.trim(),
    );
  return m ? `${m[1]}/${m[2]}` : null;
}

/** `dono/nome` a partir do que o usuário colou: `dono/nome`, URL https ou ssh do GitHub. */
export function repoInformado(texto: string): string | null {
  const t = texto.trim().replace(/\/+$/, '');
  if (/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(t)) return t.replace(/\.git$/, '');
  return repoDoGithub(t);
}

/**
 * Liga a pasta ao repositório do GitHub: sem `origin`, cria (https); com `origin` de outro lugar
 * (espelho, servidor próprio), grava `bayeux.github` para a API saber qual é o repositório.
 */
export async function definirRepositorio(raiz: string, repo: string, web: string): Promise<void> {
  const origin = await urlDoOrigin(raiz);
  if (!origin) {
    const url = `${web.replace(/\/$/, '')}/${repo}.git`;
    await exigir(raiz, ['remote', 'add', 'origin', url], 'Não foi possível criar o remoto origin.');
    // GitHub Enterprise ou o simulado dos testes: a URL não diz o repositório, então grava.
    if (repoDoGithub(url) !== repo)
      await exigir(
        raiz,
        ['config', 'bayeux.github', repo],
        'Não foi possível ligar o projeto ao repositório.',
      );
    return;
  }
  if (repoDoGithub(origin) === repo) {
    await git(raiz, ['config', '--unset', 'bayeux.github']);
    return;
  }
  await exigir(
    raiz,
    ['config', 'bayeux.github', repo],
    'Não foi possível ligar o projeto ao repositório.',
  );
}

export async function repoConfigurado(raiz: string): Promise<string | null> {
  const r = await git(raiz, ['config', '--get', 'bayeux.github']);
  return r.codigo === 0 ? r.saida.trim() || null : null;
}

/** Branch padrão: a do `origin/HEAD`; sem ela, a branch atual. */
/**
 * Nome de branch que o daemon aceita passar ao git: sem opção disfarçada (`-x`), sem `..`, sem
 * caracteres de controle ou especiais de revisão. Vale para a base lida do repositório.
 */
export function branchValida(nome: string): boolean {
  return (
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(nome) &&
    !nome.includes('..') &&
    !nome.includes('//') &&
    !nome.endsWith('/') &&
    !nome.endsWith('.lock') &&
    !nome.endsWith('.')
  );
}

export async function branchPadrao(raiz: string): Promise<string | null> {
  const remota = await git(raiz, [
    'symbolic-ref',
    '--quiet',
    '--short',
    'refs/remotes/origin/HEAD',
  ]);
  const daRemota = remota.saida.trim();
  if (
    remota.codigo === 0 &&
    daRemota.startsWith('origin/') &&
    branchValida(daRemota.slice('origin/'.length))
  )
    return daRemota.slice('origin/'.length);
  const atual = await git(raiz, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  const nome = atual.saida.trim();
  return atual.codigo === 0 && branchValida(nome) ? nome : null;
}

/**
 * Autenticação do push e do fetch sem pôr o token na linha de comando (visível no `ps`): o cabeçalho
 * vai por `GIT_CONFIG_*`, só para o host do remoto https. Remoto ssh usa o ssh da máquina.
 */
export function ambienteDeAutenticacao(
  url: string | null,
  token: string | null,
  hostGithub = 'github.com',
): NodeJS.ProcessEnv {
  if (!url || !token || !/^https:\/\//.test(url)) return {};
  let origem: string;
  try {
    const u = new URL(semCredenciais(url));
    // O token do GitHub só vai para o host do GitHub; outro remoto (ou um `.git/config` adulterado) não o recebe.
    if (u.host.toLowerCase() !== hostGithub.toLowerCase()) return {};
    origem = u.origin;
  } catch {
    return {};
  }
  const basico = Buffer.from(`x-access-token:${token}`).toString('base64');
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `http.${origem}/.extraheader`,
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basico}`,
  };
}

/** Nome da branch da tarefa a partir da pasta dela: `bayeux/T-012-total-do-carrinho`. */
export function branchDaTarefa(pastaTarefa: string): string {
  return `bayeux/${posix.basename(pastaTarefa)}`;
}

export async function branchExiste(raiz: string, branch: string): Promise<boolean> {
  return (
    (await git(raiz, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).codigo === 0
  );
}

/** Atualiza a base a partir do `origin` (falha de rede não impede: usa a base local). */
export async function buscarBase(
  raiz: string,
  base: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  if (!branchValida(base))
    throw new ErroGit(`Nome de branch base recusado: ${JSON.stringify(base)}.`);
  const r = await git(
    raiz,
    ['fetch', '--no-tags', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`],
    { env, timeoutMs: TEMPO_REDE_MS },
  );
  if (
    r.codigo === 0 &&
    (await git(raiz, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}`]))
      .codigo === 0
  )
    return `origin/${base}`;
  return base;
}

/** Cria o worktree da tarefa (com a branch nova a partir da base, ou a branch que já existe). */
export async function criarWorktree(
  raiz: string,
  pasta: string,
  branch: string,
  inicio: string,
): Promise<void> {
  if (!branchValida(branch) || !branchValida(inicio)) throw new ErroGit('Nome de branch recusado.');
  const args = (await branchExiste(raiz, branch))
    ? ['worktree', 'add', pasta, branch]
    : ['worktree', 'add', '--no-track', '-b', branch, pasta, inicio];
  await exigir(raiz, args, 'Não foi possível criar o worktree da tarefa.', {
    timeoutMs: TEMPO_REDE_MS,
  });
}

export async function removerWorktree(raiz: string, pasta: string): Promise<void> {
  const r = await git(raiz, ['worktree', 'remove', '--force', pasta], { timeoutMs: TEMPO_REDE_MS });
  await git(raiz, ['worktree', 'prune']);
  if (r.codigo !== 0 && !/is not a working tree|not a working tree/i.test(r.erro))
    throw new ErroGit(mensagemDoGit(r, 'Não foi possível remover o worktree.'));
}

/** O caminho está commitado na base? (aviso quando `AGENTS.md` ou `.bayeux/grafo` não iriam para o worktree) */
export async function rastreadoNaBase(
  raiz: string,
  base: string,
  caminho: string,
): Promise<boolean> {
  return (await git(raiz, ['cat-file', '-e', `${base}:${caminho}`])).codigo === 0;
}

/** Prefixo do commit convencional pelo tipo da tarefa. */
export const PREFIXO_COMMIT: Record<TipoTarefa, string> = {
  feature: 'feat',
  melhoria: 'feat',
  bug: 'fix',
  refatoracao: 'refactor',
  documentacao: 'docs',
  outro: 'chore',
};

/** `fix(T-012): total do carrinho com cupom` (uma linha, até 100 caracteres). */
export function tituloDoCommit(tipo: TipoTarefa, codigo: string, titulo: string): string {
  const linha = `${PREFIXO_COMMIT[tipo]}(${codigo}): ${titulo.replace(/\s+/g, ' ').trim()}`;
  return linha.length > 100 ? `${linha.slice(0, 99)}…` : linha;
}

/**
 * `git add -A` e commit no worktree. Devolve `false` quando não havia nada para commitar. Sem
 * `user.name`/`user.email` configurados, o autor fica "Bayeux".
 */
/**
 * O PR leva só o código: a pasta das tarefas (`.bayeux/tarefas`, com entregáveis e prints) fica no
 * worktree e no Bayeux, fora do commit (decisão do usuário, 2026-12-14).
 */
export const FORA_DO_COMMIT = ':(exclude).bayeux/tarefas';

export async function commitarTudo(pasta: string, titulo: string, corpo: string): Promise<boolean> {
  await exigir(
    pasta,
    ['add', '-A', '--', '.', FORA_DO_COMMIT],
    'Não foi possível preparar os arquivos para o commit.',
  );
  const vazio = await git(pasta, ['diff', '--cached', '--quiet']);
  if (vazio.codigo === 0) return false;
  const temEmail = (await git(pasta, ['config', '--get', 'user.email'])).saida.trim() !== '';
  const autor = temEmail ? [] : ['-c', 'user.name=Bayeux', '-c', 'user.email=bayeux@localhost'];
  await exigir(
    pasta,
    [
      ...autor,
      'commit',
      '--no-verify',
      '-m',
      titulo,
      ...(corpo.trim() ? ['-m', corpo.trim()] : []),
    ],
    'O commit falhou.',
  );
  return true;
}

export async function shaAtual(pasta: string): Promise<string> {
  return (
    await exigir(pasta, ['rev-parse', 'HEAD'], 'Não foi possível ler o commit atual.')
  ).trim();
}

/** Commits na branch que ainda não estão no `origin` (ou todos, se a branch nunca foi enviada). */
export async function temCommitsNovos(
  pasta: string,
  branch: string,
  base: string,
): Promise<boolean> {
  const remota = await git(pasta, [
    'rev-parse',
    '--verify',
    '--quiet',
    `refs/remotes/origin/${branch}`,
  ]);
  const desde = remota.codigo === 0 ? `origin/${branch}` : base;
  const r = await git(pasta, ['rev-list', '--count', `${desde}..HEAD`]);
  return r.codigo !== 0 || Number(r.saida.trim()) > 0;
}

export async function enviar(pasta: string, branch: string, env: NodeJS.ProcessEnv): Promise<void> {
  if (!branchValida(branch)) throw new ErroGit('Nome de branch recusado.');
  await exigir(
    pasta,
    ['push', '--no-verify', '--set-upstream', 'origin', `${branch}:${branch}`],
    'O push foi recusado.',
    { env, timeoutMs: TEMPO_REDE_MS },
  );
}
