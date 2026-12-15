import type { RegraPermissao } from '@bayeux/core';
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { regraCobre } from './permissoes.js';

/**
 * Repositórios vizinhos só para leitura (v0.12): um projeto aberto sozinho que é repositório de um workspace
 * pode ler os outros, nunca escrever neles. Eles não entram como diretórios de trabalho (o Claude Code aceitaria
 * comandos de arquivo neles sozinho no modo "aceitar edições"): a leitura vem de regras `Read(//...)`. A garantia
 * de só leitura é o isolamento do sistema (`isolamentoDosVizinhos`); a negação e o gancho daqui são uma camada a
 * mais, com mensagens mais claras, e não a fronteira.
 */

/** Ferramentas que escrevem em arquivo ou rodam comando. */
const QUE_ESCREVEM = new Set(['Bash', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

/** Caminho real; para um arquivo que ainda não existe, o real da pasta mais próxima que existe + o resto. */
export function caminhoReal(caminho: string): string {
  let atual = resolve(caminho);
  const resto: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(atual), ...resto.reverse());
    } catch {
      const pai = dirname(atual);
      if (pai === atual) return resolve(caminho);
      resto.push(basename(atual));
      atual = pai;
    }
  }
}

function dentro(pasta: string, alvo: string): boolean {
  const rel = relative(pasta, alvo);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function expandirCasa(palavra: string): string {
  if (palavra === '~') return homedir();
  if (palavra.startsWith('~/')) return join(homedir(), palavra.slice(2));
  return palavra;
}

/**
 * Palavras de um comando de shell, com aspas simples e duplas e `\` tratados (caminho com espaço vira uma
 * palavra só). Separadores (`;`, `&`, `|`, `<`, `>`, parênteses) e `=` de `opcao=valor` também cortam.
 */
export function palavrasDoComando(comando: string): string[] {
  const palavras: string[] = [];
  let atual = '';
  let tem = false;
  let aspas: '"' | "'" | null = null;
  const fechar = () => {
    if (tem) palavras.push(atual);
    atual = '';
    tem = false;
  };
  for (let i = 0; i < comando.length; i++) {
    const c = comando[i]!;
    if (aspas) {
      if (c === aspas) aspas = null;
      else if (c === '\\' && aspas === '"' && i + 1 < comando.length) atual += comando[++i];
      else atual += c;
      continue;
    }
    if (c === '"' || c === "'") {
      aspas = c;
      tem = true;
    } else if (c === '\\' && i + 1 < comando.length) {
      atual += comando[++i];
      tem = true;
    } else if (/[\s;&|<>()`=]/.test(c)) {
      fechar();
    } else {
      atual += c;
      tem = true;
    }
  }
  fechar();
  return palavras;
}

export interface Vizinhos {
  /** Pastas dos vizinhos (absolutas). */
  pastas: string[];
  /** Pasta onde o agente trabalha: caminhos relativos são lidos a partir dela. */
  cwd: string;
  /** `sandbox.excludedCommands` das camadas de configuração: com algum, todo Bash pergunta. */
  foraDoIsolamento?: string[];
}

/** Vizinho (caminho como foi passado) em que o caminho cai, ou `null`. */
function vizinhoDe(caminho: string, v: Vizinhos): string | null {
  const real = caminhoReal(resolve(v.cwd, expandirCasa(caminho)));
  for (const pasta of v.pastas) {
    if (dentro(caminhoReal(pasta), real) || dentro(resolve(pasta), resolve(v.cwd, expandirCasa(caminho)))) return pasta;
  }
  return null;
}

/**
 * O caminho aparece no comando como caminho inteiro: antes dele, início, espaço, aspas ou separador; depois,
 * `/`, aspas, espaço ou fim (`/ws/api` não casa com `/ws/api-gateway` nem com `/outro/ws/api`).
 */
export function citaComLimite(comando: string, caminho: string): boolean {
  for (let i = comando.indexOf(caminho); i >= 0; i = comando.indexOf(caminho, i + 1)) {
    const antes = comando.slice(0, i);
    const depois = comando[i + caminho.length] ?? '';
    // Antes: nada de caminho grudado (`/outro/ws/api`, `x/ws/api`), a não ser um prefixo de opção (`-C/ws/api`, `--dir=/ws/api`).
    const grudado = /[A-Za-z0-9_.~/-]$/.test(antes) && !/(^|[\s"'=:;&|<>(])(-[A-Za-z]+|--[\w-]+=)$/.test(antes);
    if (!grudado && (depois === '' || /[/\s"';&|<>)]/.test(depois))) return true;
  }
  return false;
}

/** O comando cita algum vizinho (por palavra resolvida ou pelo caminho escrito por extenso)? */
function vizinhoNoComando(comando: string, v: Vizinhos): string | null {
  for (const pasta of v.pastas) {
    for (const forma of new Set([pasta, caminhoReal(pasta)])) if (citaComLimite(comando, forma)) return pasta;
  }
  for (const palavra of palavrasDoComando(comando)) {
    // Só o que pode ser caminho: `/`, `~`, `.` ou `..` (um nome solto fica na pasta de trabalho).
    if (!/[/~]/.test(palavra) && palavra !== '..' && palavra !== '.') continue;
    const achado = vizinhoDe(palavra, v);
    if (achado) return achado;
  }
  return null;
}

/**
 * Motivo para negar o uso (a ferramenta escreve ou roda comando num vizinho), ou `null` se pode seguir para
 * as regras de sempre. `caminhoBloqueado` é o `blockedPath` que o Claude Code informa.
 */
export function negarNoVizinho(ferramenta: string, entrada: Record<string, unknown>, v: Vizinhos | undefined, caminhoBloqueado?: string): string | null {
  if (!v?.pastas.length || !QUE_ESCREVEM.has(ferramenta)) return null;
  const candidatos: string[] = [];
  if (caminhoBloqueado) candidatos.push(caminhoBloqueado);
  for (const chave of ['file_path', 'notebook_path', 'path'] as const) {
    if (typeof entrada[chave] === 'string') candidatos.push(entrada[chave]);
  }
  let achado = candidatos.map((c) => vizinhoDe(c, v)).find(Boolean) ?? null;
  if (!achado && ferramenta === 'Bash' && typeof entrada.command === 'string') achado = vizinhoNoComando(entrada.command, v);
  if (!achado) return null;
  return `${achado} é um repositório vizinho, só para leitura nesta sessão: o agente não escreve nem roda comandos nele.`;
}

/**
 * Construções de shell com que um comando chega a uma pasta sem escrevê-la por extenso: mudar de pasta, variáveis
 * e substituições, crases, curingas e chaves, `..`, e comandos que rodam outro comando ou código passado como texto.
 * Com vizinhos só para leitura, esses comandos sempre perguntam ao usuário (em todo modo).
 */
const INDIRETO: RegExp[] = [
  /(^|[\s;&|(])(cd|pushd|popd|eval|exec|source|xargs|env|nohup|time|sudo|doas)(?=$|[\s;&|)])/,
  /(^|[\s;&|(])\.(?=\s)/,
  /[$`]/,
  /[*?[\]{}]/,
  /(^|[\s/"'=:])\.\.(?=$|[\s/"';&|)])/,
  /(^|[\s;&|(])(\S*\/)?(sh|bash|zsh|dash|fish|ksh|python[\d.]*|node|deno|bun|ruby|perl|php|osascript)\s+(-\S*\s+)*(-[A-Za-z]*[ce][A-Za-z]*|--eval)(?=$|[\s=])/,
  /-exec(dir)?\b/,
];

/** O comando usa alguma construção que pode alcançar um vizinho sem escrevê-lo por extenso? */
export function alcanceIndireto(comando: string): boolean {
  return INDIRETO.some((r) => r.test(comando));
}

/**
 * Decisão do gancho `PreToolUse` com vizinhos só para leitura (vale em todo modo, inclusive "auto"): `deny` para
 * quem escreve ou roda comando num vizinho; `ask` para comando com alcance indireto (o usuário decide); `null` para
 * o resto, que segue as regras de sempre.
 */
export function decisaoDoGancho(
  ferramenta: string,
  entrada: Record<string, unknown>,
  v: Vizinhos | undefined,
): { decisao: 'deny' | 'ask'; motivo: string } | null {
  if (!v?.pastas.length) return null;
  const negar = negarNoVizinho(ferramenta, entrada, v);
  if (negar) return { decisao: 'deny', motivo: negar };
  // Com `excludedCommands` em alguma camada, todo Bash pergunta: o Claude Code pode casar a lista de um jeito que a
  // leitura daqui não pega, e o que casa roda fora do isolamento que protege os vizinhos.
  if (ferramenta === 'Bash' && v.foraDoIsolamento?.length)
    return {
      decisao: 'ask',
      motivo:
        typeof entrada.command === 'string' && rodaForaDoIsolamento(entrada.command, v.foraDoIsolamento)
          ? 'Este comando está em sandbox.excludedCommands das suas configurações e roda fora do isolamento do sistema, que protege os repositórios vizinhos só para leitura: confirme antes.'
          : 'Há sandbox.excludedCommands nas configurações do Claude Code (comandos que rodam fora do isolamento que protege os repositórios vizinhos só para leitura): confirme cada comando.',
    };
  if (ferramenta === 'Bash' && typeof entrada.command === 'string' && alcanceIndireto(entrada.command))
    return {
      decisao: 'ask',
      motivo: 'Há repositórios vizinhos só para leitura nesta sessão e este comando pode chegar a eles de forma indireta: confirme antes.',
    };
  return null;
}

/** Uma regra "permitir sempre" não vale para um comando que cita um vizinho (ele sempre passa pela negação). */
export function citaVizinho(ferramenta: string, entrada: Record<string, unknown>, v: Vizinhos | undefined): boolean {
  if (!v?.pastas.length || ferramenta !== 'Bash' || typeof entrada.command !== 'string') return false;
  return vizinhoNoComando(entrada.command, v) !== null;
}

/** Regras de leitura dos vizinhos (`//` = caminho absoluto no Claude Code) e de negação de escrita neles. */
export function regrasDosVizinhos(pastas: string[]): { allow: string[]; deny: string[] } {
  const absolutas = pastas.flatMap((p) => [...new Set([p, caminhoReal(p)])]).map((p) => `/${p.split(sep).join('/')}/**`);
  return {
    allow: absolutas.map((p) => `Read(${p})`),
    deny: absolutas.flatMap((p) => [`Edit(${p})`, `Write(${p})`, `NotebookEdit(${p})`]),
  };
}

/** Configurações da sessão com as regras dos vizinhos somadas às que já vierem (`permissions.allow`/`deny`). */
export function configuracoesComVizinhos(base: Record<string, unknown> | undefined, pastas: string[] | undefined): Record<string, unknown> | undefined {
  if (!pastas?.length) return base;
  const atual = base ?? {};
  const permissoes = (typeof atual.permissions === 'object' && atual.permissions ? atual.permissions : {}) as Record<string, unknown>;
  const lista = (v: unknown) => (Array.isArray(v) ? (v as unknown[]) : []);
  const { allow, deny } = regrasDosVizinhos(pastas);
  return { ...atual, permissions: { ...permissoes, allow: [...lista(permissoes.allow), ...allow], deny: [...lista(permissoes.deny), ...deny] } };
}

/**
 * Uma regra "permitir sempre" libera este uso sem perguntar? Nunca com caminho bloqueado nem para comando que
 * cita um vizinho só para leitura (`git -C <vizinho> commit` com `Bash(git:*)` lembrado continua negado).
 */
export function regraLembradaLibera(
  regras: RegraPermissao[],
  ferramenta: string,
  entrada: Record<string, unknown>,
  v: Vizinhos | undefined,
  caminhoBloqueado?: string,
): boolean {
  if (caminhoBloqueado || citaVizinho(ferramenta, entrada, v)) return false;
  // Comando com alcance indireto nunca passa por regra lembrada quando há vizinhos: sempre pergunta.
  if (v?.pastas.length && ferramenta === 'Bash' && typeof entrada.command === 'string' && alcanceIndireto(entrada.command)) return false;
  // Com excludedCommands em alguma camada (comandos fora do isolamento), todo Bash pergunta.
  if (v?.pastas.length && ferramenta === 'Bash' && v.foraDoIsolamento?.length) return false;
  return regras.some((r) => regraCobre(r, ferramenta, entrada));
}

/**
 * Isolamento do sistema para a sessão com vizinhos (sandbox do Claude Code: Seatbelt no macOS, bubblewrap no
 * Linux): é ele que garante que nenhum comando escreve num vizinho, por qualquer caminho (script, `make`,
 * interpretador...). A escrita nos vizinhos (caminho dado e real) é negada; nada roda fora do isolamento
 * (`allowUnsandboxedCommands: false`), nenhum comando é liberado só por estar isolado e, sem isolamento disponível,
 * a sessão não começa (`failIfUnavailable`). Sessão sem vizinhos não recebe nada.
 */
export function isolamentoDosVizinhos(pastas: string[] | undefined) {
  if (!pastas?.length) return undefined;
  return {
    enabled: true,
    failIfUnavailable: true,
    autoAllowBashIfSandboxed: false,
    allowUnsandboxedCommands: false,
    // A camada da opção vence a do usuário: um `true` nas configurações dele não enfraquece o isolamento aqui.
    allowAppleEvents: false,
    allowNestedUserNamespaces: false,
    enableWeakerNestedSandbox: false,
    filesystem: { denyWrite: [...new Set(pastas.flatMap((p) => [resolve(p), caminhoReal(p)]))] },
  };
}

/**
 * Arquivo de configurações gerenciadas do Claude Code (política da máquina), por sistema. `BAYEUX_CLAUDE_GERENCIADO`
 * troca o caminho (os testes nunca leem o da máquina).
 */
export function caminhoConfigGerenciada(plataforma: NodeJS.Platform = process.platform): string {
  const trocado = process.env.BAYEUX_CLAUDE_GERENCIADO?.trim();
  if (trocado) return trocado;
  if (plataforma === 'darwin') return '/Library/Application Support/ClaudeCode/managed-settings.json';
  if (plataforma === 'win32') return 'C:\\Program Files\\ClaudeCode\\managed-settings.json';
  return '/etc/claude-code/managed-settings.json';
}

function excluidosDe(arquivo: string): string[] {
  try {
    const c = JSON.parse(readFileSync(arquivo, 'utf8')) as { sandbox?: { excludedCommands?: unknown } };
    const lista = c?.sandbox?.excludedCommands;
    return Array.isArray(lista) ? lista.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * `sandbox.excludedCommands` de todas as camadas de configuração que o Claude Code soma: a do usuário (pasta do
 * Claude Code: `CLAUDE_CONFIG_DIR` ou `~/.claude`), a gerenciada da máquina e as do projeto (`<cwd>/.claude/settings.json`
 * e `settings.local.json`). A sessão não esvazia essa lista; arquivo ausente ou JSON inválido não soma nada.
 */
export function comandosForaDoIsolamento(pastaClaude: string, camadas: { cwd?: string; gerenciado?: string } = {}): string[] {
  const arquivos = [
    join(pastaClaude, 'settings.json'),
    camadas.gerenciado ?? caminhoConfigGerenciada(),
    ...(camadas.cwd ? [join(camadas.cwd, '.claude', 'settings.json'), join(camadas.cwd, '.claude', 'settings.local.json')] : []),
  ];
  return [...new Set(arquivos.flatMap(excluidosDe))];
}

/** `NOME=valor` no começo de um trecho (variável só para o comando), com valor entre aspas ou não. */
const ATRIBUICAO = /^[A-Za-z_][A-Za-z0-9_]*=("[^"]*"|'[^']*'|[^\s"';&|()]*)\s*/;

/**
 * Primeira palavra (o programa) de um trecho do comando, pelo nome do arquivo (`/usr/local/bin/docker` → `docker`),
 * sem agrupamento (`(`, `{`, `!`) nem `NOME=valor` na frente; com ela, o resto do trecho a partir do programa.
 * `null` quando o trecho não dá para ler com segurança (aspas sem fechar, substituição de comando).
 */
function programaDoTrecho(trecho: string): { programa: string; resto: string } | null {
  let t = trecho.trim();
  if (/[`]|\$\(/.test(t)) return null;
  const aspas = t.replace(/\\./g, '').match(/["']/g)?.length ?? 0;
  if (aspas % 2 !== 0) return null;
  for (;;) {
    const antes = t;
    t = t.replace(/^[({!]+\s*/, '');
    t = t.replace(ATRIBUICAO, '');
    if (t === antes) break;
  }
  const primeira = palavrasDoComando(t)[0];
  if (!primeira) return { programa: '', resto: '' };
  const programa = basename(primeira);
  return { programa, resto: `${programa}${t.slice(t.split(/\s+/)[0]!.length)}`.replace(/[)}]+\s*$/, '').trim() };
}

/**
 * Alguma parte do comando (separada por `;`, `&`, `|` ou nova linha) casa com uma entrada de
 * `excludedCommands`? Compara o nome do programa (`FOO=1 docker`, `(docker ...)`, `/usr/local/bin/docker` casam com
 * `docker`) ou o começo do trecho com o comando da entrada (sem `:*`, `*` do fim). Entrada vazia ou só curinga casa
 * com tudo; trecho que não dá para ler com segurança também casa (pergunta).
 */
export function rodaForaDoIsolamento(comando: string, entradas: string[] | undefined): boolean {
  if (!entradas?.length) return false;
  const trechos = comando
    .split(/[;&|\n]+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(programaDoTrecho);
  return entradas.some((entrada) => {
    const base = entrada.trim().replace(/(:\*|\s*\*)+$/, '').trim();
    if (!base) return true;
    const primeira = basename(base.split(/\s+/)[0]!);
    const baseCurta = `${primeira}${base.slice(base.split(/\s+/)[0]!.length)}`;
    return trechos.some((t) => t === null || t.programa === primeira || t.resto.startsWith(baseCurta));
  });
}

/** Mensagem para quando o isolamento do sistema não pode rodar nesta máquina (a sessão com vizinhos não começa). */
export const MSG_SEM_ISOLAMENTO =
  'O modo vizinhos só leitura precisa do isolamento do sistema (sandbox do Claude Code), que não está disponível nesta máquina, e a conversa não começou. ' +
  'Desligue "Carregar os vizinhos só para leitura" nas configurações do projeto ou instale o que falta (no Linux: bubblewrap e socat) e tente de novo.';

/** O Claude Code recusou começar porque o isolamento exigido não está disponível? (resultado de erro ou texto da falha) */
export function faltaIsolamento(m: { startup_failure_reason?: string; errors?: string[] } | string): boolean {
  if (typeof m !== 'string' && m.startup_failure_reason === 'sandbox_required_unavailable') return true;
  const texto = typeof m === 'string' ? m : (m.errors ?? []).join('\n');
  return /sandbox required but unavailable|without a working sandbox|sandbox\.failIfUnavailable/i.test(texto);
}

/** Ganchos da sessão: só com vizinhos só para leitura (projeto de um repositório só não recebe nenhum). */
export function ganchoDosVizinhos(v: Vizinhos | undefined) {
  if (!v?.pastas.length) return undefined;
  return (entrada: { hook_event_name: string; tool_name?: string; tool_input?: unknown }) => {
    if (entrada.hook_event_name !== 'PreToolUse' || !entrada.tool_name) return Promise.resolve({});
    const ferramentaEntrada = (typeof entrada.tool_input === 'object' && entrada.tool_input ? entrada.tool_input : {}) as Record<string, unknown>;
    const d = decisaoDoGancho(entrada.tool_name, ferramentaEntrada, v);
    return Promise.resolve(
      d ? { hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: d.decisao, permissionDecisionReason: d.motivo } } : {},
    );
  };
}
