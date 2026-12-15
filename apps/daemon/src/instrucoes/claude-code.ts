import {
  AgenteNeutro,
  CabecalhoAgenteClaude,
  CabecalhoRegra,
  CabecalhoSkill,
  type Esforco,
  type Ferramenta,
  type NivelModelo,
  PASTA_BAYEUX,
} from '@bayeux/core';
import { parse, stringify } from 'yaml';
import { ErroFonte, montarFrontmatter, separarFrontmatter } from './texto';

/** Adaptador da fonte única (`AGENTS.md` + `.bayeux/`) para o formato do Claude Code, e o caminho de volta. */

export const MODELO: Record<NivelModelo, string> = { pequeno: 'haiku', medio: 'sonnet', grande: 'opus' };
export const EFFORT: Record<Esforco, string> = {
  baixo: 'low',
  medio: 'medium',
  alto: 'high',
  'muito-alto': 'xhigh',
  maximo: 'max',
};
export const FERRAMENTAS: Record<Ferramenta, string[]> = {
  leitura: ['Read', 'Grep', 'Glob'],
  escrita: ['Edit', 'Write'],
  terminal: ['Bash'],
  web: ['WebFetch', 'WebSearch'],
};
const ORDEM_FERRAMENTAS: Ferramenta[] = ['leitura', 'escrita', 'terminal', 'web'];

const inverter = <K extends string>(mapa: Record<K, string>): Map<string, K> =>
  new Map(Object.entries(mapa).map(([k, v]) => [v as string, k as K]));
const NIVEL_DO_MODELO = inverter(MODELO);
const ESFORCO_DO_EFFORT = inverter(EFFORT);

/** O agente `explore` da fonte vira `Explore` no Claude Code, que substitui o Explore nativo. */
export function nomeClaudeDoAgente(nome: string): string {
  return nome === 'explore' ? 'Explore' : nome;
}

const avisoAgente = (nome: string, pasta: string) =>
  `<!-- Gerado pelo Bayeux a partir de ${pasta}/agentes/${nome}.md. Edite a fonte, não este arquivo. -->`;
const avisoSkill = (nome: string, pasta: string) =>
  `<!-- Gerado pelo Bayeux a partir de ${pasta}/skills/${nome}/. Edite a fonte, não este arquivo. -->`;
const AVISO = /^<!-- Gerado pelo Bayeux[^\n]*-->\r?\n(?:\r?\n)?/;

function mensagemZod(erro: { issues: { path: PropertyKey[]; message: string }[] }): string {
  const primeiro = erro.issues[0];
  if (!primeiro) return 'Cabeçalho inválido.';
  return primeiro.path.length > 0 ? `Campo "${primeiro.path.join('.')}": ${primeiro.message}` : primeiro.message;
}

/** Valida e lê um agente no formato neutro. Lança `ErroFonte` com mensagem para o usuário. */
export function lerAgenteNeutro(texto: string): { cabecalho: AgenteNeutro; corpo: string } {
  const { dados, corpo } = separarFrontmatter(texto);
  if (!dados) throw new ErroFonte('Falta o cabeçalho (--- papel, nivel_modelo, esforco, ferramentas ---).');
  const resultado = AgenteNeutro.safeParse(dados);
  if (!resultado.success) throw new ErroFonte(mensagemZod(resultado.error));
  return { cabecalho: resultado.data, corpo };
}

/** Lê os extras do Claude Code de um agente (`.bayeux/adaptadores/claude-code/agentes/<nome>.yaml`). */
export function lerExtrasAgente(texto: string | null): Record<string, unknown> {
  if (texto === null || texto.trim() === '') return {};
  let dados: unknown;
  try {
    dados = parse(texto);
  } catch (erro) {
    throw new ErroFonte(`YAML inválido: ${(erro as Error).message.split('\n')[0]}`);
  }
  if (dados === null) return {};
  if (typeof dados !== 'object' || Array.isArray(dados)) throw new ErroFonte('Os extras precisam ser campos (chave: valor).');
  return dados as Record<string, unknown>;
}

