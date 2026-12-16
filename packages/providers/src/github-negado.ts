import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';

/**
 * Commit, push e PR são sempre do Bayeux (v0.14, D-026): o agente tem negados, sem pergunta de permissão, o
 * `git push`, o `gh` que escreve no GitHub (PR, issue, board e `gh api` com método de escrita ou `mutation`) e, em
 * tarefa com processo, `git commit`, `git worktree add` e branch nova (`git checkout -b`, `git switch -c`).
 */
export const MSG_GITHUB_NEGADO =
  'Push, PR e mudanças no GitHub são do Bayeux, depois da aprovação do usuário: use entregar_para_revisao, mover_coluna ou atualizar_campos_issue.';

/**
 * A credencial do GitHub não fica com o agente (v0.15): ler a pasta do gh do usuário (`~/.config/gh`), o Keychain
 * (`security`), `gh auth token` ou a pasta do gh do daemon é negado.
 */
export const MSG_CREDENCIAL_NEGADA =
  'A credencial do GitHub não fica com o agente: o gh dele lê PRs e issues pela conexão do Bayeux.';

/** Regras da negação: `comProcesso` (v0.14) e as pastas com credencial que o agente nunca lê (v0.15). */
export interface RegrasGithub {
  comProcesso: boolean;
  /** Pastas e arquivos protegidos além das do gh do usuário (a pasta do gh do daemon e o `daemon.json`). */
  protegidos?: string[];
}

/** Ferramentas de terminal (o comando vem em `command`). */
const TERMINAL = new Set(['Bash', 'PowerShell']);

interface Palavra {
  texto: string;
  /** Veio (em parte) entre aspas: argumento, nunca um comando por si. */
  citada: boolean;
  /** Primeira palavra de um trecho que recebe a saída de outro por `|` (a entrada do comando vem do pipe). */
  aposPipe?: boolean;
  /**
   * Tem uma substituição (`$(...)`, crase, `<(...)`, `>(...)`): o que ela devolve não dá para ler, então a palavra é
   * opaca. O texto guarda a substituição como foi escrita.
   */
  substituicao?: boolean;
  /** Os comandos de dentro de cada substituição da palavra, conferidos à parte. */
  internos?: string[];
  /** Posição no texto onde começa a primeira parte entre aspas ou substituída (`X="$(pwd)"` ainda é atribuição). */
  literalAte?: number;
}

/** Leitura que passa destes limites (aninhamento, tamanho) é negada: falha fechada. */
const MAX_ANINHAMENTO = 8;
const MAX_TAMANHO = 20_000;
const MAX_SUBSTITUICOES = 64;

/**
 * Lê `comando` a partir de `inicio` até o fim, ou até o `)` ou a crase que fecha a substituição (`fecho`). Trechos
 * separados por `;`, `&`, `|`, nova linha, `(` e `)`, em palavras, com aspas simples, duplas, `$'...'`, `${...}`, `\`,
 * comentários (`#` no começo de uma palavra), heredocs (o corpo é pulado; sem aspas no delimitador, as substituições
 * do corpo são conferidas; sem a linha do delimitador, nega), contas (`((...))`, `$((...))`, `$[...]`: não abrem
 * heredoc nem comentário) e padrões do `case` (pulados até o `)`) tratados. Uma substituição vira uma palavra opaca só
 * (ou parte de uma palavra) no trecho de fora, que continua depois dela; o texto de dentro fica em `internos`.
 * Erro (lançado) quando a leitura não consegue seguir: quem chama nega.
 */
