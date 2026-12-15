import { execFile } from 'node:child_process';

/**
 * Git rodado pelo daemon (entrega da v0.5, branch, worktree, commit e push da v0.9).
 *
 * Configurações do repositório que rodariam programas (fsmonitor, diff externo, textconv, hooks) ficam
 * desligadas: o `.git/config` do projeto não é confiável o bastante para o daemon executar o que ele mandar.
 * Os hooks (husky, commitlint) também não rodam no commit e no push feitos pelo Bayeux (D-014).
 */
const GIT_SEGURO = [
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'diff.external=',
  '-c',
  'core.pager=cat',
  '-c',
  'core.attributesFile=/dev/null',
  '-c',
  'commit.gpgSign=false',
  '-c',
  'tag.gpgSign=false',
  '-c',
  'credential.helper=',
  '-c',
  'core.askPass=',
  '-c',
  'core.sshCommand=',
  // Rede: só https, ssh e caminho local; nada de `ext::` (roda comando), proxy por programa ou
  // upload/receive-pack trocados pelo `.git/config`.
  '-c',
  'protocol.allow=never',
  '-c',
  'protocol.https.allow=always',
  '-c',
  'protocol.ssh.allow=always',
  '-c',
  'protocol.file.allow=always',
  '-c',
  'core.gitProxy=',
  '-c',
  'remote.origin.uploadpack=git-upload-pack',
  '-c',
  'remote.origin.receivepack=git-receive-pack',
];

/**
 * Atributos (que ligam arquivos a filtros) lidos de uma árvore vazia, não do `.gitattributes` do projeto
 * (git 2.42+; em versões antigas a variável é ignorada e valem só as outras barreiras).
 */
const ARVORE_VAZIA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

function ambienteGit(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  // Nada de programa para pedir senha (nem o do ambiente, nem o do `.git/config`).
  // `GIT_ALLOW_PROTOCOL` valeria mais que o `protocol.allow` e `GIT_SSH` trocaria o programa do ssh.
  const {
    GIT_ASKPASS: _a,
    SSH_ASKPASS: _s,
    GIT_ALLOW_PROTOCOL: _p,
    GIT_SSH: _g,
    GIT_SSH_COMMAND: _c,
    ...ambiente
  } = process.env;
  return {
    ...ambiente,
    GIT_ATTR_SOURCE: ARVORE_VAZIA,
    GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    // ssh sem perguntas (senha da chave, host desconhecido): falha em vez de travar o daemon.
    GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
    ...extra,
  };
}

export interface ResultadoGit {
  codigo: number;
  saida: string;
  erro: string;
}

export interface OpcoesGit {
  /** Variáveis extras (ex.: `GIT_CONFIG_*` com o cabeçalho de autenticação do push). */
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Recebe a saída de erro conforme chega (o progresso do `git clone --progress`). */
  aoErro?: (trecho: string) => void;
}

function executarGit(raiz: string, args: string[], opcoes: OpcoesGit = {}): Promise<ResultadoGit> {
  return new Promise((resolver) => {
    const filho = execFile(
      'git',
      [...GIT_SEGURO, ...args],
      { cwd: raiz, env: ambienteGit(opcoes.env), maxBuffer: 20 * 1024 * 1024, timeout: opcoes.timeoutMs ?? 15_000, encoding: 'utf8' },
      (falha, saida, erro) => {
        const codigo = falha ? (typeof falha.code === 'number' ? falha.code : -1) : 0;
        resolver({ codigo, saida: saida ?? '', erro: erro ?? '' });
      },
    );
    if (opcoes.aoErro) filho.stderr?.on('data', (d: string) => opcoes.aoErro!(d));
  });
}

/**
 * Filtros (`filter.<nome>.clean/smudge/process`) rodam programas no `git status`, no `git diff` e no
 * `git add`. Ler a configuração não executa nada; cada filtro encontrado é anulado (comando vazio = sem filtro).
 */
export class FiltroSuspeito extends Error {}

async function semFiltros(raiz: string): Promise<string[]> {
  const { codigo, saida } = await executarGit(raiz, ['config', '--null', '--get-regexp', '^filter\\.']);
  // 1 = nenhuma chave; qualquer outra falha (tempo, saída grande demais) não deixa rodar o git.
  if (codigo !== 0 && codigo !== 1) throw new FiltroSuspeito('configuração ilegível');
  const nomes = new Set<string>();
  for (const entrada of saida.split('\0')) {
    const chave = entrada.split('\n')[0] ?? '';
    const m = /^filter\.(.+)\.[^.]+$/.exec(chave);
    if (m) nomes.add(m[1]!);
    // Um nome com `=` (ou outro caractere estranho) não seria anulado por `-c`: melhor não rodar o git.
    else if (chave.startsWith('filter.')) throw new FiltroSuspeito(chave);
  }
  for (const n of nomes) if (!/^[\w.-]+$/.test(n)) throw new FiltroSuspeito(n);
  return [...nomes].flatMap((n) => ['-c', `filter.${n}.clean=`, '-c', `filter.${n}.smudge=`, '-c', `filter.${n}.process=`, '-c', `filter.${n}.required=false`]);
}

/** Roda o git na pasta com as barreiras acima. Filtro suspeito: não roda (código -1). */
export async function git(raiz: string, args: string[], opcoes: OpcoesGit = {}): Promise<ResultadoGit> {
  let anular: string[];
  try {
    anular = await semFiltros(raiz);
  } catch (erro) {
    if (erro instanceof FiltroSuspeito) return { codigo: -1, saida: '', erro: `Configuração de filtro suspeita no repositório: ${erro.message}` };
    throw erro;
  }
  return executarGit(raiz, [...anular, ...args], opcoes);
}

/** Primeira linha útil do erro do git, para mensagens ao usuário (sem URLs com credenciais). */
export function mensagemDoGit(r: ResultadoGit, padrao: string): string {
  const linha = (r.erro || r.saida)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .find((l) => !/^hint:/i.test(l));
  return linha ? linha.replace(/\/\/[^/@\s]+@/g, '//').slice(0, 300) : padrao;
}