/**
 * Neutro → `.claude/agents/<nome>.md`. Os extras entram por último e podem sobrescrever
 * os campos traduzidos; `tools: null` nos extras omite `tools` (o agente herda todas as ferramentas).
 */
export function paraAgenteClaude(nome: string, textoNeutro: string, extras: Record<string, unknown> = {}, pasta: string = PASTA_BAYEUX): string {
  const { cabecalho, corpo } = lerAgenteNeutro(textoNeutro);
  const ferramentas = ORDEM_FERRAMENTAS.filter((f) => cabecalho.ferramentas.includes(f)).flatMap((f) => FERRAMENTAS[f]);
  const dados: Record<string, unknown> = {
    name: nomeClaudeDoAgente(nome),
    description: cabecalho.papel,
    tools: ferramentas.join(', '),
    model: cabecalho.modelo ?? MODELO[cabecalho.nivel_modelo],
    effort: EFFORT[cabecalho.esforco],
    ...(cabecalho.max_voltas ? { maxTurns: cabecalho.max_voltas } : {}),
    ...(cabecalho.skills?.length ? { skills: cabecalho.skills } : {}),
    ...extras,
  };
  for (const [chave, valor] of Object.entries(dados)) if (valor === null) delete dados[chave];
  const resultado = CabecalhoAgenteClaude.safeParse(dados);
  if (!resultado.success) throw new ErroFonte(`O agente gerado ficaria inválido: ${mensagemZod(resultado.error)}`);
  return montarFrontmatter(dados, `${avisoAgente(nome, pasta)}\n${corpo.startsWith('\n') ? '' : '\n'}${corpo}`);
}

/** `.claude/agents/*.md` → neutro + extras (o que não tem tradução). Usado ao importar e ao trazer para a fonte. */
export function deAgenteClaude(nome: string, texto: string): { neutro: string; extras: Record<string, unknown> } {
  let separado: ReturnType<typeof separarFrontmatter>;
  try {
    separado = separarFrontmatter(texto);
  } catch {
    separado = { dados: null, corpo: texto };
  }
  const claude = { ...(separado.dados ?? {}) };
  const corpo = separado.corpo.replace(AVISO, '');
  const extras: Record<string, unknown> = {};

  const descricao = typeof claude.description === 'string' && claude.description.trim() !== '' ? claude.description : null;
  delete claude.description;
  if (claude.name !== undefined && claude.name !== nomeClaudeDoAgente(nome)) extras.name = claude.name;
  delete claude.name;

  let nivel: NivelModelo = 'medio';
  if (claude.model !== undefined) {
    const traduzido = typeof claude.model === 'string' ? NIVEL_DO_MODELO.get(claude.model) : undefined;
    if (traduzido) nivel = traduzido;
    else extras.model = claude.model;
    delete claude.model;
  }
  let esforco: Esforco = 'medio';
  if (claude.effort !== undefined) {
    const traduzido = typeof claude.effort === 'string' ? ESFORCO_DO_EFFORT.get(claude.effort) : undefined;
    if (traduzido) esforco = traduzido;
    else extras.effort = claude.effort;
    delete claude.effort;
  }

  let ferramentas: Ferramenta[];
  if (claude.tools === undefined) {
    // Sem `tools`, o Claude Code dá todas as ferramentas ao agente: o neutro mais próximo é "todas", e o extra mantém a omissão.
    ferramentas = [...ORDEM_FERRAMENTAS];
    extras.tools = null;
  } else {
    const lista = (Array.isArray(claude.tools) ? claude.tools : String(claude.tools).split(','))
      .map((t) => String(t).trim())
      .filter(Boolean);
    ferramentas = ORDEM_FERRAMENTAS.filter((f) => FERRAMENTAS[f].some((t) => lista.includes(t)));
    const exato = ferramentas.flatMap((f) => FERRAMENTAS[f]);
    if (ferramentas.length === 0 || exato.length !== lista.length || !exato.every((t) => lista.includes(t))) {
      extras.tools = Array.isArray(claude.tools) ? claude.tools : String(claude.tools);
      if (ferramentas.length === 0) ferramentas = ['leitura'];
    }
  }
  delete claude.tools;
  // Ajuste da v0.10: limite de voltas e skills têm tradução no formato neutro.
  const maxVoltas = typeof claude.maxTurns === 'number' && Number.isInteger(claude.maxTurns) && claude.maxTurns > 0 ? claude.maxTurns : undefined;
  if (maxVoltas !== undefined) delete claude.maxTurns;
  const skills =
    Array.isArray(claude.skills) && claude.skills.every((x) => typeof x === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x)) ? (claude.skills as string[]) : undefined;
  if (skills) delete claude.skills;
  Object.assign(extras, claude);

  const neutro = montarFrontmatter(
    {
      papel: descricao ?? `Agente importado de .claude/agents/${nome}.md`,
      nivel_modelo: nivel,
      esforco,
      ferramentas,
      ...(maxVoltas !== undefined ? { max_voltas: maxVoltas } : {}),
      ...(skills?.length ? { skills } : {}),
    },
    corpo.startsWith('\n') ? corpo : `\n${corpo}`,
  );
  return { neutro, extras };
}

