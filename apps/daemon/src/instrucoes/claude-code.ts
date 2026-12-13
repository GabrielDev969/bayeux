import {
  AgenteNeutro,
  CabecalhoAgenteClaude,
  CabecalhoSkill,
  type Esforco,
  type Ferramenta,
  type NivelModelo,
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

const avisoAgente = (nome: string) =>
  `<!-- Gerado pelo Bayeux a partir de .bayeux/agentes/${nome}.md. Edite a fonte, não este arquivo. -->`;
const avisoSkill = (nome: string) =>
  `<!-- Gerado pelo Bayeux a partir de .bayeux/skills/${nome}/. Edite a fonte, não este arquivo. -->`;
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
export function paraAgenteClaude(nome: string, textoNeutro: string, extras: Record<string, unknown> = {}): string {
  const { cabecalho, corpo } = lerAgenteNeutro(textoNeutro);
  const ferramentas = ORDEM_FERRAMENTAS.filter((f) => cabecalho.ferramentas.includes(f)).flatMap((f) => FERRAMENTAS[f]);
  const dados: Record<string, unknown> = {
    name: nomeClaudeDoAgente(nome),
    description: cabecalho.papel,
    tools: ferramentas.join(', '),
    model: MODELO[cabecalho.nivel_modelo],
    effort: EFFORT[cabecalho.esforco],
    ...extras,
  };
  for (const [chave, valor] of Object.entries(dados)) if (valor === null) delete dados[chave];
  const resultado = CabecalhoAgenteClaude.safeParse(dados);
  if (!resultado.success) throw new ErroFonte(`O agente gerado ficaria inválido: ${mensagemZod(resultado.error)}`);
  return montarFrontmatter(dados, `${avisoAgente(nome)}\n${corpo.startsWith('\n') ? '' : '\n'}${corpo}`);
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
  Object.assign(extras, claude);

  const neutro = montarFrontmatter(
    {
      papel: descricao ?? `Agente importado de .claude/agents/${nome}.md`,
      nivel_modelo: nivel,
      esforco,
      ferramentas,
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
export function paraSkillClaude(nome: string, texto: string): string {
  validarSkill(nome, texto);
  const { dados, corpo } = separarFrontmatter(texto);
  return montarFrontmatter(dados!, `${avisoSkill(nome)}\n${corpo.startsWith('\n') ? '' : '\n'}${corpo}`);
}

/** Tira o aviso do Bayeux de um `SKILL.md` gerado. */
export function deSkillClaude(texto: string): string {
  const m = /^---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n/.exec(texto);
  if (!m) return texto;
  const corpo = texto.slice(m[0].length).replace(AVISO, '');
  return `${m[0]}${corpo.startsWith('\n') ? '' : '\n'}${corpo}`;
}

// ── CLAUDE.md ─────────────────────────────────────────────────────────────────

export const AVISO_CLAUDE_MD =
  '<!-- Gerado pelo Bayeux: não edite este arquivo. Instruções para qualquer IA ficam no AGENTS.md; extras só do Claude Code, em .bayeux/adaptadores/claude-code/CLAUDE.md. -->';

/** Comentários HTML de bloco somem do contexto do Claude Code: o extra só com o comentário-guia não ocupa espaço. */
export function paraClaudeMd(extras: string): string {
  const limpo = extras.replace(/^<!--[\s\S]*?-->\s*/, '').trim();
  return `${AVISO_CLAUDE_MD}\n\n@AGENTS.md\n${limpo === '' ? '' : `\n${limpo}\n`}`;
}

/** `CLAUDE.md` (gerado ou de fora) → texto extra, sem o aviso e sem o import. */
export function deClaudeMd(texto: string): string {
  const linhas = texto.replace(/\r\n/g, '\n').split('\n');
  const resto = linhas.filter((l) => l.trim() !== '@AGENTS.md' && l.trim() !== AVISO_CLAUDE_MD);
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

const CABECALHO_IGNORE = [
  '# Gerado pelo Bayeux: não edite. Padrões extras em .bayeux/adaptadores/claude-code/claudeignore.',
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

export function paraClaudeIgnore(extras: string | null): string {
  return `${[...CABECALHO_IGNORE, '', ...listaIgnore(extras)].join('\n')}\n`;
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

function ehHookDoBayeux(item: Json): boolean {
  return ehObjeto(item) && Array.isArray(item.hooks) && item.hooks.some((h) => ehObjeto(h) && h.command === COMANDO_HOOK);
}

/** O que o Bayeux põe no `settings.json`. */
export function settingsBase(extrasIgnore: string | null): Objeto {
  const deny = listaIgnore(extrasIgnore)
    .map(regraDeLeitura)
    .filter((r): r is string => r !== null);
  return {
    $schema: SCHEMA_SETTINGS,
    permissions: { deny },
    hooks: { PostToolUse: [hookDoBayeux()] },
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
export function paraSettings(extrasSettings: string | null, extrasIgnore: string | null): string {
  const extras = lerJsonObjeto(extrasSettings, 'O settings.json dos extras');
  const base = settingsBase(extrasIgnore);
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
