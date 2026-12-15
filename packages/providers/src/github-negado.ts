import { basename } from 'node:path';

/**
 * Commit, push e PR são sempre do Bayeux (v0.14, D-026): o agente tem negados, sem pergunta de permissão, o
 * `git push`, o `gh` que escreve no GitHub (PR, issue, board e `gh api` com método de escrita ou `mutation`) e, em
 * tarefa com processo, `git commit`, `git worktree add` e branch nova (`git checkout -b`, `git switch -c`).
 */
export const MSG_GITHUB_NEGADO =
  'Push, PR e mudanças no GitHub são do Bayeux, depois da aprovação do usuário: use entregar_para_revisao, mover_coluna ou atualizar_campos_issue.';

/** Ferramentas de terminal (o comando vem em `command`). */
const TERMINAL = new Set(['Bash', 'PowerShell']);

interface Palavra {
  texto: string;
  /** Veio (em parte) entre aspas: argumento, nunca um comando por si. */
  citada: boolean;
}

/**
 * Trechos do comando (separados por `;`, `&`, `|`, nova linha, `(`, `)` e crase) em palavras, com aspas simples e
 * duplas e `\` tratados. `$(` também abre um trecho novo (substituição de comando).
 */
function trechos(comando: string): Palavra[][] {
  const todos: Palavra[][] = [];
  let atual: Palavra[] = [];
  let palavra = '';
  let tem = false;
  let citada = false;
  let aspas: '"' | "'" | null = null;
  const fecharPalavra = () => {
    if (tem) atual.push({ texto: palavra, citada });
    palavra = '';
    tem = false;
    citada = false;
  };
  const fecharTrecho = () => {
    fecharPalavra();
    if (atual.length) todos.push(atual);
    atual = [];
  };
  for (let i = 0; i < comando.length; i++) {
    const c = comando[i]!;
    if (aspas) {
      if (c === aspas) aspas = null;
      else if (c === '\\' && aspas === '"' && i + 1 < comando.length) palavra += comando[++i];
      else palavra += c;
      continue;
    }
    if (c === '"' || c === "'") {
      aspas = c;
      tem = true;
      citada = true;
    } else if (c === '\\' && i + 1 < comando.length) {
      palavra += comando[++i];
      tem = true;
    } else if (c === '$' && comando[i + 1] === '(') {
      fecharTrecho();
      i++;
    } else if (/[;&|\n()`{}]/.test(c)) {
      fecharTrecho();
    } else if (/\s/.test(c)) {
      fecharPalavra();
    } else {
      palavra += c;
      tem = true;
    }
  }
  fecharTrecho();
  return todos;
}

/**
 * Programas que só rodam outro comando (o que vem depois é o comando de verdade), com as opções de cada um que levam
 * valor na palavra seguinte.
 */
const EMBRULHOS: Record<string, Set<string>> = {
  sudo: new Set(['-u', '-g', '-h', '-p', '-C', '-U', '-r', '-t', '-D', '-T', '--user', '--group', '--host', '--prompt', '--chdir']),
  doas: new Set(['-u', '-C']),
  env: new Set(['-u', '-C', '-S', '--unset', '--chdir', '--split-string']),
  command: new Set([]),
  exec: new Set(['-a']),
  nohup: new Set([]),
  time: new Set(['-f', '-o', '--format', '--output']),
  xargs: new Set(['-I', '-i', '-n', '-P', '-L', '-l', '-s', '-d', '-E', '-e', '-a', '--arg-file', '--delimiter', '--max-args', '--max-procs', '--replace']),
  nice: new Set(['-n', '--adjustment']),
  ionice: new Set(['-c', '-n', '-p', '-t']),
  timeout: new Set(['-s', '-k', '--signal', '--kill-after']),
  stdbuf: new Set(['-i', '-o', '-e', '--input', '--output', '--error']),
  caffeinate: new Set(['-t', '-w']),
  chronic: new Set([]),
  unbuffer: new Set([]),
};
/** Embrulhos com um argumento posicional antes do comando (`timeout 5 git push`). */
const COM_POSICIONAL = new Set(['timeout']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish', 'ksh', 'csh', 'tcsh']);
/** Opções globais do git que levam valor na palavra seguinte. */
const GIT_COM_VALOR = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--exec-path']);
/** Chave de configuração do git que muda para onde (ou o quê) o push vai: alias, reescrita de URL, pushurl. */
const CHAVE_PERIGOSA = /^(alias\.|url\.)|pushurl|insteadof/i;
/** Subcomandos do git que enviam ao remoto por outro caminho. */
const GIT_ENVIA = new Set(['push', 'send-pack', 'http-push']);
/** Ações do `gh` só de leitura (`gh <grupo> <ação>`); o resto é negado. */
const GH_LEITURA = new Set(['view', 'list', 'status', 'diff', 'checks']);
const OPCOES_GH_API_COM_VALOR = new Set(['-X', '--method', '-f', '-F', '--field', '--raw-field', '-H', '--header', '-q', '--jq', '-t', '--template', '--input', '--hostname', '--cache', '-p', '--preview']);

interface Contexto {
  comProcesso: boolean;
  profundidade: number;
  /** O comando chega pelo `xargs`: a palavra que falta vem da entrada. */
  viaXargs: boolean;
  /** O comando inteiro (o graphql só passa com a consulta escrita por extenso nele). */
  bruto: string;
}

/** `git ...` a partir da palavra depois de `git`: escreve no GitHub (ou, com processo, faz o que é do Bayeux)? */
function gitNegado(resto: string[], ctx: Contexto): boolean {
  let i = 0;
  while (i < resto.length && resto[i]!.startsWith('-')) {
    const opcao = resto[i]!;
    const valor = GIT_COM_VALOR.has(opcao) ? (resto[i + 1] ?? '') : opcao.includes('=') ? opcao.slice(opcao.indexOf('=') + 1) : '';
    // `git -c alias.p=push p`, `git -c url.x.pushInsteadOf=...`: muda o que o push faz.
    if ((opcao === '-c' || opcao === '--config-env' || opcao.startsWith('--config-env=')) && CHAVE_PERIGOSA.test(valor.split('=')[0] ?? '')) return true;
    i += GIT_COM_VALOR.has(opcao) ? 2 : 1;
  }
  const sub = resto[i];
  const args = resto.slice(i + 1);
  // `echo push | xargs git`: o subcomando vem da entrada.
  if (ctx.viaXargs && (sub === undefined || /[{}%]/.test(sub))) return true;
  if (sub === undefined) return false;
  if (GIT_ENVIA.has(sub)) return true;
  if (sub === 'subtree' && args.includes('push')) return true;
  if (sub === 'config' && args.some((a) => CHAVE_PERIGOSA.test(a) || a === '-e' || a === '--edit')) return true;
  if (sub === 'remote' && args.includes('set-url') && args.includes('--push')) return true;
  if (!ctx.comProcesso) return false;
  if (sub === 'commit') return true;
  if (sub === 'worktree') return args.find((a) => !a.startsWith('-')) === 'add';
  if (sub === 'checkout') return args.some((a) => a === '-b' || a === '-B' || /^-[A-Za-z]*[bB]/.test(a) || a === '--orphan');
  if (sub === 'switch') return args.some((a) => a === '-c' || a === '-C' || a === '--create' || a === '--force-create' || a === '--orphan' || /^--(force-)?create=/.test(a));
  return false;
}

/**
 * `gh api ...`: só leitura (GET). Campos sem método viram POST. O graphql só passa com a consulta escrita por
 * extenso no comando (sem `$`, crase, `@arquivo` nem redirecionamento) e sem `mutation`.
 */
function ghApiNegado(args: string[], ctx: Contexto): boolean {
  let metodo: string | null = null;
  const campos: string[] = [];
  let entrada = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '-X' || a === '--method') metodo = (args[i + 1] ?? '').toUpperCase();
    else if (a.startsWith('--method=')) metodo = a.slice('--method='.length).toUpperCase();
    else if (/^-X./.test(a)) metodo = a.slice(2).toUpperCase();
    else if (['-f', '-F', '--field', '--raw-field'].includes(a)) campos.push(args[i + 1] ?? '');
    else if (/^--(raw-)?field=/.test(a)) campos.push(a.slice(a.indexOf('=') + 1));
    else if (a === '--input' || a.startsWith('--input=')) entrada = true;
  }
  const rota = args.find((a, i) => !a.startsWith('-') && !OPCOES_GH_API_COM_VALOR.has(args[i - 1] ?? ''));
  if (rota === 'graphql') {
    if (entrada || (metodo && metodo !== 'POST')) return true;
    if (/[$`@<]/.test(ctx.bruto) || /\bmutation\b/i.test(ctx.bruto)) return true;
    const consultas = campos.filter((c) => c.startsWith('query='));
    return consultas.length !== 1 || consultas[0]!.length <= 'query='.length || campos.some((c) => c.includes('=@'));
  }
  if (metodo) return metodo !== 'GET';
  return campos.length > 0 || entrada;
}