export function textoExtrasAgente(extras: Record<string, unknown>): string | null {
  return Object.keys(extras).length === 0 ? null : stringify(extras, { lineWidth: 0 });
}

// ── skills ────────────────────────────────────────────────────────────────────

/** Valida o `SKILL.md` da fonte. */
export function validarSkill(nome: string, texto: string): void {
  const { dados } = separarFrontmatter(texto);
  if (!dados) throw new ErroFonte('Falta o cabeçalho (--- name, description ---).');
  const resultado = CabecalhoSkill.safeParse(dados);
  if (!resultado.success) throw new ErroFonte(mensagemZod(resultado.error));
  if (resultado.data.name !== nome) throw new ErroFonte(`O campo "name" precisa ser igual ao nome da pasta (${nome}).`);
}

/** `SKILL.md` da fonte → `.claude/skills/<nome>/SKILL.md`, com o aviso logo depois do cabeçalho. */
export function paraSkillClaude(nome: string, texto: string, pasta: string = PASTA_BAYEUX): string {
  validarSkill(nome, texto);
  const { dados, corpo } = separarFrontmatter(texto);
  return montarFrontmatter(dados!, `${avisoSkill(nome, pasta)}\n${corpo.startsWith('\n') ? '' : '\n'}${corpo}`);
}

/** Tira o aviso do Bayeux de um `SKILL.md` gerado. */
export function deSkillClaude(texto: string): string {
  const m = /^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n/.exec(texto);
  if (!m) return texto;
  const corpo = texto.slice(m[0].length).replace(AVISO, '');
  return `${m[0]}${corpo.startsWith('\n') ? '' : '\n'}${corpo}`;
}

// ── regras com escopo (v0.6) ──────────────────────────────────────────────────

const avisoRegra = (nome: string, pasta: string) =>
  `<!-- Gerado pelo Bayeux a partir de ${pasta}/regras/${nome}.md. Edite a fonte, não este arquivo. -->`;

/** Lê e valida o cabeçalho de uma regra da fonte. */
export function lerRegra(texto: string): { cabecalho: CabecalhoRegra; corpo: string } {
  const { dados, corpo } = separarFrontmatter(texto);
  if (!dados) throw new ErroFonte('Falta o cabeçalho (--- caminhos: [...] ---).');
  const resultado = CabecalhoRegra.safeParse(dados);
  if (!resultado.success) throw new ErroFonte(mensagemZod(resultado.error));
  return { cabecalho: resultado.data, corpo };
}

