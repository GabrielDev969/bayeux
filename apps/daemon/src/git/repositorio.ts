import type { TipoTarefa } from '@bayeux/core';
import { realpath } from 'node:fs/promises';
import { dirname, posix } from 'node:path';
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

/** Resultado de {@link buscarBaseNoOrigin}. */
export interface BaseBuscada {
  /** Onde a tarefa começa: `origin/<base>` (buscada agora ou só a cópia local dela) ou `<base>`. */
  inicio: string;
  /** O fetch falhou com um `origin` configurado (rede, acesso): a ausência da base não está confirmada. */
  semConfirmar: boolean;
}

/**
 * Atualiza a base a partir do `origin`. Falha de rede não impede: usa a base local ou, se ela só existe como
 * branch remota (`refs/remotes/origin/<base>`, de um fetch anterior), essa cópia.
 */
export async function buscarBaseNoOrigin(
  raiz: string,
  base: string,
  env: NodeJS.ProcessEnv,
): Promise<BaseBuscada> {
  if (!branchValida(base))
    throw new ErroGit(`Nome de branch base recusado: ${JSON.stringify(base)}.`);
  const r = await git(
    raiz,
    ['fetch', '--no-tags', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`],
    { env, timeoutMs: TEMPO_REDE_MS },
  );
  const remota = async () =>
    (await git(raiz, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${base}^{commit}`]))
      .codigo === 0;
  if (r.codigo === 0 && (await remota())) return { inicio: `origin/${base}`, semConfirmar: false };
  // O origin respondeu que não tem a branch, ou não há origin: o que está no disco é a resposta.
  const semConfirmar =
    r.codigo !== 0 &&
    !/couldn't find remote ref/i.test(r.erro) &&
    (await urlDoOrigin(raiz)) !== null;
  if (
    (await git(raiz, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`])).codigo !== 0 &&
    (await remota())
  )
    return { inicio: `origin/${base}`, semConfirmar };
  return { inicio: base, semConfirmar };
}

/** Atualiza a base a partir do `origin` (falha de rede não impede: usa a base local). */
export async function buscarBase(
  raiz: string,
  base: string,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  return (await buscarBaseNoOrigin(raiz, base, env)).inicio;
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
 * O PR leva só o código: a pasta das tarefas (`<pasta de dados>/tarefas`, com entregáveis e prints) fica no
 * worktree e no Bayeux, fora do commit (decisão do usuário, 2026-12-14).
 */
const foraDoCommit = (caminho: string): string => `:(exclude)${caminho}`;

/** `fora`: a pasta das tarefas (projeto de um repositório) ou os caminhos do Bayeux (worktree de workspace, v0.12). */
export async function commitarTudo(
  pasta: string,
  fora: string | string[],
  titulo: string,
  corpo: string,
): Promise<boolean> {
  await exigir(
    pasta,
    ['add', '-A', '--', '.', ...(typeof fora === 'string' ? [fora] : fora).map(foraDoCommit)],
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

const USUARIO_SSH = '[A-Za-z0-9._-]+';
const HOST_SSH = '(?:[A-Za-z0-9.-]+|\\[[0-9A-Fa-f:.]+\\])';

/**
 * Usuário e host de um link ssh (`ssh://` ou scp) só com caracteres seguros: usuário `[A-Za-z0-9._-]`, host de
 * nome DNS ou IPv6 entre colchetes, porta numérica no `ssh://`; nenhum dos dois começa com `-`. `null` se o link
 * não é ssh ou tem algo fora disso.
 */
export function alvoSsh(url: string): { usuario: string | null; host: string } | null {
  const m = url.startsWith('ssh://')
    ? new RegExp(`^ssh://(?:(${USUARIO_SSH})@)?(${HOST_SSH})(?::\\d{1,5})?(?:/\\S*)?$`).exec(url)
    : new RegExp(`^(${USUARIO_SSH})@(${HOST_SSH}):[^\\s:]\\S*$`).exec(url);
  if (!m) return null;
  const usuario = m[1] ?? null;
  const host = m[2]!;
  if (usuario?.startsWith('-') || host.startsWith('-')) return null;
  return { usuario, host };
}

/**
 * Clone por https que pediu login: o git do Bayeux não usa o login do git da máquina (sem credential helper,
 * D-014), só o GitHub conectado em Configurações. Diz o que fazer em vez da mensagem crua do git.
 */
export function mensagemDeLoginNoClone(
  url: string,
  saida: string,
  comToken: boolean,
): string | null {
  if (!/^https:\/\//i.test(url)) return null;
  const pediuLogin =
    /could not read (Username|Password)|terminal prompts disabled|Authentication failed|Invalid username or password/i.test(
      saida,
    );
  const naoAchou = /Repository not found|returned error: 40[34]/i.test(saida);
  if (!pediuLogin && !naoAchou) return null;
  if (!comToken) {
    return 'Esse repositório pede login. Conecte o GitHub em Configurações → GitHub e tente de novo, ou escolha o repositório em "Escolher da minha conta do GitHub". O Bayeux não usa o login do git da sua máquina.';
  }
  return 'O GitHub conectado não tem acesso a esse repositório. Confira se o token (ou o GitHub App) inclui esse repositório e, se a organização usa SSO, se ele está autorizado para ela; depois tente de novo.';
}

/** Mensagem do servidor ssh desconhecido: só sugere um comando quando usuário e host são seguros para colar no Terminal. */
export function mensagemDeHostDesconhecido(url: string): string {
  const alvo = alvoSsh(url);
  const seguro = (t: string): boolean => /^[A-Za-z0-9._-]+$/.test(t) && !t.startsWith('-');
  if (alvo && seguro(alvo.host) && (alvo.usuario === null || seguro(alvo.usuario)))
    return `Host key verification failed. Abra o Terminal e rode \`ssh -T ${alvo.usuario ?? 'git'}@${alvo.host}\` uma vez para confirmar o servidor; depois tente de novo.`;
  return 'Host key verification failed. Abra o Terminal e conecte-se uma vez ao servidor por SSH para confirmá-lo; depois tente de novo.';
}

/**
 * Link que o daemon aceita clonar: https, ssh (`ssh://` ou scp, como `org-123@github.com:Org/repo.git`),
 * `file://` ou caminho local absoluto. Nada de `ext::`, `fd::`, `git://` (sem criptografia) nem opção
 * disfarçada (`-x`), e nenhum caractere de controle ou espaço fora de caminho local.
 */
export function urlDeCloneValida(url: string): boolean {
  if (!url || url !== url.trim() || url.startsWith('-')) return false;
  if ([...url].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return false;
  if (/^https:\/\/[^\s/@]*@?[^\s/]+\/\S+$/.test(url)) return true;
  if (url.startsWith('ssh://')) return alvoSsh(url) !== null;
  if (/^file:\/\/\/?\S+$/.test(url)) return true;
  // scp: usuario@host:caminho (o `ext::` e o `fd::` não têm `@` antes do primeiro `:`).
  if (alvoSsh(url) !== null) return true;
  return posix.isAbsolute(url) || /^[A-Za-z]:[\\/]/.test(url);
}

/** Nome da pasta do repositório a partir do link (`.../Org/api.git` -> `api`). */
export function nomeDoRepositorio(url: string): string {
  const ultimo = url
    .replace(/[\\/]+$/, '')
    .split(/[/:\\]/)
    .pop()!
    .replace(/\.git$/, '');
  const limpo = ultimo.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '');
  return limpo || 'repositorio';
}

function erroDoClone(saida: string): string {
  const linhas = saida
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const achada = [...linhas].reverse().find((l) => /^(fatal|error|ssh|remote):/i.test(l));
  const texto = (achada ?? linhas.filter((l) => !/^(Cloning into|hint:)/i.test(l)).pop() ?? '')
    .replace(/^(fatal|error):\s*/i, '')
    .replace(/\/\/[^/@\s]+@/g, '//');
  return texto ? texto.slice(0, 300) : 'Não foi possível clonar o repositório.';
}

/**
 * `git clone` para a pasta `destino` (que já existe vazia ou ainda não existe), pelo git seguro: sem hooks
 * nem filtros, só https, ssh e caminho local. O token vai por `env` (`GIT_CONFIG_*`), nunca na linha de comando.
 */
export async function clonar(
  url: string,
  destino: string,
  env: NodeJS.ProcessEnv,
  aoProgresso: (p: { fase: string; percentual: number | null }) => void,
): Promise<void> {
  if (!urlDeCloneValida(url))
    throw new ErroGit('Link não aceito: use https, ssh ou o caminho de uma pasta local.');
  let resto = '';
  const r = await git(
    dirname(destino),
    ['clone', '--progress', '--no-hardlinks', '--', url, destino],
    {
      env,
      timeoutMs: 30 * 60_000,
      aoErro: (trecho) => {
        const partes = (resto + trecho).split(/[\r\n]/);
        resto = partes.pop() ?? '';
        for (const linha of partes) {
          const m = /^(?:remote: )?([A-Za-z ]+):\s+(\d+)%/.exec(linha.trim());
          if (m) aoProgresso({ fase: m[1]!.trim(), percentual: Number(m[2]) });
        }
      },
    },
  );
  if (r.codigo !== 0) {
    const texto = r.erro || r.saida;
    if (/Host key verification failed/i.test(texto)) {
      throw new ErroGit(mensagemDeHostDesconhecido(url));
    }
    const login = mensagemDeLoginNoClone(url, texto, Boolean(env.GIT_CONFIG_COUNT));
    if (login) throw new ErroGit(login);
    throw new ErroGit(erroDoClone(texto));
  }
}