/** `gh ...` a partir da palavra depois de `gh`: só as ações de leitura passam (lista de permitidas). */
function ghNegado(resto: string[], ctx: Contexto): boolean {
  const palavras: string[] = [];
  for (let i = 0; i < resto.length; i++) {
    const a = resto[i]!;
    if (a === '-R' || a === '--repo') {
      i++;
      continue;
    }
    palavras.push(a);
  }
  const grupoI = palavras.findIndex((a) => !a.startsWith('-'));
  if (grupoI < 0) return ctx.viaXargs || !palavras.every((a) => ['--version', '--help', '-h'].includes(a));
  const grupo = palavras[grupoI]!;
  const depois = palavras.slice(grupoI + 1);
  if (grupo === 'api') return ghApiNegado(depois, ctx);
  if (grupo === 'search' || grupo === 'help' || grupo === 'version' || grupo === 'status') return false;
  if (depois.includes('--help') || depois.includes('-h')) return false;
  const acao = depois.find((a) => !a.startsWith('-'));
  return !acao || !GH_LEITURA.has(acao);
}

/** Um trecho do comando escreve no GitHub? Olha o programa e os embrulhos (`env`, `xargs`, `sudo -u x`, `sh -c '...'`). */
function trechoNegado(palavras: Palavra[], ctx: Contexto): boolean {
  let i = 0;
  let viaXargs = ctx.viaXargs;
  const ehAtribuicao = (p: Palavra | undefined) => !!p && !p.citada && /^[A-Za-z_][A-Za-z0-9_]*=/.test(p.texto);
  while (ehAtribuicao(palavras[i])) i++;
  while (i < palavras.length) {
    const prog = basename(palavras[i]!.texto);
    const comValor = EMBRULHOS[prog];
    if (comValor) {
      if (prog === 'xargs') viaXargs = true;
      i++;
      while (i < palavras.length && (palavras[i]!.texto.startsWith('-') || (prog === 'env' && ehAtribuicao(palavras[i])))) {
        const o = palavras[i]!.texto;
        // `env -i` limpa o ambiente (e a barreira do push que o Bayeux põe nele).
        if (prog === 'env' && (o === '-i' || o === '-' || o === '--ignore-environment' || /^-[a-zA-Z]*i/.test(o))) return true;
        // `env -S 'git push'`: o texto é o comando.
        if (prog === 'env' && (o === '-S' || o === '--split-string' || o.startsWith('--split-string=') || /^-S./.test(o))) {
          const texto = o === '-S' || o === '--split-string' ? (palavras[i + 1]?.texto ?? '') : o.startsWith('--split-string=') ? o.slice(15) : o.slice(2);
          const pulo = o === '-S' || o === '--split-string' ? 2 : 1;
          const resto = palavras.slice(i + pulo).map((x) => x.texto);
          return ctx.profundidade > 3 || comandoNegado([texto, ...resto].join(' '), { ...ctx, viaXargs, profundidade: ctx.profundidade + 1 });
        }
        i += comValor.has(o) ? 2 : 1;
      }
      if (COM_POSICIONAL.has(prog)) i++;
      continue;
    }
    const resto = palavras.slice(i + 1).map((x) => x.texto);
    if (SHELLS.has(prog) || prog === 'eval') {
      if (ctx.profundidade > 3) return true;
      if (prog === 'eval') return comandoNegado(resto.join(' '), { ...ctx, viaXargs, profundidade: ctx.profundidade + 1 });
      // Shell sem `-c`: lê o comando de um pipe, de `<<<`/heredoc ou de um script, que não dá para conferir.
      const k = resto.findIndex((a) => /^-[A-Za-z]*c[A-Za-z]*$/.test(a));
      if (k < 0) return true;
      return comandoNegado(resto[k + 1] ?? '', { ...ctx, viaXargs: false, profundidade: ctx.profundidade + 1 }) || (viaXargs && resto[k + 1] === undefined);
    }
    if (prog === 'git') return gitNegado(resto, { ...ctx, viaXargs });
    if (prog === 'gh') return ghNegado(resto, { ...ctx, viaXargs });
    return false;
  }
  return false;
}