/** `.bayeux/regras/<nome>.md` → `.claude/rules/<nome>.md`, com `paths:` (só carrega quando esses arquivos são lidos). */
export function paraRegraClaude(nome: string, texto: string, pasta: string = PASTA_BAYEUX): string {
  const { cabecalho, corpo } = lerRegra(texto);
  const dados = { ...(cabecalho.descricao ? { description: cabecalho.descricao } : {}), paths: cabecalho.caminhos };
  return montarFrontmatter(dados, `${avisoRegra(nome, pasta)}\n\n${corpo.replace(/^\s+/, '')}`);
}

/** `.claude/rules/*.md` de fora do Bayeux → fonte neutra (`paths` vira `caminhos`; sem `paths`, vale para tudo). */
export function deRegraClaude(texto: string): string {
  const { dados, corpo } = separarFrontmatter(texto);
  const paths = dados?.paths;
  const caminhos = Array.isArray(paths) ? paths.map(String) : typeof paths === 'string' ? [paths] : ['**'];
  const descricao = typeof dados?.description === 'string' ? dados.description : undefined;
  return montarFrontmatter({ ...(descricao ? { descricao } : {}), caminhos }, corpo.replace(AVISO, ''));
}

// ── CLAUDE.md ─────────────────────────────────────────────────────────────────

export const avisoClaudeMd = (pasta: string = PASTA_BAYEUX) =>
  `<!-- Gerado pelo Bayeux: não edite este arquivo. Instruções para qualquer IA ficam no AGENTS.md; extras só do Claude Code, em ${pasta}/adaptadores/claude-code/CLAUDE.md. -->`;

/** O aviso do `CLAUDE.md` gerado, de qualquer pasta de dados. */
const AVISO_CLAUDE_MD_QUALQUER = /^<!-- Gerado pelo Bayeux: não edite este arquivo\. [^\n]*-->$/;

/** Comentários HTML de bloco somem do contexto do Claude Code: o extra só com o comentário-guia não ocupa espaço. */
export function paraClaudeMd(extras: string, pasta: string = PASTA_BAYEUX): string {
  const limpo = extras.replace(/^<!--[\s\S]*?-->\s*/, '').trim();
  return `${avisoClaudeMd(pasta)}\n\n@AGENTS.md\n${limpo === '' ? '' : `\n${limpo}\n`}`;
}

/** Id do trecho que o Bayeux mantém no fim de um `CLAUDE.md` de fora (D-023). */
export const ID_TRECHO_CLAUDE_MD = 'claude-code';

/** Conteúdo do trecho do Bayeux num `CLAUDE.md` de fora: o import do `AGENTS.md` e os extras. */
export function trechoClaudeMd(extras: string): string {
  const limpo = extras.replace(/^<!--[\s\S]*?-->\s*/, '').trim();
  return `@AGENTS.md${limpo === '' ? '' : `\n\n${limpo}`}`;
}

/** `CLAUDE.md` (gerado ou de fora) → texto extra, sem o aviso e sem o import. */
export function deClaudeMd(texto: string): string {
  const linhas = texto.replace(/\r\n/g, '\n').split('\n');
  const resto = linhas.filter((l) => l.trim() !== '@AGENTS.md' && !AVISO_CLAUDE_MD_QUALQUER.test(l.trim()));
  return resto.join('\n').trim();
}

// ── .claudeignore e permissions.deny ──────────────────────────────────────────

export const IGNORAR_PADRAO = [
  'node_modules/',
  'dist/',
  'build/',
  'out/',
  '.next/',
  '.nuxt/',
  '.turbo/',
  'coverage/',
  '*.log',
  '.env',
  '.env.*',
  '*.zip',
  '*.tar.gz',
  '*.exe',
  '*.dmg',
];

const cabecalhoIgnore = (pasta: string) => [
  `# Gerado pelo Bayeux: não edite. Padrões extras em ${pasta}/adaptadores/claude-code/claudeignore.`,
  '# O Claude Code não lê este arquivo; quem bloqueia a leitura são as regras permissions.deny',
  '# geradas da mesma lista em .claude/settings.json. Ele fica para ferramentas que leem .claudeignore.',
];

