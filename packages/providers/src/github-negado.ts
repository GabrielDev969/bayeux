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

/** Programas que só rodam outro comando (o que vem depois é o comando de verdade). */
const EMBRULHOS = new Set(['sudo', 'doas', 'env', 'command', 'exec', 'nohup', 'time', 'xargs', 'nice', 'timeout', 'stdbuf', 'caffeinate']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'fish', 'ksh']);
/** Opções globais do git que levam valor na palavra seguinte. */
const GIT_COM_VALOR = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--exec-path']);
const METODOS_ESCRITA = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
const GH_PR = new Set(['create', 'edit', 'ready', 'merge', 'close', 'comment', 'review', 'reopen', 'lock', 'unlock']);
const GH_ISSUE = new Set(['edit', 'comment', 'close', 'create', 'reopen', 'delete', 'transfer', 'lock', 'unlock', 'pin', 'unpin', 'develop']);
const GH_PROJECT = new Set(['item-add', 'item-edit', 'item-archive', 'item-delete', 'item-create', 'field-create', 'field-delete', 'edit', 'create', 'delete', 'close', 'copy', 'link', 'unlink', 'mark-template']);

/** `git ...` a partir da palavra depois de `git`: escreve no GitHub (ou, com processo, faz o que é do Bayeux)? */
function gitNegado(resto: string[], comProcesso: boolean): boolean {
  let i = 0;
  while (i < resto.length && resto[i]!.startsWith('-')) i += GIT_COM_VALOR.has(resto[i]!) ? 2 : 1;
  const sub = resto[i];
  const args = resto.slice(i + 1);
  if (sub === 'push') return true;
  if (!comProcesso) return false;
  if (sub === 'commit') return true;
  if (sub === 'worktree') return args.find((a) => !a.startsWith('-')) === 'add';
  if (sub === 'checkout') return args.some((a) => a === '-b' || a === '-B' || /^-[A-Za-z]*[bB]/.test(a) || a === '--orphan');
  if (sub === 'switch') return args.some((a) => a === '-c' || a === '-C' || a === '--create' || a === '--force-create' || a === '--orphan' || /^--(force-)?create=/.test(a));
  return false;
}

/** `gh api ...`: método de escrita (dito ou implícito pelos campos), ou `mutation` no graphql. */
function ghApiNegado(args: string[]): boolean {
  let metodo: string | null = null;
  let campos = false;
  let entradaDeArquivo = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '-X' || a === '--method') metodo = (args[i + 1] ?? '').toUpperCase();
    else if (a.startsWith('--method=')) metodo = a.slice('--method='.length).toUpperCase();
    else if (/^-X./.test(a)) metodo = a.slice(2).toUpperCase();
    else if (['-f', '-F', '--field', '--raw-field'].includes(a)) {
      campos = true;
      if ((args[i + 1] ?? '').includes('=@')) entradaDeArquivo = true;
    } else if (a === '--input') entradaDeArquivo = true;
  }
  if (metodo && METODOS_ESCRITA.has(metodo)) return true;
  const rota = args.find((a, i) => !a.startsWith('-') && !['-X', '--method', '-f', '-F', '--field', '--raw-field', '-H', '--header', '-q', '--jq', '-t', '--template', '--input', '--hostname', '--cache', '-p', '--preview'].includes(args[i - 1] ?? ''));
  if (rota === 'graphql') return entradaDeArquivo || args.some((a) => /\bmutation\b/i.test(a));
  // `gh api` com campos e sem método vira POST.
  return !metodo && (campos || entradaDeArquivo);
}

/** `gh ...` a partir da palavra depois de `gh`. */
function ghNegado(resto: string[]): boolean {
  const semGlobais: string[] = [];
  for (let i = 0; i < resto.length; i++) {
    const a = resto[i]!;
    if (a === '-R' || a === '--repo') {
      i++;
      continue;
    }
    if (semGlobais.length === 0 && a.startsWith('-')) continue;
    semGlobais.push(a);
  }
  const grupo = semGlobais[0];
  const acoes = semGlobais.slice(1).filter((a) => !a.startsWith('-'));
  if (grupo === 'pr') return GH_PR.has(acoes[0] ?? '');
  if (grupo === 'issue') return GH_ISSUE.has(acoes[0] ?? '');
  if (grupo === 'project') return GH_PROJECT.has(acoes[0] ?? '');
  if (grupo === 'api') return ghApiNegado(semGlobais.slice(1));
  return false;
}

/** Um trecho do comando escreve no GitHub? Olha o programa e os embrulhos (`env`, `xargs`, `sh -c '...'`). */
function trechoNegado(palavras: Palavra[], comProcesso: boolean, profundidade: number): boolean {
  let i = 0;
  // `NOME=valor` na frente.
  while (i < palavras.length && !palavras[i]!.citada && /^[A-Za-z_][A-Za-z0-9_]*=/.test(palavras[i]!.texto)) i++;
  while (i < palavras.length) {
    const p = palavras[i]!;
    const prog = basename(p.texto);
    if (EMBRULHOS.has(prog)) {
      i++;
      while (i < palavras.length && (palavras[i]!.texto.startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(palavras[i]!.texto) || /^\d+[smhd]?$/.test(palavras[i]!.texto))) i++;
      continue;
    }
    const resto = palavras.slice(i + 1).map((x) => x.texto);
    if (SHELLS.has(prog) || prog === 'eval') {
      // `bash -c '<comando>'` e `eval '<comando>'`: o texto é outro comando.
      if (profundidade > 3) return true;
      const textos = prog === 'eval' ? resto : resto.filter((_, k) => /^-[A-Za-z]*c/.test(resto[k - 1] ?? ''));
      return textos.some((t) => comandoNegado(t, comProcesso, profundidade + 1));
    }
    if (prog === 'git') return gitNegado(resto, comProcesso);
    if (prog === 'gh') return ghNegado(resto);
    return false;
  }
  return false;
}

function comandoNegado(comando: string, comProcesso: boolean, profundidade = 0): boolean {
  return trechos(comando).some((t) => trechoNegado(t, comProcesso, profundidade));
}

/**
 * Motivo para negar, sem perguntar, o uso de uma ferramenta de terminal que escreve no GitHub (ou, com processo,
 * faz commit, worktree ou branch nova); `null` se o uso segue as regras de sempre.
 */
export function negarEscritaGithub(ferramenta: string, input: Record<string, unknown>, opts: { comProcesso: boolean }): string | null {
  if (!TERMINAL.has(ferramenta) || typeof input.command !== 'string') return null;
  return comandoNegado(input.command, opts.comProcesso) ? MSG_GITHUB_NEGADO : null;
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
