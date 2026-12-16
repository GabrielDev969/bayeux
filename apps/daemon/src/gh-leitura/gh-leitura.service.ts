import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { RespostaGhAgente } from '@bayeux/core';
import { classificarGh, MSG_GH_SO_LEITURA, type OpcoesSessao } from '@bayeux/providers';
import { execFile } from 'node:child_process';
import { chmod, lstat, mkdir, mkdtemp, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { GithubService } from '../git/github.service';
import { caminhoReal, type SessaoGh } from './gh-sessoes.service';
import { instalarScriptGh } from './script';

const TEMPO_MS = 60_000;
const MAX_SAIDA = 5 * 1024 * 1024;
const PREFIXO_CHAMADA = 'chamada-';

/**
 * `config.yml` do gh de cada chamada, escrito pelo daemon antes de rodar o gh: sem pager, editor, navegador nem socket
 * (um arquivo plantado no lugar dele faz a chamada ser recusada).
 */
export const CONFIG_GH_DA_CHAMADA = [
  'git_protocol: https',
  'prompt: disabled',
  'pager: ""',
  'editor: ""',
  'browser: ""',
  'http_unix_socket: ""',
  '',
].join('\n');
/** Grupos em que o daemon acrescenta `-R <repo>` quando o comando não cita repositório. */
const COM_REPO = new Set(['pr', 'issue', 'run']);

const recusa = (motivo: string): RespostaGhAgente => ({ saida: '', erro: `${MSG_GH_SO_LEITURA}\n${motivo}\n`, codigo: 1 });

const mesmo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const dentro = (alvo: string, pasta: string) => alvo === pasta || alvo.startsWith(pasta.endsWith(sep) ? pasta : pasta + sep);

/**
 * Intermediário do `gh` do agente (v0.15). Instala o script `gh` do Bayeux e roda o gh de verdade (`BAYEUX_GH_REAL`
 * nos testes) só para leitura (`classificarGh`), num repositório explícito da sessão, com a conexão do Bayeux em
 * `GH_TOKEN` só no ambiente do processo filho (nunca num `hosts.yml`: o gh 2.40+ migraria o token para o Keychain do
 * usuário; o jq com `env` já é recusado), um ambiente mínimo e uma pasta neutra, que não é repositório git, como `cwd`.
 * Falha fechada: o que não dá para conferir é recusado.
 */
@Injectable()
export class GhLeituraService implements OnModuleInit {
  private readonly logger = new Logger('GhLeitura');
  readonly bin: string;
  /** `GH_CONFIG_DIR` da sessão do agente: vazio, sem credencial. */
  readonly configVazia: string;
  /**
   * Pasta privada (0700) do gh do daemon. Cada chamada ganha nela uma pasta nova (`mkdtemp`, 0700, vazia), que é o
   * `GH_CONFIG_DIR` e o `cwd` do gh e é apagada no fim: um `config.yml` plantado (`http_unix_socket`, pager...) numa
   * pasta compartilhada capturaria o token.
   */
  readonly configDoDaemon: string;

  constructor(
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
    private readonly github: GithubService,
    private readonly adaptador: HttpAdapterHost,
  ) {
    this.bin = join(opcoes.dirBase, 'bin', 'gh');
    this.configVazia = join(opcoes.dirBase, 'gh-vazio');
    this.configDoDaemon = join(opcoes.dirBase, 'gh-daemon');
  }

  async onModuleInit(): Promise<void> {
    await instalarScriptGh(this.opcoes.dirBase);
    await mkdir(this.configVazia, { recursive: true, mode: 0o700 });
    await chmod(this.configVazia, 0o700);
    // A pasta do gh do daemon nunca é um link (ele levaria as chamadas e a limpeza para outro lugar): refeita.
    const atual = await lstat(this.configDoDaemon).catch(() => null);
    if (atual && !atual.isDirectory()) await unlink(this.configDoDaemon);
    if (!(await this.pastaDoDaemonSegura())) {
      this.logger.warn('A pasta do gh do daemon não é uma pasta própria: o gh do agente fica recusado.');
      return;
    }
    // Pastas de chamadas que sobraram (o daemon caiu no meio de uma chamada). Só dentro da pasta conferida.
    for (const nome of await readdir(this.configDoDaemon)) {
      if (nome.startsWith(PREFIXO_CHAMADA)) await rm(join(this.configDoDaemon, nome), { recursive: true, force: true });
    }
  }

  /**
   * Cria (se falta) e confere a pasta do gh do daemon: uma pasta de verdade (`lstat`, não um link), do usuário do
   * daemon (POSIX), com permissão 0700.
   */
  private async pastaDoDaemonSegura(): Promise<boolean> {
    let info = await lstat(this.configDoDaemon).catch(() => null);
    if (!info) {
      await mkdir(this.configDoDaemon, { mode: 0o700 }).catch(() => undefined);
      info = await lstat(this.configDoDaemon).catch(() => null);
    }
    if (!info || info.isSymbolicLink() || !info.isDirectory()) return false;
    if (typeof process.getuid === 'function' && info.uid !== process.getuid()) return false;
    await chmod(this.configDoDaemon, 0o700);
    return true;
  }

  /** Endereço do daemon (127.0.0.1 e a porta em que escuta); sem escutar ainda, um que não responde. */
  private url(): string {
    const servidor = this.adaptador.httpAdapter?.getHttpServer() as { address?: () => AddressInfo | string | null } | undefined;
    const endereco = servidor?.address?.();
    const porta = endereco && typeof endereco === 'object' ? endereco.port : 0;
    return `http://127.0.0.1:${porta}`;
  }

  /** Opções `ghLeitura` da sessão com o token dela. */
  paraSessao(token: string): NonNullable<OpcoesSessao['ghLeitura']> {
    return { bin: this.bin, configVazia: this.configVazia, url: this.url(), token, configDoDaemon: this.configDoDaemon, tokenDoDaemon: join(this.opcoes.dirBase, 'daemon.json') };
  }

  async rodar(sessao: SessaoGh, argv: string[], cwd: string): Promise<RespostaGhAgente> {
    const c = classificarGh(argv);
    if (!c.leitura) return recusa(c.motivo);
    // Depois de `--`, o `-R` que o daemon acrescenta viraria um argumento posicional.
    if (argv.includes('--')) return recusa('"--" não é aceito no gh do agente.');
    // O cwd do agente precisa estar numa pasta da tarefa; é ele que escolhe o repositório quando o comando não cita um.
    const pasta = caminhoReal(cwd);
    if (!sessao.pastas.some((p) => dentro(pasta, p))) return recusa(`A pasta ${cwd} não é da tarefa: rode o gh no worktree da tarefa.`);
    let repo = c.repo;
    if (repo) {
      if (!sessao.repos.some((r) => mesmo(r, repo!))) return recusa(`O repositório ${repo} não é desta tarefa (${sessao.repos.join(', ') || 'nenhum'}).`);
    } else {
      // O repositório da pasta segundo o banco, nunca o remote do worktree (que o agente controla).
      const dono = Object.keys(sessao.repoPorPasta)
        .filter((p) => dentro(pasta, p))
        .sort((a, b) => b.length - a.length)[0];
      repo = dono ? sessao.repoPorPasta[dono]! : null;
      if (!repo) return recusa('Não dá para saber o repositório desta pasta: use -R dono/repo.');
    }
    const final = c.repo ? argv : this.comRepo(argv, repo);
    if (!final) return recusa('Não dá para pôr o repositório no comando: use -R dono/repo ou repos/dono/repo.');
    // Confere de novo o comando que vai rodar: o mesmo repositório, e de leitura.
    const conferido = classificarGh(final);
    if (!conferido.leitura || !conferido.repo || !mesmo(conferido.repo, repo)) return recusa('O comando não passou na conferência final.');

    const token = await this.github.token();
    if (!token) return recusa('Conecte o GitHub nas Configurações do Bayeux.');
    // Pasta nova por chamada, conferida vazia, com o `config.yml` do daemon (escrito com `wx`: um arquivo plantado faz
    // recusar), apagada no fim (também com erro ou tempo).
    if (!(await this.pastaDoDaemonSegura())) return recusa('A pasta do gh do daemon não é segura (link ou de outro usuário).');
    const chamada = await mkdtemp(join(this.configDoDaemon, PREFIXO_CHAMADA));
    try {
      await chmod(chamada, 0o700);
      if ((await readdir(chamada)).length > 0) return recusa('A pasta do gh do daemon não está vazia.');
      try {
        await writeFile(join(chamada, 'config.yml'), CONFIG_GH_DA_CHAMADA, { mode: 0o600, flag: 'wx' });
      } catch {
        return recusa('A pasta do gh do daemon foi mexida durante a chamada.');
      }
      return await this.executar(final, token, chamada);
    } finally {
      await rm(chamada, { recursive: true, force: true });
    }
  }

  /**
   * O argv com o repositório explícito: `-R` (pr, issue, run) ou o posicional (`repo view`) logo depois do subcomando
   * (no fim, seria engolido como valor de uma flag: `pr view -q -R x`), ou o caminho do `api`.
   */
  private comRepo(argv: string[], repo: string): string[] | null {
    const [grupo] = argv;
    if (grupo === 'api') {
      const marcador = /^\/?repos\/\{owner\}\/\{repo\}(?=$|[/?#])/;
      const i = argv.findIndex((a, n) => n > 0 && marcador.test(a));
      const novo = argv.map((a, n) => (n === i ? a.replace(marcador, `repos/${repo}`) : a));
      // Outro `{owner}`, `{repo}` ou `{branch}` (num campo, por exemplo) o gh deduziria do cwd: recusa.
      if (novo.some((a) => /\{(owner|repo|branch)\}/.test(a))) return null;
      return novo;
    }
    // Sem repositório no comando, o classificador só aceita o subcomando logo depois do grupo.
    const [, sub, ...resto] = argv;
    if (sub === undefined || sub.startsWith('-')) return null;
    if (grupo === 'repo') return [grupo, sub, repo, ...resto];
    if (grupo && COM_REPO.has(grupo)) return [grupo, sub, '-R', repo, ...resto];
    return null;
  }

  /**
   * Roda o gh sem shell, com ambiente mínimo (nenhum `GH_*` herdado; o token do Bayeux em `GH_TOKEN`), na pasta da
   * chamada como `GH_CONFIG_DIR` e `cwd` (com `GIT_DIR` inexistente nela e o teto do git na pasta do daemon: o gh nunca
   * acha um repositório), com tempo e saída limitados.
   */
  private executar(argv: string[], token: string, pasta: string): Promise<RespostaGhAgente> {
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH ?? process.env.Path ?? '',
      HOME: process.env.HOME ?? homedir(),
      GH_TOKEN: token,
      GH_CONFIG_DIR: pasta,
      GIT_DIR: join(pasta, 'sem-repositorio'),
      GIT_CEILING_DIRECTORIES: this.configDoDaemon,
      GH_PROMPT_DISABLED: '1',
      // Sem pager, navegador nem editor, qualquer que seja a configuração.
      GH_PAGER: '',
      PAGER: 'cat',
      GH_BROWSER: '',
      BROWSER: '',
      GH_EDITOR: '',
      EDITOR: '',
      NO_COLOR: '1',
      GH_NO_UPDATE_NOTIFIER: '1',
      // Sem o SystemRoot, a rede não funciona no Windows.
      ...(process.platform === 'win32' && process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    };
    const programa = process.env.BAYEUX_GH_REAL?.trim() || 'gh';
    return new Promise((ok) => {
      execFile(
        programa,
        argv,
        { cwd: pasta, env, timeout: TEMPO_MS, maxBuffer: MAX_SAIDA, windowsHide: true, encoding: 'utf8' },
        (erro, saida, stderr) => {
          if (!erro) return ok({ saida, erro: stderr, codigo: 0 });
          const e = erro as NodeJS.ErrnoException & { code?: number | string; killed?: boolean };
          if (e.code === 'ENOENT') return ok({ saida: '', erro: 'O gh não está instalado na máquina do Bayeux.\n', codigo: 1 });
          if (e.killed || e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            this.logger.warn(`gh interrompido: ${e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'saída grande demais' : 'tempo esgotado'}.`);
            return ok({ saida: '', erro: 'O gh passou do tempo (60 s) ou da saída (5 MB): use filtros (--limit, --json).\n', codigo: 1 });
          }
          ok({ saida, erro: stderr, codigo: typeof e.code === 'number' ? e.code : 1 });
        },
      );
    });
  }
}