/** Linhas úteis (sem comentários e vazias) de um arquivo no formato do .gitignore. */
export function linhasIgnore(texto: string | null): string[] {
  if (!texto) return [];
  return texto
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
}

function listaIgnore(extras: string | null): string[] {
  return [...new Set([...IGNORAR_PADRAO, ...linhasIgnore(extras)])];
}

export function paraClaudeIgnore(extras: string | null, pasta: string = PASTA_BAYEUX): string {
  return `${[...cabecalhoIgnore(pasta), '', ...listaIgnore(extras)].join('\n')}\n`;
}

/** `.claudeignore` → linhas extras (as que não são padrão). */
export function deClaudeIgnore(texto: string): string {
  const extras = linhasIgnore(texto).filter((l) => !IGNORAR_PADRAO.includes(l));
  return extras.length === 0 ? '' : `${extras.join('\n')}\n`;
}

/** Padrão do .gitignore → regra `Read(...)`. Pastas viram `pasta/**`; negações (`!`) não têm regra. */
export function regraDeLeitura(padrao: string): string | null {
  if (padrao.startsWith('!')) return null;
  return `Read(${padrao.endsWith('/') ? `${padrao}**` : padrao})`;
}

// ── settings.json ─────────────────────────────────────────────────────────────

export const SCRIPT_HOOK = '.claude/hooks/bayeux-arquivo-alterado.mjs';
export const COMANDO_HOOK = `node "$CLAUDE_PROJECT_DIR/${SCRIPT_HOOK}"`;
/** Hook que encurta saídas longas do terminal (v0.6). */
export const SCRIPT_FILTRO = '.claude/hooks/bayeux-filtrar-saida.mjs';
export const COMANDO_FILTRO = `node "$CLAUDE_PROJECT_DIR/${SCRIPT_FILTRO}"`;
const COMANDOS_DO_BAYEUX = new Set([COMANDO_HOOK, COMANDO_FILTRO]);
const SCHEMA_SETTINGS = 'https://json.schemastore.org/claude-code-settings.json';

export type Json = null | boolean | number | string | Json[] | { [chave: string]: Json };
export type Objeto = { [chave: string]: Json };

const ehObjeto = (v: unknown): v is Objeto => typeof v === 'object' && v !== null && !Array.isArray(v);

function hookDoBayeux(): Objeto {
  return {
    matcher: 'Edit|Write|MultiEdit|NotebookEdit',
    hooks: [{ type: 'command', command: COMANDO_HOOK, timeout: 10 }],
  };
}

function hookDoFiltro(): Objeto {
  return { matcher: 'Bash', hooks: [{ type: 'command', command: COMANDO_FILTRO, timeout: 10 }] };
}

function ehHookDoBayeux(item: Json): boolean {
  return (
    ehObjeto(item) &&
    Array.isArray(item.hooks) &&
    item.hooks.some((h) => ehObjeto(h) && typeof h.command === 'string' && COMANDOS_DO_BAYEUX.has(h.command))
  );
}

/** Opções do manifesto que mudam o `settings.json`. */
export interface OpcoesSettings {
  /** Hook que encurta saídas longas do terminal (`filtrarSaidas` no `bayeux.json`; padrão ligado). */
  filtrarSaidas: boolean;
}

/** O que o Bayeux põe no `settings.json`. */
export function settingsBase(extrasIgnore: string | null, opcoes: OpcoesSettings = { filtrarSaidas: true }): Objeto {
  const deny = listaIgnore(extrasIgnore)
    .map(regraDeLeitura)
    .filter((r): r is string => r !== null);
  return {
    $schema: SCHEMA_SETTINGS,
    permissions: { deny },
    hooks: { PostToolUse: [hookDoBayeux(), ...(opcoes.filtrarSaidas ? [hookDoFiltro()] : [])] },
  };
}