function ler(
  comando: string,
  inicio: number,
  fecho: ')' | '`' | null,
  nivel = 0,
  aritmetica = false,
): { trechos: Palavra[][]; fim: number } {
  if (nivel > MAX_ANINHAMENTO) throw new Error('aninhamento demais');
  const todos: Palavra[][] = [];
  let atual: Palavra[] = [];
  let palavra = '';
  let tem = false;
  let citada = false;
  /** O último caractere lido foi um `<` ou `>` de verdade (sem aspas, sem `\`, fora de substituição). */
  let ultimoRedir = false;
  let substituicao = false;
  let internos: string[] = [];
  let literalAte = Infinity;
  let aspas: '"' | "'" | "$'" | null = null;
  let aposPipe = false;
  let parenteses = 0;
  /** Dentro de `${...}`: `)`, `;` e espaço são texto. */
  let chavesParam = 0;
  /** `case` abertos; com `esperandoPadrao`, o próximo texto é um padrão (até o `)`) ou o `esac`. */
  let casesAbertos = 0;
  let esperandoPadrao = false;
  /** Heredocs abertos na linha atual: o corpo começa na próxima linha. */
  const heredocs: { delim: string; citado: boolean; tabs: boolean; palavra: Palavra }[] = [];
  const fecharPalavra = () => {
    if (tem) {
      const p: Palavra = { texto: palavra, citada };
      if (substituicao) p.substituicao = true;
      if (internos.length) p.internos = internos;
      if (literalAte !== Infinity) p.literalAte = literalAte;
      atual.push(p);
    }
    palavra = '';
    tem = false;
    citada = false;
    substituicao = false;
    internos = [];
    literalAte = Infinity;
  };
  /**
   * `case PALAVRA in` fechado: o que vem depois é padrão. Só abre com `case` como primeira palavra de um comando (a
   * primeira do trecho, sem aspas); `echo case x in` não abre.
   */
  const verificarCase = () => {
    if (aritmetica || atual.length !== 3) return;
    const [a, , c] = atual;
    if (a!.texto === 'case' && !a!.citada && c!.texto === 'in' && !c!.citada) {
      if (aposPipe) atual[0]!.aposPipe = true;
      todos.push(atual);
      atual = [];
      aposPipe = false;
      casesAbertos++;
      esperandoPadrao = true;
    }
  };
  const fecharTrecho = (pipe = false) => {
    fecharPalavra();
    verificarCase();
    if (atual.length) {
      if (aposPipe) atual[0]!.aposPipe = true;
      // `esac` no começo do trecho fecha o `case` (os `;;` de fora dele voltam a ser só separadores).
      if (atual[0]!.texto === 'esac' && !atual[0]!.citada && casesAbertos > 0) casesAbertos--;
      todos.push(atual);
    }
    atual = [];
    aposPipe = pipe;
  };
  const marcar = () => {
    if (literalAte === Infinity) literalAte = palavra.length;
    tem = true;
  };
  /** `case` dentro de uma substituição (em qualquer posição) nega: os padrões e `;;` ali dentro não valem a leitura. */
  const semCase = (bruto: string) => {
    if (/\bcase\b/.test(bruto)) throw new Error('case dentro de substituição');
  };
  const textoInterno = (bruto: string, fechoSub: ')' | '`') => (fechoSub === '`' ? bruto.replace(/\\([$`\\])/g, '$1') : bruto);
  /** Lê a substituição que começa em `de` (depois do `$(`, `<(` ou crase) e devolve onde ela fecha. */
  const substituir = (de: number, abre: string, fechoSub: ')' | '`') => {
    // `$((...))`: conta (não abre heredoc nem comentário).
    const { trechos: lidos, fim } = ler(comando, de, fechoSub, nivel + 1, abre === '$(' && comando[de] === '(');
    const bruto = comando.slice(de, fim);
    semCase(bruto);
    marcar();
    palavra += abre + bruto + fechoSub;
    substituicao = true;
    // `$((1+2))` de verdade: só as substituições de dentro da conta rodam.
    if (abre === '$(' && ehConta(bruto)) internos.push(...lidos.flat().flatMap((p) => p.internos ?? []));
    // Dentro da crase, `\``, `\$` e `\\` perdem a barra antes de o comando de dentro ser lido.
    else internos.push(textoInterno(bruto, fechoSub));
    return fim;
  };
  /** Substituições dentro de um trecho de texto (`$[...]`, padrão do `case`, corpo do heredoc), até `ate`. */
  const substituicoesEm = (de: number, ate: (k: number) => boolean, destino: string[]) => {
    let k = de;
    for (; k < comando.length && !ate(k); k++) {
      const ch = comando[k]!;
      if (ch === '\\') k++;
      else if ((ch === '$' && comando[k + 1] === '(') || ch === '`') {
        const de2 = k + (ch === '$' ? 2 : 1);
        const fechoSub = ch === '$' ? ')' : '`';
        const { trechos: lidos, fim } = ler(comando, de2, fechoSub, nivel + 1, ch === '$' && comando[de2] === '(');
        const bruto = comando.slice(de2, fim);
        semCase(bruto);
        if (ch === '$' && ehConta(bruto)) destino.push(...lidos.flat().flatMap((p) => p.internos ?? []));
        else destino.push(textoInterno(bruto, fechoSub));
        k = fim;
      }
    }
    return k;
  };
  /** `<<DELIM` / `<<-'DELIM'`: lê o delimitador a partir de `de` e devolve a posição do último caractere dele. */
  const abrirHeredoc = (de: number, tabs: boolean) => {
    let k = de;
    while (comando[k] === ' ' || comando[k] === '\t') k++;
    let delim = '';
    let citado = false;
    for (; k < comando.length && !/[\s;&|<>()]/.test(comando[k]!); k++) {
      const ch = comando[k]!;
      if (ch === "'" || ch === '"') {
        citado = true;
        const f = comando.indexOf(ch, k + 1);
        const ate = f < 0 ? comando.length : f;
        delim += comando.slice(k + 1, ate);
        k = ate;
      } else if (ch === '\\' && k + 1 < comando.length) {
        citado = true;
        delim += comando[++k];
      } else delim += ch;
    }
    if (!delim) throw new Error('heredoc sem delimitador');
    const p: Palavra = { texto: `<<${delim}`, citada: citado };
    atual.push(p);
    heredocs.push({ delim, citado, tabs, palavra: p });
    return k - 1;
  };
  /**
   * Pula o corpo dos heredocs abertos a partir de `de` (começo de linha); devolve a posição do `\n` que fecha o último.
   * Sem a linha do delimitador, lança (nega). Sem aspas no delimitador, `\` + nova linha junta as linhas, como no bash.
   */
  const pularHeredocs = (de: number) => {
    let k = de;
    for (const h of heredocs.splice(0)) {
      const corpoInicio = k;
      let corpoFim = -1;
      while (k < comando.length) {
        let fimLinha = comando.indexOf('\n', k);
        if (fimLinha < 0) fimLinha = comando.length;
        let linha = comando.slice(k, fimLinha);
        while (!h.citado && /(^|[^\\])(\\\\)*\\$/.test(linha) && fimLinha < comando.length) {
          const prox = comando.indexOf('\n', fimLinha + 1);
          const fimProx = prox < 0 ? comando.length : prox;
          linha = linha.slice(0, -1) + comando.slice(fimLinha + 1, fimProx);
          fimLinha = fimProx;
        }
        if ((h.tabs ? linha.replace(/^\t+/, '') : linha) === h.delim) {
          corpoFim = k;
          k = fimLinha + 1;
          break;
        }
        k = fimLinha + 1;
      }
      if (corpoFim < 0) throw new Error('heredoc sem a linha do delimitador');
      // Corpo sem aspas no delimitador: `$(...)` e crase rodam.
      if (!h.citado) substituicoesEm(corpoInicio, (j) => j >= corpoFim, (h.palavra.internos ??= []));
    }
    return Math.min(k, comando.length) - 1;
  };
  /** Padrão do `case` a partir de `de` (`a|b)`, `(x)`, `*.ts)`): devolve a posição do `)` que o fecha. */
  const pularPadrao = (de: number) => {
    let k = de;
    if (comando[k] === '(') k++;
    let q: string | null = null;
    for (; k < comando.length; k++) {
      const ch = comando[k]!;
      // Substituição no padrão, entre aspas ou não, nega.
      if (ch === '`' || ((ch === '$' || ch === '<' || ch === '>') && comando[k + 1] === '(')) throw new Error('padrão do case com substituição');
      if (q) {
        if (ch === q) q = null;
        else if (ch === '\\' && q === '"') k++;
      } else if (ch === "'" || ch === '"') q = ch;
      else if (ch === '\\') k++;
      else if ((ch === '$' && (comando[k + 1] === '(' || comando[k + 1] === '{')) || ch === '`') throw new Error('padrão do case com substituição');
      else if (ch === ')') return k;
      // Espaço ou `#` fora de aspas no padrão nega (`a b)`, `a #)`): a leitura não tenta seguir.
      else if (/\s/.test(ch) || ch === '#') throw new Error('padrão do case com espaço ou #');
      else if (ch === ';' || ch === '&') break;
    }
    throw new Error('padrão do case sem )');
  };
  let i = inicio;
  for (; i < comando.length; i++) {
    const c = comando[i]!;
    const aposRedir = ultimoRedir;
    ultimoRedir = false;
    // A crase de fora fecha na próxima crase sem barra, entre aspas ou não.
    if (fecho === '`' && c === '`') break;
    if (aspas === "'") {
      if (c === "'") aspas = null;
      else palavra += c;
      continue;
    }
    if (aspas === "$'") {
      if (c === "'") aspas = null;
      else if (c === '\\' && i + 1 < comando.length) palavra += c + comando[++i];
      else palavra += c;
      continue;
    }
    if (aspas === '"') {
      if (c === '"') aspas = null;
      else if (c === '\\' && i + 1 < comando.length) palavra += comando[++i];
      else if (c === '$' && comando[i + 1] === '(') i = substituir(i + 2, '$(', ')');
      else if (c === '`') i = substituir(i + 1, '`', '`');
      else palavra += c;
      continue;
    }
    if (chavesParam > 0 && c === '}') {
      chavesParam--;
      palavra += c;
      continue;
    }
    if (chavesParam > 0 && /[\s;&|()<>]/.test(c) && c !== '\n') {
      palavra += c;
      continue;
    }
    if (!tem) verificarCase();
    if (esperandoPadrao && !tem) {
      if (/\s/.test(c)) continue;
      if (c === '#') {
        while (i + 1 < comando.length && comando[i + 1] !== '\n') i++;
        continue;
      }
      esperandoPadrao = false;
      if (comando.startsWith('esac', i) && /^[\s;&|)]?$/.test(comando[i + 4] ?? '')) {
        // O `esac` vira um trecho próprio (pulado como palavra-chave).
        casesAbertos--;
        atual.push({ texto: 'esac', citada: false });
        i += 3;
        continue;
      }
      i = pularPadrao(i);
      continue;
    }
    if (fecho === ')' && c === ')' && parenteses === 0) break;
    if (c === '#' && !tem && !aritmetica) {
      // Comentário até o fim da linha (na crase de fora, até a crase que fecha).
      while (i + 1 < comando.length && comando[i + 1] !== '\n' && !(fecho === '`' && comando[i + 1] === '`')) i++;
    } else if (c === '"' || c === "'") {
      marcar();
      aspas = c;
      citada = true;
    } else if (c === '$' && comando[i + 1] === "'") {
      // `$'\x67h'`: texto com escapes; o `$` fica no texto (programa assim é negado).
      marcar();
      palavra += '$';
      aspas = "$'";
      citada = true;
      i++;
    } else if (c === '$' && comando[i + 1] === '{') {
      palavra += '${';
      tem = true;
      chavesParam++;
      i++;
    } else if (c === '$' && comando[i + 1] === '[') {
      // `$[1<<2]`: conta antiga; só as substituições de dentro rodam.
      let profundidade = 0;
      const fim = substituicoesEm(i + 2, (k) => {
        if (comando[k] === '[') profundidade++;
        else if (comando[k] === ']') return profundidade-- === 0;
        return false;
      }, internos);
      palavra += comando.slice(i, fim + 1);
      tem = true;
      i = fim;
    } else if (c === '\\' && i + 1 < comando.length) {
      palavra += comando[++i];
      tem = true;
    } else if (c === '$' && comando[i + 1] === '(') {
      i = substituir(i + 2, '$(', ')');
    } else if (c === '`') {
      i = substituir(i + 1, '`', '`');
    } else if ((c === '<' || c === '>') && comando[i + 1] === '(' && !aritmetica) {
      i = substituir(i + 2, `${c}(`, ')');
    } else if (c === '<' && comando.startsWith('<<<', i)) {
      palavra += '<<<';
      tem = true;
      i += 2;
    } else if (c === '<' && comando[i + 1] === '<' && !aritmetica) {
      fecharPalavra();
      const tabs = comando[i + 2] === '-';
      i = abrirHeredoc(i + (tabs ? 3 : 2), tabs);
    } else if (c === '&' && aposRedir) {
      // `2>&1`, `>&2`, `3>&-`: logo depois de um `<`/`>` de verdade, o `&` é sempre parte do redirecionamento (em
      // `echo '>'&gh pr create` ou `echo \>&gh`, separa comandos). O destino é um número, `-` ou a palavra seguinte;
      // outra coisa colada (`x=1>&gh pr create`) nega.
      if (i + 1 < comando.length && !/[0-9\s-]/.test(comando[i + 1]!)) throw new Error('redirecionamento com & para palavra colada');
      palavra += c;
      tem = true;
    } else if (c === '&' && !tem && comando[i + 1] === '>') {
      // `&>arquivo`.
      palavra += c;
      tem = true;
    } else if (c === '|' && comando[i + 1] === '|') {
      fecharTrecho();
      i++;
    } else if (c === '|') {
      // `a | b` (e `a |& b`): o trecho seguinte lê a saída de `a`.
      if (comando[i + 1] === '&') i++;
      fecharTrecho(true);
    } else if (/[{}]/.test(c) && (tem || !/[\s;&|)]/.test(comando[i + 1] ?? ' '))) {
      // `{`/`}` só separam como grupo (`{ cmd; }`); no meio de uma palavra (`-I{}`, `{}`) são texto.
      palavra += c;
      tem = true;
    } else if (c === '(' && comando[i + 1] === '(' && !tem && !aritmetica) {
      // `(( x = 1 << 2 ))`: conta (só as substituições de dentro rodam). Se não fechar com `))`, são dois `(`.
      const r = ler(comando, i + 2, ')', nivel + 1, true);
      if (comando[r.fim + 1] === ')') {
        fecharTrecho();
        const dentro = r.trechos.flat().flatMap((p) => p.internos ?? []);
        todos.push([{ texto: ':', citada: false, internos: dentro }]);
        i = r.fim + 1;
      } else {
        parenteses++;
        fecharTrecho();
      }
    } else if (c === '(') {
      parenteses++;
      fecharTrecho();
    } else if (c === ')') {
      if (parenteses > 0) parenteses--;
      fecharTrecho();
    } else if (c === '\n') {
      fecharTrecho();
      if (heredocs.length) i = pularHeredocs(i + 1);
    } else if (c === ';' && casesAbertos > 0 && (comando[i + 1] === ';' || comando[i + 1] === '&')) {
      // `;;`, `;&`, `;;&`: fim do ramo do `case`; vem outro padrão ou o `esac`.
      i++;
      if (comando[i] === ';' && comando[i + 1] === '&') i++;
      fecharTrecho();
      esperandoPadrao = true;
    } else if (/[;&{}]/.test(c)) {
      fecharTrecho();
    } else if (/\s/.test(c)) {
      fecharPalavra();
    } else {
      palavra += c;
      tem = true;
      if (c === '<' || c === '>') ultimoRedir = true;
    }
  }
  fecharTrecho();
  if (heredocs.length) throw new Error('heredoc sem corpo');
  return { trechos: todos, fim: i };
}

function trechos(comando: string, aritmetica = false): Palavra[][] {
  return ler(comando, 0, null, 0, aritmetica).trechos;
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
  builtin: new Set([]),
  time: new Set(['-f', '-o', '--format', '--output']),
  // `-i`, `-e` e `-l` do xargs só levam valor colado (`-i{}`): a palavra seguinte já é o comando.
  xargs: new Set(['-I', '-n', '-P', '-L', '-s', '-d', '-E', '-a', '--arg-file', '--delimiter', '--max-args', '--max-procs']),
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
/**
 * `git -c chave=valor` (e `--config-env`): só chaves da lista de seguras (cor, formato, autor). O resto pode rodar
 * programa (`core.pager`, `core.fsmonitor`, `core.sshCommand`, `diff.*.textconv`...) ou mudar o push (alias, `url.*`).
 */
function chaveSegura(chave: string, valor: string | null): boolean {
  const k = chave.toLowerCase();
  if (/^color\./.test(k) || /^log\./.test(k)) return true;
  if (['core.quotepath', 'user.name', 'user.email', 'safe.directory'].includes(k)) return true;
  if (/^diff\./.test(k)) return k !== 'diff.external' && !/\.(textconv|command)$/.test(k);
  if (/^pager\./.test(k)) return valor === 'false';
  return false;
}
/** Chave simples de `git config <chave>` (ler um valor). */
const CHAVE_DE_CONFIG = /^[A-Za-z0-9-]+(\.[^=\s]+)+$/;
/**
 * Subcomandos do git que o agente pode usar (lista de permitidos: um alias, ou um subcomando que não está aqui,
 * é negado). `commit`, branch nova e `worktree add` só sem processo; `branch` e `tag` só para listar.
 */
const GIT_PERMITIDOS = new Set([
  'status', 'diff', 'log', 'show', 'add', 'restore', 'reset', 'stash', 'branch', 'rev-parse', 'ls-files', 'ls-tree',
  'grep', 'blame', 'fetch', 'merge-base', 'cat-file', 'describe', 'tag', 'checkout', 'switch', 'commit', 'config',
  'worktree', 'rm', 'mv', 'rev-list', 'show-ref', 'shortlog', 'reflog', 'remote', 'help', 'version', 'diff-tree',
  'name-rev', 'for-each-ref', 'check-ignore', 'var',
]);
/** Opções do `git config` que só leem (`--get*`, `--list`) e as que só mudam o formato da saída. */
const CONFIG_LEITURA = /^(--get(-all|-regexp|-urlmatch|-color|-colorbool)?|--list|-l|--show-origin|--show-scope|--name-only|--null|-z|--type(=.*)?|--bool|--int|--path|--default(=.*)?|--includes|--no-includes)$/;
/** Ações do `gh` só de leitura (`gh <grupo> <ação>`); o resto é negado. */
const GH_LEITURA = new Set(['view', 'list', 'status', 'diff', 'checks']);
const OPCOES_GH_API_COM_VALOR = new Set(['-X', '--method', '-f', '-F', '--field', '--raw-field', '-H', '--header', '-q', '--jq', '-t', '--template', '--input', '--hostname', '--cache', '-p', '--preview']);

interface Contexto {
  comProcesso: boolean;
  profundidade: number;
  /** O comando chega pelo `xargs`: a palavra que falta vem da entrada. */
  viaXargs: boolean;
  /** Texto que o `xargs -I` troca pela entrada (`{}` no `find -exec`). */
  troca?: string;
  /**
   * Releitura de cautela (o texto depois de cada `$(` ou crase, lido como comando): só soma negações dos programas
   * conhecidos; palavra estranha no lugar do programa não nega, porque o corte cai no meio de aspas e substituições.
   */
  relaxado?: boolean;
  /** O comando inteiro (o graphql só passa com a consulta escrita por extenso nele). */
  bruto: string;
}

/** Palavra com uma substituição (`$(...)`, crase, `<(...)`): o que ela vira só se sabe ao rodar. */
const opaca = (texto: string) => /\$\(|`|[<>]\(/.test(texto);
/** Palavra que o xargs (ou o `find -exec`) troca pela entrada. */
const vemDeFora = (texto: string, ctx: Contexto) => /[{}%]/.test(texto) || (!!ctx.troca && texto.includes(ctx.troca));

/** `git ...` a partir da palavra depois de `git`: escreve no GitHub (ou, com processo, faz o que é do Bayeux)? */
function gitNegado(resto: string[], ctx: Contexto): boolean {
  let i = 0;
  while (i < resto.length && resto[i]!.startsWith('-')) {
    const opcao = resto[i]!;
    const valor = GIT_COM_VALOR.has(opcao) ? (resto[i + 1] ?? '') : opcao.includes('=') ? opcao.slice(opcao.indexOf('=') + 1) : '';
    // `git -c alias.p=push p`, `-c core.pager=...`: só chaves seguras (o valor de `--config-env` vem do ambiente).
    if (opcao === '-c') {
      const igual = valor.indexOf('=');
      if (!chaveSegura(igual < 0 ? valor : valor.slice(0, igual), igual < 0 ? 'true' : valor.slice(igual + 1))) return true;
    }
    if ((opcao === '--config-env' || opcao.startsWith('--config-env=')) && !chaveSegura(valor.split('=')[0] ?? '', null)) return true;
    i += GIT_COM_VALOR.has(opcao) ? 2 : 1;
  }
  const sub = resto[i];
  const args = resto.slice(i + 1);
  // `echo push | xargs git`: o subcomando vem da entrada.
  if (ctx.viaXargs && (sub === undefined || vemDeFora(sub, ctx))) return true;
  if (sub === undefined) return false;
  if (!GIT_PERMITIDOS.has(sub)) return true;
  // Opções que rodam programa: diff externo, textconv, pager para arquivos, upload-pack do fetch, navegador do help.
  if (args.some((a) => /^--(ext-diff|textconv|upload-pack|open-files-in-pager)(=|$)/.test(a))) return true;
  if (sub === 'fetch' && args.some((a) => a === '-u' || /^-[A-Za-z]*u/.test(a))) return true;
  if (sub === 'grep' && args.some((a) => /^-[A-Za-z]*O/.test(a))) return true;
  if (sub === 'help' && args.some((a) => a === '-w' || a === '--web' || /^-[A-Za-z]*w/.test(a))) return true;
  const posicionais = args.filter((a) => !a.startsWith('-'));
  if (sub === 'config') return configNegado(args);
  if (sub === 'remote') return !(args.length === 0 || (args.length === 1 && (args[0] === '-v' || args[0] === '--verbose')) || ['get-url', 'show'].includes(posicionais[0] ?? ''));
  if (sub === 'tag') return posicionais.length > 0 && !args.some((a) => a === '-l' || a === '--list' || a === '--contains' || a === '--points-at');
  if (sub === 'branch') {
    if (!ctx.comProcesso) return false;
    const muda = args.some((a) => /^-[A-Za-z]*[mMdDcCu]/.test(a) || /^--(move|delete|copy|set-upstream-to|unset-upstream|edit-description|force)/.test(a));
    return muda || (posicionais.length > 0 && !args.some((a) => a === '-l' || a === '--list' || /^--(contains|merged|no-merged|points-at)/.test(a)));
  }
  if (!ctx.comProcesso) return false;
  if (sub === 'commit') return true;
  if (sub === 'worktree') return posicionais[0] === 'add';
  if (sub === 'checkout') return args.some((a) => a === '-b' || a === '-B' || /^-[A-Za-z]*[bB]/.test(a) || a === '--orphan');
  if (sub === 'switch') return args.some((a) => a === '-c' || a === '-C' || a === '--create' || a === '--force-create' || a === '--orphan' || /^--(force-)?create=/.test(a));
  return false;
}

/**
 * `git config`: só leitura (`--get*`, `--list`, `get <chave>`, `list` ou uma chave simples sozinha); `edit`, `set`,
 * `unset`, `rename-section`, `remove-section`, `-e`, chave com valor e qualquer outra opção são escrita, negados.
 */
function configNegado(args: string[]): boolean {
  if (args.some((a) => a.startsWith('-') && !CONFIG_LEITURA.test(a))) return true;
  const posicionais = args.filter((a) => !a.startsWith('-'));
  if (['edit', 'set', 'unset', 'rename-section', 'remove-section'].includes(posicionais[0] ?? '')) return true;
  if (posicionais[0] === 'list') return posicionais.length > 1;
  if (posicionais[0] === 'get') return posicionais.length !== 2 || !CHAVE_DE_CONFIG.test(posicionais[1]!);
  if (args.some((a) => /^--get/.test(a) || a === '--list' || a === '-l')) return posicionais.length > 2;
  return posicionais.length !== 1 || !CHAVE_DE_CONFIG.test(posicionais[0]!);
}

/**
 * `gh api ...`: só leitura (GET). Campos sem método viram POST. O graphql só passa com a consulta escrita por
 * extenso no comando (sem `$`, crase, `@arquivo` nem redirecionamento) e sem `mutation`.
 */
function ghApiNegado(args: string[], ctx: Contexto): boolean {
  // Uma substituição (ou a entrada do xargs) pode trazer `-f`, `-X POST` ou `--input`: não dá para saber o método.
  if (ctx.viaXargs || args.some(opaca)) return true;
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
  // Grupo ou ação vindos de uma substituição, de variável ou da entrada do xargs: não dá para saber o que roda.
  const naoLiteral = (a: string | undefined) => a !== undefined && (opaca(a) || a.startsWith('$') || (ctx.viaXargs && vemDeFora(a, ctx)));
  if (grupo === 'api') return ghApiNegado(depois, ctx);
  if (grupo === 'search' || grupo === 'help' || grupo === 'version' || grupo === 'status') return false;
  if (naoLiteral(grupo)) return true;
  if (depois.includes('--help') || depois.includes('-h')) return false;
  // `gh auth status --show-token` (ou `-t`) mostra a credencial.
  if (grupo === 'auth' && depois.some((a) => a === '--show-token' || a.startsWith('--show-token=') || /^-[A-Za-z]*t/.test(a))) return true;
  const acao = depois.find((a) => !a.startsWith('-'));
  return !acao || naoLiteral(acao) || !GH_LEITURA.has(acao);
}

/** Opções do shell que levam valor na palavra seguinte. */
const SHELL_COM_VALOR = new Set(['-o', '+o', '-O', '+O', '--rcfile', '--init-file']);

/**
 * Shell sem `-c`: lê o comando da entrada (pipe, `<`, `<<<`, heredoc, `<(...)`, `/dev/stdin`, `/dev/fd/*`, `-s`)? Aí
 * não dá para conferir, negado. Shell rodando um arquivo de script (`bash scripts/x.sh`) passa: a skill de entrega
 * roda os scripts dela. O `git push` de dentro do script esbarra na barreira do push (`barreiraDoPush`); o `gh` que
 * escreve de dentro de um script NÃO é coberto (lacuna conhecida).
 */
function shellPelaEntrada(trecho: Palavra[], args: Palavra[]): boolean {
  let script: Palavra | null = null;
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!;
    if (a.substituicao) return true;
    if (a.texto === '--') {
      script = args[k + 1] ?? null;
      break;
    }
    if (/^[-+]/.test(a.texto)) {
      if (/^-[A-Za-z]*s[A-Za-z]*$/.test(a.texto)) return true;
      if (SHELL_COM_VALOR.has(a.texto)) k++;
      continue;
    }
    if (/^[<>]/.test(a.texto)) return true;
    script = a;
    break;
  }
  if (!script) return trecho[0]!.aposPipe === true;
  // Script de variável (`bash $X`, `. "$X"`): não dá para saber o que roda.
  return script.substituicao === true || script.texto.startsWith('$') || /^(\/dev\/(stdin|fd\/)|\/proc\/self\/fd\/|-$)/.test(script.texto) || /\$\(|`/.test(script.texto);
}

/** `find ... -exec|-execdir|-ok|-okdir <comando> {} ;|+`: o comando é conferido (com `{}` vindo de fora, como no xargs). */
function findNegado(args: Palavra[], ctx: Contexto): boolean {
  for (let k = 0; k < args.length; k++) {
    if (!['-exec', '-execdir', '-ok', '-okdir'].includes(args[k]!.texto)) continue;
    const fim = args.findIndex((a, n) => n > k && (a.texto === ';' || a.texto === '+'));
    const comando = args.slice(k + 1, fim < 0 ? undefined : fim);
    if (trechoNegado(comando, { ...ctx, viaXargs: true, troca: '{}', profundidade: ctx.profundidade + 1 })) return true;
    if (fim < 0) break;
    k = fim;
  }
  return false;
}

/** `watch [opções] <comando>`: o comando (que o watch passa ao `sh -c`, ou roda direto com `-x`) é conferido. */
function watchNegado(args: string[], ctx: Contexto): boolean {
  let k = 0;
  while (k < args.length && args[k]!.startsWith('-')) k += ['-n', '--interval', '-q', '--equexit'].includes(args[k]!) ? 2 : 1;
  return ctx.profundidade > 3 || comandoNegado(args.slice(k).join(' '), { ...ctx, profundidade: ctx.profundidade + 1 });
}

/** Palavras-chave do shell que podem vir antes de um comando no mesmo trecho. */
const PALAVRAS_CHAVE = new Set(['if', 'then', 'elif', 'else', 'fi', 'do', 'done', 'while', 'until', 'esac', '!', '{', '}', 'coproc']);

/** Palavra que começa com um redirecionamento (`2>`, `>>`, `&>`, `<`, `<<<`, `<<EOF`, `>&2`...). */
const REDIRECIONAMENTO = /^[0-9]*(&>>?|>>?|>\||<<<|<<|<>|>&|<&|<)/;
/** Só o operador, sem o alvo colado: o alvo é a palavra seguinte. */
const REDIRECIONAMENTO_SO = /^[0-9]*(&>>?|>>?|>\||<<<|<>|>&|<&|<)$/;

/** Um trecho do comando escreve no GitHub? Olha o programa e os embrulhos (`env`, `xargs`, `sudo -u x`, `sh -c '...'`). */
function trechoNegado(palavras: Palavra[], ctx: Contexto): boolean {
  let i = 0;
  let viaXargs = ctx.viaXargs;
  let troca = ctx.troca;
  // Palavras-chave do shell no começo do trecho (`if gh ...`, `then gh ...`, `! gh ...`): o comando vem depois.
  while (palavras[i] && !palavras[i]!.citada && PALAVRAS_CHAVE.has(palavras[i]!.texto)) i++;
  // `for x in ...`, `case x in`, `function f`: não rodam nada (as substituições delas são conferidas à parte).
  if (palavras[i] && !palavras[i]!.citada && ['for', 'select', 'case', 'function'].includes(palavras[i]!.texto)) return false;
  // `X=$(pwd) cmd`, `X="$(pwd)" cmd`: o nome antes do `=` é literal; a substituição é o valor da variável.
  const ehAtribuicao = (p: Palavra | undefined) => !!p && /^[A-Za-z_][A-Za-z0-9_]*=/.test(p.texto) && p.texto.indexOf('=') < (p.literalAte ?? Infinity);
  const substituida = (p: Palavra | undefined) => !!p && (p.substituicao === true || opaca(p.texto));
  // Atribuições e redirecionamentos antes do programa (`X=1 cmd`, `2>/dev/null cmd`, `>out echo`, `done < f`).
  for (;;) {
    const p = palavras[i];
    if (ehAtribuicao(p)) i++;
    else if (p && !p.citada && REDIRECIONAMENTO.test(p.texto)) i += REDIRECIONAMENTO_SO.test(p.texto) ? 2 : 1;
    else break;
  }
  // Expansão de chaves (`g{i,}t`, `git pu{s,}h`) muda o comando depois da leitura: negada no programa e no git/gh.
  const chaves = (p: Palavra | undefined) => !!p && !p.citada && /\{[^{}]*(,|\.\.)[^{}]*\}/.test(p.texto);
  while (i < palavras.length) {
    // Programa vindo de uma substituição (`$(echo git) push`, `` `echo gh` ``): não dá para saber o que roda.
    if (chaves(palavras[i])) return true;
    // Programa de substituição, de variável (`$G`, `${G}`, `"$G"`), de texto `$'\x67h'`, com glob ou `~`: só nome
    // literal (`[`, `[[` e `:` também).
    const nome = palavras[i]!.texto;
    if (!ctx.relaxado && (substituida(palavras[i]) || (!/^[A-Za-z0-9._/+-]+$/.test(nome) && !['[', '[[', ':'].includes(nome)))) return true;
    // `find -exec {} ...`, `xargs -I X X ...`: o programa vem da entrada.
    if (viaXargs && vemDeFora(palavras[i]!.texto, { ...ctx, troca })) return true;
    const prog = basename(palavras[i]!.texto);
    if ((prog === 'git' || prog === 'gh') && palavras.slice(i + 1).some(chaves)) return true;
    if (prog === 'find') return findNegado(palavras.slice(i + 1), { ...ctx, viaXargs, troca });
    if (prog === 'watch') return watchNegado(palavras.slice(i + 1).map((x) => x.texto), ctx);
    const comValor = EMBRULHOS[prog];
    if (comValor) {
      if (prog === 'xargs') viaXargs = true;
      i++;
      while (i < palavras.length && (palavras[i]!.texto.startsWith('-') || (prog === 'env' && ehAtribuicao(palavras[i])))) {
        const o = palavras[i]!.texto;
        // `env -i` limpa o ambiente (e a barreira do push que o Bayeux põe nele).
        // `xargs -I X`, `-IX`, `-i`, `--replace`: o texto trocado pela entrada.
        if (prog === 'xargs') {
          if (o === '-I') troca = palavras[i + 1]?.texto;
          else if (/^-I./.test(o)) troca = o.slice(2);
          else if (o === '-i' || o === '--replace') troca = '{}';
          else if (/^-i./.test(o) || o.startsWith('--replace=')) troca = o.slice(o.startsWith('-i') ? 2 : 10);
        }
        if (prog === 'env' && (o === '-i' || o === '-' || o === '--ignore-environment' || /^-[a-zA-Z]*i/.test(o))) return true;
        // `env -S 'git push'`: o texto é o comando.
        if (prog === 'env' && (o === '-S' || o === '--split-string' || o.startsWith('--split-string=') || /^-S./.test(o))) {
          const texto = o === '-S' || o === '--split-string' ? (palavras[i + 1]?.texto ?? '') : o.startsWith('--split-string=') ? o.slice(15) : o.slice(2);
          const pulo = o === '-S' || o === '--split-string' ? 2 : 1;
          const resto = palavras.slice(i + pulo).map((x) => x.texto);
          return ctx.profundidade > 3 || comandoNegado([texto, ...resto].join(' '), { ...ctx, viaXargs, troca, profundidade: ctx.profundidade + 1 });
        }
        i += comValor.has(o) ? 2 : 1;
      }
      if (COM_POSICIONAL.has(prog)) i++;
      continue;
    }
    const resto = palavras.slice(i + 1).map((x) => x.texto);
    // `source arquivo` e `. arquivo` rodam o arquivo no shell atual: como `bash arquivo`.
    if (prog === 'source' || prog === '.') return ctx.profundidade > 3 || i + 1 >= palavras.length || shellPelaEntrada(palavras, palavras.slice(i + 1));
    if (SHELLS.has(prog) || prog === 'eval') {
      if (ctx.profundidade > 3) return true;
      if (prog === 'eval') return comandoNegado(resto.join(' '), { ...ctx, viaXargs, profundidade: ctx.profundidade + 1 });
      const k = resto.findIndex((a) => /^-[A-Za-z]*c[A-Za-z]*$/.test(a));
      if (k < 0) return shellPelaEntrada(palavras, palavras.slice(i + 1));
      const texto = resto[k + 1];
      if (viaXargs && (texto === undefined || vemDeFora(texto, { ...ctx, troca }))) return true;
      return comandoNegado(texto ?? '', { ...ctx, viaXargs: false, profundidade: ctx.profundidade + 1 });
    }
    // Keychain do macOS (`security find-generic-password -s gh:github.com -w`): a credencial do gh do usuário.
    if (prog === 'security') return true;
    // Ajudantes de credencial do git (`git-credential-osxkeychain get`): devolvem o token guardado do GitHub.
    if (prog.startsWith('git-credential-')) return true;
    // Ambiente de outro processo (`ps -E`, `ps eww`): o `gh` que o daemon roda leva o token no ambiente.
    if (prog === 'ps' && resto.some((a) => /^-[A-Za-z]*E/.test(a) || /^[A-Za-z]*e[A-Za-z]*$/.test(a))) return true;
    if (prog === 'git') return gitNegado(resto, { ...ctx, viaXargs, troca });
    if (prog === 'gh') return ghNegado(resto, { ...ctx, viaXargs, troca });
    return false;
  }
  return false;
}

function comandoNegado(comando: string, ctx: Contexto, aritmetica = false): boolean {
  const lista = trechos(comando, aritmetica);
  if (lista.some((t) => trechoNegado(t, ctx))) return true;
  // O comando de dentro de cada substituição é conferido como uma lista de comandos própria.
  const dentro = { ...ctx, viaXargs: false, troca: undefined, relaxado: false, profundidade: ctx.profundidade + 1 };
  for (const interno of lista.flat().flatMap((p) => p.internos ?? [])) {
    if (ctx.profundidade > 5) return true;
    if (comandoNegado(interno, dentro)) return true;
  }
  if (ctx.relaxado || ctx.profundidade > 3) return false;
  // Cautela: o texto depois de cada `$(` ou crase também é lido como comando (só soma negações). Um corte que a
  // leitura não consegue seguir lança, e quem chama nega: falha fechada.
  const releitura = { ...ctx, viaXargs: false, troca: undefined, relaxado: true, profundidade: ctx.profundidade + 1 };
  // Depois de `$((`, a releitura começa como conta (`1<<2` não abre heredoc).
  for (const m of comando.matchAll(/\$\(\(?|`/g)) {
    if (comandoNegado(comando.slice(m.index + m[0].length), releitura, m[0] === '$((')) return true;
  }
  return false;
}

/**
 * `$((...))` de verdade: um grupo só (o `(` do começo fecha no fim), sem aspas. Aí é conta: nenhuma palavra roda,
 * só as substituições de dentro (conferidas a rigor). Senão (`$( (cmd) )`), é comando.
 */
function ehConta(interno: string): boolean {
  if (!interno.startsWith('(') || !interno.endsWith(')') || /['"]/.test(interno)) return false;
  let profundidade = 0;
  for (let k = 0; k < interno.length; k++) {
    if (interno[k] === '(') profundidade++;
    else if (interno[k] === ')' && --profundidade === 0) return k === interno.length - 1;
  }
  return false;
}

/**
 * Texto que cita a pasta do gh do usuário, o `hosts.yml` dela, a pasta do gh do daemon ou o `daemon.json` (o token da
 * API do daemon: com ele o agente chamaria qualquer rota, como enviar ao GitHub ou responder a trava).
 */
const CITA_CREDENCIAL = /\.config[\\/]+gh(?![A-Za-z0-9_.-])|\bgh[\\/]+hosts\.ya?ml|gh-daemon|daemon\.json|\/proc\/[^\s'"]*\/environ/i;

/** Pastas com a credencial do gh: a do usuário (Linux, macOS, Windows, `XDG_CONFIG_HOME`, `GH_CONFIG_DIR`) e as da sessão. */
function pastasProtegidas(protegidos: string[] | undefined): string[] {
  const env = process.env;
  return [
    join(homedir(), '.config', 'gh'),
    ...(env.XDG_CONFIG_HOME ? [join(env.XDG_CONFIG_HOME, 'gh')] : []),
    ...(env.APPDATA ? [join(env.APPDATA, 'GitHub CLI')] : []),
    ...(env.GH_CONFIG_DIR ? [env.GH_CONFIG_DIR] : []),
    ...(protegidos ?? []),
  ].map((p) => resolve(p));
}

/** macOS e Windows não diferenciam maiúsculas nos caminhos. */
const normalizar = (p: string) => (process.platform === 'darwin' || process.platform === 'win32' ? p.toLowerCase() : p);

/** Caminho de uma ferramenta de arquivo (`~` e `$HOME` expandidos) dentro de uma pasta protegida? */
function caminhoProtegido(caminho: string, pastas: string[]): boolean {
  const expandido = caminho.replace(/^(~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, homedir());
  if (!isAbsolute(expandido)) return false;
  const alvo = normalizar(resolve(expandido));
  return pastas.some((p) => {
    const pasta = normalizar(p);
    return alvo === pasta || alvo.startsWith(pasta.endsWith(sep) ? pasta : pasta + sep);
  });
}

/**
 * O uso lê (ou mexe n)a credencial do gh: a pasta do gh do usuário ou a do daemon, por uma ferramenta de arquivo
 * (`Read`, `Edit`, `Grep`, `Glob`...) ou citada no comando do terminal. Melhor esforço: um caminho montado no
 * terminal (variável, glob, link) escapa da leitura do texto.
 */
function lerCredencial(ferramenta: string, input: Record<string, unknown>, protegidos: string[] | undefined): boolean {
  const pastas = pastasProtegidas(protegidos);
  if (TERMINAL.has(ferramenta)) {
    const comando = typeof input.command === 'string' ? input.command : '';
    return CITA_CREDENCIAL.test(comando) || pastas.some((p) => normalizar(comando).includes(normalizar(p)));
  }
  const campos = ['file_path', 'path', 'notebook_path', ...(ferramenta === 'Glob' ? ['pattern'] : [])];
  return campos.some((c) => {
    const v = input[c];
    return typeof v === 'string' && (CITA_CREDENCIAL.test(v) || caminhoProtegido(v, pastas));
  });
}

/**
 * Motivo para negar, sem perguntar, o uso de uma ferramenta que lê a credencial do GitHub (v0.15) ou de uma
 * ferramenta de terminal que escreve no GitHub (ou, com processo, faz commit, worktree ou branch nova); `null` se o
 * uso segue as regras de sempre.
 */
export function negarEscritaGithub(ferramenta: string, input: Record<string, unknown>, opts: RegrasGithub): string | null {
  if (lerCredencial(ferramenta, input, opts.protegidos)) return MSG_CREDENCIAL_NEGADA;
  if (!TERMINAL.has(ferramenta) || typeof input.command !== 'string') return null;
  const comando = input.command;
  // Mexer nas variáveis da barreira do push (`GIT_CONFIG_*`) é negado de saída.
  if (/GIT_CONFIG/.test(comando)) return MSG_GITHUB_NEGADO;
  // Falha fechada: comando grande demais, com substituições demais ou que a leitura não consegue seguir é negado.
  if (comando.length > MAX_TAMANHO || (comando.match(/\$\(|`|[<>]\(/g) ?? []).length > MAX_SUBSTITUICOES) return MSG_GITHUB_NEGADO;
  try {
    return comandoNegado(comando, { comProcesso: opts.comProcesso, profundidade: 0, viaXargs: false, bruto: comando }) ? MSG_GITHUB_NEGADO : null;
  } catch {
    return MSG_GITHUB_NEGADO;
  }
}

/** Gancho `PreToolUse` com a negação (vale em todo modo, inclusive "auto" e regras "permitir" das configurações). */
export function ganchoGithub(opts: RegrasGithub | undefined) {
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

/** Regras da negação de uma sessão: as de `negarGithub` mais a pasta do gh do daemon e o token do daemon (`ghLeitura`). */
export function regrasDaSessao(opts: {
  negarGithub?: { comProcesso: boolean };
  ghLeitura?: { configDoDaemon?: string; tokenDoDaemon?: string };
}): RegrasGithub | undefined {
  if (!opts.negarGithub) return undefined;
  const protegidos = [opts.ghLeitura?.configDoDaemon, opts.ghLeitura?.tokenDoDaemon].filter((p): p is string => !!p);
  return { ...opts.negarGithub, ...(protegidos.length ? { protegidos } : {}) };
}

/** Endereços do GitHub que o push do agente nunca alcança (mais o site do GitHub simulado, nos testes). */
function basesDoGithub(env: NodeJS.ProcessEnv): string[] {
  // Melhor esforço: a leitura do comando é a primeira barreira. Formas com usuário na URL
  // (`https://x-access-token@github.com/`, `https://usuario:token@github.com/`) e outros apelidos do host não dá para
  // listar todas: um remoto assim já configurado escapa desta barreira (o `git push` continua negado pela leitura).
  const bases = [
    'https://github.com/',
    'http://github.com/',
    'https://www.github.com/',
    'https://github.com:443/',
    'git@github.com:',
    'ssh://git@github.com/',
    'ssh://git@github.com:22/',
    'ssh://github.com/',
    'git://github.com/',
  ];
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