function comandoNegado(comando: string, ctx: Contexto): boolean {
  if (trechos(comando).some((t) => trechoNegado(t, ctx))) return true;
  if (ctx.profundidade > 3) return false;
  // `$(...)` e crase também rodam entre aspas duplas: confere o que vem depois de cada um como comando (por cautela,
  // mesmo entre aspas simples).
  const interno = { ...ctx, viaXargs: false, profundidade: ctx.profundidade + 1 };
  for (const m of comando.matchAll(/\$\(|`/g)) {
    if (comandoNegado(comando.slice(m.index + m[0].length), interno)) return true;
  }
  return false;
}

/**
 * Motivo para negar, sem perguntar, o uso de uma ferramenta de terminal que escreve no GitHub (ou, com processo,
 * faz commit, worktree ou branch nova); `null` se o uso segue as regras de sempre.
 */
export function negarEscritaGithub(ferramenta: string, input: Record<string, unknown>, opts: { comProcesso: boolean }): string | null {
  if (!TERMINAL.has(ferramenta) || typeof input.command !== 'string') return null;
  const comando = input.command;
  // Mexer nas variáveis da barreira do push (`GIT_CONFIG_*`) é negado de saída.
  if (/GIT_CONFIG/.test(comando)) return MSG_GITHUB_NEGADO;
  return comandoNegado(comando, { comProcesso: opts.comProcesso, profundidade: 0, viaXargs: false, bruto: comando }) ? MSG_GITHUB_NEGADO : null;
}

/** Gancho `PreToolUse` com a negação (vale em todo modo, inclusive "auto" e regras "permitir" das configurações). */
export function ganchoGithub(opts: { comProcesso: boolean } | undefined) {
  if (!opts) return undefined;
  return (entrada: { hook_event_name: string; tool_name?: string; tool_input?: unknown }) => {
    if (entrada.hook_event_name !== 'PreToolUse' || !entrada.tool_name) return Promise.resolve({});
    const input = (typeof entrada.tool_input === 'object' && entrada.tool_input ? entrada.tool_input : {}) as Record<string, unknown>;
    const motivo = negarEscritaGithub(entrada.tool_name, input, opts);
    return Promise.resolve(
      motivo ? { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason: motivo } } : {},
    );
  };
}

/** Endereços do GitHub que o push do agente nunca alcança (mais o site do GitHub simulado, nos testes). */
function basesDoGithub(env: NodeJS.ProcessEnv): string[] {
  const bases = ['https://github.com/', 'http://github.com/', 'git@github.com:', 'ssh://git@github.com/', 'git://github.com/'];
  const web = env.BAYEUX_GITHUB_WEB?.replace(/\/+$/, '');
  if (web) bases.push(`${web}/`);
  return bases;
}

/**
 * Barreira dura do push, independente da leitura do comando: variáveis `GIT_CONFIG_*` para o ambiente da sessão do
 * agente que reescrevem (`url.bayeux-negado://.pushInsteadOf`) todo push para o GitHub num endereço que o git não sabe
 * abrir. Soma-se às `GIT_CONFIG_*` que o ambiente já tiver. Só vai para o processo do agente: o push do Bayeux roda no
 * daemon, com o ambiente dele.
 */
export function barreiraDoPush(env: NodeJS.ProcessEnv): Record<string, string> {
  const inicio = Number.parseInt(env.GIT_CONFIG_COUNT ?? '0', 10) || 0;
  const bases = basesDoGithub(env);
  const vars: Record<string, string> = { GIT_CONFIG_COUNT: String(inicio + bases.length) };
  bases.forEach((base, k) => {
    vars[`GIT_CONFIG_KEY_${inicio + k}`] = 'url.bayeux-negado://.pushInsteadOf';
    vars[`GIT_CONFIG_VALUE_${inicio + k}`] = base;
  });
  return vars;
}