/** Mescla profunda: objetos por chave, listas sem repetir itens iguais (os extras primeiro). */
export function mesclar(a: Json, b: Json): Json {
  if (ehObjeto(a) && ehObjeto(b)) {
    const saida: Objeto = { ...a };
    for (const [k, v] of Object.entries(b)) saida[k] = k in saida ? mesclar(saida[k]!, v) : v;
    return saida;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const vistos = new Set(a.map((x) => JSON.stringify(x)));
    return [...a, ...b.filter((x) => !vistos.has(JSON.stringify(x)))];
  }
  return a;
}

export function lerJsonObjeto(texto: string | null, origem: string): Objeto {
  if (texto === null || texto.trim() === '') return {};
  let dado: unknown;
  try {
    dado = JSON.parse(texto);
  } catch (erro) {
    throw new ErroFonte(`${origem} não é um JSON válido: ${(erro as Error).message}`);
  }
  if (!ehObjeto(dado)) throw new ErroFonte(`${origem} precisa ser um objeto JSON ({ ... }).`);
  return dado;
}

/** Extras do usuário + base do Bayeux → `.claude/settings.json`. */
export function paraSettings(extrasSettings: string | null, extrasIgnore: string | null, opcoes?: OpcoesSettings): string {
  const extras = lerJsonObjeto(extrasSettings, 'O settings.json dos extras');
  const base = settingsBase(extrasIgnore, opcoes);
  const { $schema: _, ...resto } = base;
  const saida = mesclar({ $schema: base.$schema!, ...extras }, resto);
  return `${JSON.stringify(saida, null, 2)}\n`;
}

/** Remove chaves que ficaram vazias depois de tirar as partes do Bayeux. */
function podar(valor: Json): Json | undefined {
  if (Array.isArray(valor)) return valor.length === 0 ? undefined : valor;
  if (!ehObjeto(valor)) return valor;
  const saida: Objeto = {};
  for (const [k, v] of Object.entries(valor)) {
    const podado = podar(v);
    if (podado !== undefined) saida[k] = podado;
  }
  return Object.keys(saida).length === 0 ? undefined : saida;
}

/** `.claude/settings.json` (gerado ou de fora) → extras: tudo menos o que o Bayeux põe. */
export function deSettings(texto: string, extrasIgnore: string | null): string {
  const atual = lerJsonObjeto(texto, 'O .claude/settings.json');
  const base = settingsBase(extrasIgnore);
  const deny = new Set((base.permissions as Objeto).deny as string[]);
  const saida: Objeto = { ...atual };
  if (saida.$schema === base.$schema) delete saida.$schema;
  if (ehObjeto(saida.permissions) && Array.isArray(saida.permissions.deny)) {
    saida.permissions = { ...saida.permissions, deny: saida.permissions.deny.filter((r) => !(typeof r === 'string' && deny.has(r))) };
  }
  if (ehObjeto(saida.hooks) && Array.isArray(saida.hooks.PostToolUse)) {
    saida.hooks = { ...saida.hooks, PostToolUse: saida.hooks.PostToolUse.filter((h) => !ehHookDoBayeux(h)) };
  }
  const podado = podar(saida) ?? {};
  return `${JSON.stringify(podado, null, 2)}\n`;
}

// ── script do hook ────────────────────────────────────────────────────────────

/** Script do hook `PostToolUse`: avisa o daemon do arquivo editado. Sempre sai com 0 e sem saída. */
export const SCRIPT_HOOK_CONTEUDO = `#!/usr/bin/env node
// Gerado pelo Bayeux: não edite.
// Hook PostToolUse do Claude Code: avisa o app Bayeux que um arquivo do projeto mudou, para o grafo
// marcar os nós dele como desatualizados. Nunca atrapalha o Claude Code: sai sempre com código 0 e
// sem saída, mesmo com o Bayeux fechado.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

async function principal() {
  let entrada = '';
  for await (const parte of process.stdin) entrada += parte;
  const dados = JSON.parse(entrada);
  const ferramenta = dados.tool_input ?? {};
  let caminho = ferramenta.file_path ?? ferramenta.notebook_path;
  if (typeof caminho !== 'string' || caminho === '') return;
  if (!isAbsolute(caminho)) caminho = resolve(typeof dados.cwd === 'string' ? dados.cwd : process.cwd(), caminho);
  const base = process.env.BAYEUX_HOME?.trim() || join(homedir(), '.bayeux');
  const { porta, token } = JSON.parse(readFileSync(join(base, 'daemon.json'), 'utf8'));
  await fetch(\`http://127.0.0.1:\${porta}/grafo/arquivos-alterados\`, {
    method: 'POST',
    headers: { Authorization: \`Bearer \${token}\`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ caminhos: [caminho] }),
    signal: AbortSignal.timeout(2000),
  });
}

principal()
  .catch(() => {})
  .finally(() => process.exit(0));
`;

// ── script do filtro de saída (v0.6) ──────────────────────────────────────────

/** Saídas com mais linhas do que isto são encurtadas. */
export const LIMITE_LINHAS_FILTRO = 80;
/** Últimas linhas mantidas na saída encurtada. */
export const ULTIMAS_LINHAS_FILTRO = 40;

/**
 * Script do hook `PostToolUse` do Bash: saída com mais de 80 linhas vira as linhas de erro (com 2 de
 * contexto) e as últimas 40, com uma nota do que saiu. Economiza contexto sem esconder o erro.
 * Em qualquer falha não mexe na saída (sai com 0 e sem resposta).
 */
export const SCRIPT_FILTRO_CONTEUDO = `#!/usr/bin/env node
// Gerado pelo Bayeux: não edite. Desligue com "filtrarSaidas": false no .bayeux/bayeux.json.
// Hook PostToolUse do Claude Code (Bash): encurta saídas longas para economizar contexto, mantendo
// as linhas de erro e o fim da saída. Nunca bloqueia nada: em qualquer falha, a saída fica como está.
const LIMITE = ${LIMITE_LINHAS_FILTRO};
const ULTIMAS = ${ULTIMAS_LINHAS_FILTRO};
const CONTEXTO = 2;
const ERRO = /error|erro|fail|falh|✗|✘|exception|panic|traceback|warn/i;

function texto(saida) {
  if (typeof saida === 'string') return saida;
  if (saida && typeof saida === 'object') {
    const partes = [saida.stdout, saida.stderr].filter((p) => typeof p === 'string' && p !== '');
    if (partes.length) return partes.join('\\n');
  }
  return null;
}

function encurtar(saida) {
  const linhas = saida.split('\\n');
  if (linhas.length <= LIMITE) return null;
  const manter = new Set();
  linhas.forEach((l, i) => {
    if (!ERRO.test(l)) return;
    for (let j = Math.max(0, i - CONTEXTO); j <= Math.min(linhas.length - 1, i + CONTEXTO); j++) manter.add(j);
  });
  for (let i = linhas.length - ULTIMAS; i < linhas.length; i++) manter.add(i);
  const indices = [...manter].sort((a, b) => a - b);
  const saidaCurta = [];
  let anterior = -1;
  for (const i of indices) {
    if (i > anterior + 1) saidaCurta.push(\`[… \${i - anterior - 1} linhas omitidas pelo Bayeux …]\`);
    saidaCurta.push(linhas[i]);
    anterior = i;
  }
  return \`[Saída encurtada pelo Bayeux: \${linhas.length} linhas; ficaram os erros e as últimas \${ULTIMAS}. Para ver tudo, rode de novo mandando a saída para um arquivo e leia só o trecho que precisar.]\\n\${saidaCurta.join('\\n')}\`;
}

async function principal() {
  let entrada = '';
  for await (const parte of process.stdin) entrada += parte;
  const dados = JSON.parse(entrada);
  if (dados.tool_name !== 'Bash') return;
  const original = texto(dados.tool_response);
  if (original === null) return;
  const curta = encurtar(original);
  if (curta === null) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: curta } }));
}

principal()
  .catch(() => {})
  .finally(() => process.exit(0));
`;
