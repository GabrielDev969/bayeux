import type { TipoItemImportacao } from '@bayeux/core';
import { createHash } from 'node:crypto';
import { lstat, open, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { nomeItem } from '../instrucoes/gerador';
import { separarFrontmatter } from '../instrucoes/texto';

/**
 * Varredura das origens da importação (v0.12): lê só texto, sem rodar nada. Links simbólicos são seguidos
 * só se o alvo estiver legível; arquivos binários, grandes, ocultos ou fundos demais ficam de fora e são
 * relatados. O conteúdo lido é dado, nunca instrução (D-013).
 */

/** Teto por arquivo: uma skill não tem motivo para trazer arquivos maiores. */
export const MAX_BYTES_ARQUIVO = 1024 * 1024;
/** Teto de arquivos por skill e de profundidade das pastas dela. */
export const MAX_ARQUIVOS_SKILL = 200;
const MAX_PROFUNDIDADE = 6;
/** Nome de arquivo que as fontes e a geração aceitam (mesmo segmento da classificação das instruções). */
const SEGMENTO = /^[A-Za-z0-9._-]+$/;
const PASTAS_IGNORADAS = new Set(['node_modules', '.git']);
const REGRAS = new Set(['CLAUDE.md', 'AGENTS.md']);

export class ErroOrigem extends Error {}

export interface ArquivoBruto {
  /** Relativo à pasta da skill (`SKILL.md`, `scripts/x.sh`); o nome do arquivo para agentes e regras. */
  caminho: string;
  conteudo: string;
}

export interface ItemBruto {
  id: string;
  tipo: TipoItemImportacao;
  nome: string;
  /** Caminho absoluto do item: a pasta da skill, o arquivo do agente ou o `CLAUDE.md`. */
  origem: string;
  /** Caminho real da origem (links resolvidos), para achar as duplicatas em `~/.claude`. */
  origemReal: string;
  arquivos: ArquivoBruto[];
  pulados: { arquivo: string; motivo: string }[];
}

const idDe = (tipo: TipoItemImportacao, origem: string) => createHash('sha256').update(`${tipo}\0${origem}`).digest('hex').slice(0, 16);

type Leitura = { texto: string } | { motivo: string };

/** Lê um arquivo como texto (segue o link); binário, grande ou ilegível volta com o motivo. */
async function lerArquivoTexto(caminho: string): Promise<Leitura> {
  let info;
  try {
    info = await stat(caminho);
  } catch {
    return { motivo: 'ilegível (link quebrado ou sem permissão)' };
  }
  if (!info.isFile()) return { motivo: 'não é um arquivo comum' };
  if (info.size > MAX_BYTES_ARQUIVO) return { motivo: `grande demais (mais de ${MAX_BYTES_ARQUIVO / 1024 / 1024} MB)` };
  let conteudo: Buffer;
  try {
    const arquivo = await open(caminho, 'r');
    try {
      conteudo = await arquivo.readFile();
    } finally {
      await arquivo.close();
    }
  } catch {
    return { motivo: 'ilegível (sem permissão)' };
  }
  if (conteudo.length > MAX_BYTES_ARQUIVO) return { motivo: `grande demais (mais de ${MAX_BYTES_ARQUIVO / 1024 / 1024} MB)` };
  if (conteudo.subarray(0, 8192).includes(0)) return { motivo: 'binário' };
  return { texto: conteudo.toString('utf8') };
}

/** `stat` que segue links; `null` se o alvo não existe ou não é legível. */
async function statSeguro(caminho: string) {
  try {
    return await stat(caminho);
  } catch {
    return null;
  }
}

/**
 * `true` se o caminho não é link, ou é um link cujo alvo real fica dentro de `limite` (caminho real).
 * Link quebrado também volta `true`: a leitura o relata como ilegível.
 */
async function linkContido(caminho: string, limite: string): Promise<boolean> {
  let info;
  try {
    info = await lstat(caminho);
  } catch {
    return true;
  }
  if (!info.isSymbolicLink()) return true;
  let real: string;
  try {
    real = await realpath(caminho);
  } catch {
    return true;
  }
  return dentroDe(limite, real);
}

/**
 * Até onde a varredura de uma origem pode ir. `origem` é o caminho real da pasta que o usuário escolheu: o que
 * for achado dentro dela (pastas e arquivos, depois de resolver os links) precisa ficar lá dentro. Na pasta do
 * Claude Code do usuário (`confiavel`), pastas de skill e as pastas `skills/`/`agents/` podem ser links para
 * outro lugar (repositório de dotfiles); os arquivos de cada skill continuam presos à pasta dela.
 */
interface Limites {
  origem: string;
  confiavel: boolean;
  avisos: string[];
}

const FORA_DA_ORIGEM = 'link para fora da origem';

/** Pasta do Claude Code do usuário: `BAYEUX_CLAUDE_HOME` nos testes, `~/.claude` fora deles. */
export function pastaClaude(env: NodeJS.ProcessEnv = process.env): string {
  return env.BAYEUX_CLAUDE_HOME && env.BAYEUX_CLAUDE_HOME.trim() !== '' ? env.BAYEUX_CLAUDE_HOME : join(homedir(), '.claude');
}

/**
 * A origem (caminho real) é da pasta do Claude Code do usuário e pode seguir links para fora: a própria pasta
 * (pelo caminho real, que pode ser um link) ou o que fica dentro das `skills/` e `agents/` dela (também pelo
 * caminho real). Outras pastas de lá (`projects/`...), a pasta de cima, irmãs com nome parecido e links de lá
 * para outro lugar não são.
 */
export async function origemConfiavel(origemReal: string, claude: string = pastaClaude()): Promise<boolean> {
  const raiz = await realSeguro(resolve(claude));
  if (origemReal === raiz) return true;
  for (const pasta of ['skills', 'agents']) {
    if (dentroDe(await realSeguro(join(raiz, pasta)), origemReal)) return true;
  }
  return false;
}

/** O caminho real fica dentro da origem (link quebrado volta `true`: a leitura o relata como ilegível). */
async function naOrigem(caminho: string, limites: Limites): Promise<boolean> {
  let real: string;
  try {
    real = await realpath(caminho);
  } catch {
    return true;
  }
  return dentroDe(limites.origem, real);
}

/** Pasta achada na origem que pode ser lida (fora da origem, só na pasta confiável); senão, avisa. */
async function pastaPermitida(pasta: string, limites: Limites): Promise<boolean> {
  if (limites.confiavel || (await naOrigem(pasta, limites))) return true;
  limites.avisos.push(`${pasta}: ${FORA_DA_ORIGEM}, ficou de fora.`);
  return false;
}

async function realSeguro(caminho: string): Promise<string> {
  try {
    return await realpath(caminho);
  } catch {
    return caminho;
  }
}

async function entradas(pasta: string): Promise<string[]> {
  try {
    return (await readdir(pasta)).sort();
  } catch {
    return [];
  }
}

/** Uma skill: a pasta com `SKILL.md`, todos os arquivos de texto dela (scripts entram como arquivos). */
async function lerSkill(pasta: string): Promise<ItemBruto | null> {
  // A pasta da skill pode ser um link (comum em ~/.claude/skills); dentro dela, só links que não saem dela.
  const raizReal = await realSeguro(pasta);
  const arquivos: ArquivoBruto[] = [];
  const pulados: ItemBruto['pulados'] = [];
  const visitadas = new Set<string>();

  async function visitar(relativa: string, nivel: number): Promise<void> {
    const absoluta = relativa ? join(pasta, relativa) : pasta;
    const real = await realSeguro(absoluta);
    if (visitadas.has(real)) return; // link em ciclo
    visitadas.add(real);
    for (const nome of await entradas(absoluta)) {
      const rel = relativa ? `${relativa}/${nome}` : nome;
      if (PASTAS_IGNORADAS.has(nome)) continue;
      if (nome.startsWith('.')) {
        pulados.push({ arquivo: rel, motivo: 'oculto' });
        continue;
      }
      if (!SEGMENTO.test(nome)) {
        pulados.push({ arquivo: rel, motivo: 'nome com espaço ou caractere especial' });
        continue;
      }
      if (!(await linkContido(join(absoluta, nome), raizReal))) {
        pulados.push({ arquivo: rel, motivo: 'link para fora da skill' });
        continue;
      }
      const info = await statSeguro(join(absoluta, nome));
      if (!info) {
        pulados.push({ arquivo: rel, motivo: 'ilegível (link quebrado ou sem permissão)' });
        continue;
      }
      if (info.isDirectory()) {
        if (nivel >= MAX_PROFUNDIDADE) pulados.push({ arquivo: rel, motivo: 'pasta funda demais' });
        else await visitar(rel, nivel + 1);
        continue;
      }
      if (arquivos.length >= MAX_ARQUIVOS_SKILL) {
        pulados.push({ arquivo: rel, motivo: `a skill passou de ${MAX_ARQUIVOS_SKILL} arquivos` });
        continue;
      }
      const lido = await lerArquivoTexto(join(absoluta, nome));
      if ('texto' in lido) arquivos.push({ caminho: rel, conteudo: lido.texto });
      else pulados.push({ arquivo: rel, motivo: lido.motivo });
    }
  }
  await visitar('', 0);
  const principal = arquivos.find((a) => a.caminho === 'SKILL.md');
  if (!principal) return null;

  let nomeDeclarado: unknown;
  try {
    nomeDeclarado = separarFrontmatter(principal.conteudo).dados?.name;
  } catch {
    nomeDeclarado = undefined;
  }
  const nome = nomeItem(typeof nomeDeclarado === 'string' ? nomeDeclarado : basename(pasta)) ?? nomeItem(basename(pasta));
  if (!nome) return null;
  arquivos.sort((a, b) => (a.caminho === 'SKILL.md' ? -1 : b.caminho === 'SKILL.md' ? 1 : a.caminho.localeCompare(b.caminho)));
  return { id: idDe('skill', pasta), tipo: 'skill', nome, origem: pasta, origemReal: await realSeguro(pasta), arquivos, pulados };
}

/**
 * Agente ou regras. Achado dentro de uma origem (`limites`), o arquivo precisa ficar dentro dela; na pasta
 * confiável, dentro da pasta onde está (que pode ser um link, como `~/.claude/agents` em dotfiles). O arquivo
 * escolhido diretamente pelo usuário vale como está.
 */
async function lerArquivoSolto(caminho: string, tipo: 'agente' | 'regras', limites?: Limites): Promise<ItemBruto | null> {
  const nome = tipo === 'regras' ? basename(caminho) : nomeItem(basename(caminho));
  if (!nome) return null;
  const base = { id: idDe(tipo, caminho), tipo, nome, origem: caminho, origemReal: await realSeguro(caminho) };
  const contido = !limites
    ? true
    : limites.confiavel
      ? await linkContido(caminho, await realSeguro(dirname(caminho)))
      : await naOrigem(caminho, limites);
  if (!contido) return { ...base, arquivos: [], pulados: [{ arquivo: basename(caminho), motivo: FORA_DA_ORIGEM }] };
  const lido = await lerArquivoTexto(caminho);
  if (!('texto' in lido)) return { ...base, arquivos: [], pulados: [{ arquivo: basename(caminho), motivo: lido.motivo }] };
  return { ...base, arquivos: [{ caminho: basename(caminho), conteudo: lido.texto }], pulados: [] };
}

/** Agentes de uma pasta `agents/`: cada `*.md` de primeiro nível. */
async function lerAgentes(pasta: string, limites: Limites): Promise<ItemBruto[]> {
  const itens: ItemBruto[] = [];
  if (!(await pastaPermitida(pasta, limites))) return itens;
  for (const nome of await entradas(pasta)) {
    if (nome.startsWith('.') || !nome.endsWith('.md')) continue;
    const info = await statSeguro(join(pasta, nome));
    if (!info?.isFile()) continue;
    const item = await lerArquivoSolto(join(pasta, nome), 'agente', limites);
    if (item) itens.push(item);
  }
  return itens;
}

/** Skills de uma pasta `skills/`: cada `*\/SKILL.md`. */
async function lerSkills(pasta: string, limites: Limites): Promise<ItemBruto[]> {
  const itens: ItemBruto[] = [];
  if (!(await pastaPermitida(pasta, limites))) return itens;
  for (const nome of await entradas(pasta)) {
    if (nome.startsWith('.')) continue;
    const sub = join(pasta, nome);
    if (!(await statSeguro(sub))?.isDirectory()) continue;
    if (!(await pastaPermitida(sub, limites))) continue;
    const item = await lerSkill(sub);
    if (item) itens.push(item);
  }
  return itens;
}

/** Uma pasta qualquer: `.claude/`, `~/.claude/skills`, `~/.claude/agents`, a pasta de uma skill ou de um projeto antigo. */
async function lerPasta(pasta: string, nivel: number, limites: Limites): Promise<ItemBruto[]> {
  if (!(await pastaPermitida(pasta, limites))) return [];
  if ((await statSeguro(join(pasta, 'SKILL.md')))?.isFile()) {
    const skill = await lerSkill(pasta);
    return skill ? [skill] : [];
  }
  const itens: ItemBruto[] = [];
  if (basename(pasta) === 'agents') itens.push(...(await lerAgentes(pasta, limites)));
  else itens.push(...(await lerSkills(pasta, limites)));
  for (const nome of REGRAS) {
    const arquivo = join(pasta, nome);
    if ((await statSeguro(arquivo))?.isFile()) {
      const item = await lerArquivoSolto(arquivo, 'regras', limites);
      if (item) itens.push(item);
    }
  }
  if ((await statSeguro(join(pasta, 'skills')))?.isDirectory()) itens.push(...(await lerSkills(join(pasta, 'skills'), limites)));
  if ((await statSeguro(join(pasta, 'agents')))?.isDirectory()) itens.push(...(await lerAgentes(join(pasta, 'agents'), limites)));
  // A pasta de um projeto antigo: o `.claude/` dela também entra (um nível só).
  if (nivel === 0 && basename(pasta) !== '.claude' && (await statSeguro(join(pasta, '.claude')))?.isDirectory()) {
    itens.push(...(await lerPasta(join(pasta, '.claude'), nivel + 1, limites)));
  }
  return itens;
}

/**
 * Itens de uma origem (pasta ou arquivo absoluto): pasta com `*\/SKILL.md` → skills; `agents/*.md` → agentes;
 * `CLAUDE.md`/`AGENTS.md` solto → regras; uma pasta `.claude/` → as três coisas. Nada fora da origem escolhida
 * entra (links para fora vão para `avisos` ou `pulados`), a não ser na pasta do Claude Code do usuário.
 */
export async function varrerOrigem(caminho: string, avisos: string[] = []): Promise<ItemBruto[]> {
  if (!isAbsolute(caminho)) throw new ErroOrigem(`Use um caminho absoluto: ${caminho}`);
  const absoluto = resolve(caminho);
  const info = await statSeguro(absoluto);
  if (!info) throw new ErroOrigem(`Não foi possível ler ${caminho}.`);
  if (info.isDirectory()) {
    const origem = await realSeguro(absoluto);
    return lerPasta(absoluto, 0, { origem, confiavel: await origemConfiavel(origem), avisos });
  }
  if (!info.isFile()) throw new ErroOrigem(`${caminho} não é pasta nem arquivo.`);
  const nome = basename(absoluto);
  if (REGRAS.has(nome)) return [(await lerArquivoSolto(absoluto, 'regras'))!];
  if (nome === 'SKILL.md') {
    const skill = await lerSkill(dirname(absoluto));
    return skill ? [skill] : [];
  }
  if (nome.endsWith('.md')) {
    const agente = await lerArquivoSolto(absoluto, 'agente');
    return agente ? [agente] : [];
  }
  throw new ErroOrigem(`${caminho} não é uma skill, um agente nem um CLAUDE.md/AGENTS.md.`);
}

// ── o que a análise aponta no texto ─────────────────────────────────────────

/** Caminhos que só existem na máquina de quem escreveu (vão quebrar na cópia). */
const CAMINHO_FIXO = /~\/\.claude\/|\$HOME\/\.claude\/|\$\{HOME\}\/\.claude\/|\/Users\/|\/home\/|\/Volumes\/|[A-Za-z]:\\/;
const CRIA_BRANCH_OU_WORKTREE = /\bgit\s+(worktree\s+add\b|checkout\s+-b\b|switch\s+-c\b|branch\s)/;

const escapar = (texto: string) => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LIMITE_TRECHO = 240;
const cortar = (linha: string) => {
  const t = linha.trim();
  return t.length > LIMITE_TRECHO ? `${t.slice(0, LIMITE_TRECHO - 1)}…` : t;
};

/**
 * Troca, no texto de uma skill, os caminhos absolutos que apontam para a própria pasta dela
 * (`~/.claude/skills/<pasta>/scripts/x.sh`, `/Users/.../skills/<pasta>/x`) pelo caminho relativo à skill.
 */
export function corretorDeCaminhos(item: Pick<ItemBruto, 'tipo' | 'origem' | 'origemReal'>): ((texto: string) => string) | null {
  if (item.tipo !== 'skill') return null;
  const pasta = basename(item.origem);
  const prefixos = new Set([
    `~/.claude/skills/${pasta}`,
    `$HOME/.claude/skills/${pasta}`,
    `\${HOME}/.claude/skills/${pasta}`,
    item.origem.split(sep).join('/'),
    item.origemReal.split(sep).join('/'),
  ]);
  const alternativas = [...prefixos].sort((a, b) => b.length - a.length).map(escapar).join('|');
  const comBarra = new RegExp(`(?:${alternativas})/`, 'g');
  const sozinho = new RegExp(`(?:${alternativas})(?=$|[\\s"'\`)\\]>,;:])`, 'gm');
  return (texto) => texto.replace(comBarra, '').replace(sozinho, '.');
}

export interface Apontamentos {
  caminhosFixos: { arquivo: string; linha: number; trecho: string; sugestao?: string }[];
  criaBranchOuWorktree: { arquivo: string; linha: number; trecho: string }[];
}

const LIMITE_APONTAMENTOS = 100;

/** Linhas com caminhos fixos (e a troca sugerida) e linhas que criam branch ou worktree. */
export function apontar(item: ItemBruto): Apontamentos {
  const corrigir = corretorDeCaminhos(item);
  const caminhosFixos: Apontamentos['caminhosFixos'] = [];
  const criaBranchOuWorktree: Apontamentos['criaBranchOuWorktree'] = [];
  for (const arquivo of item.arquivos) {
    const linhas = arquivo.conteudo.split('\n');
    linhas.forEach((linha, i) => {
      if (CAMINHO_FIXO.test(linha) && caminhosFixos.length < LIMITE_APONTAMENTOS) {
        const trocada = corrigir?.(linha);
        caminhosFixos.push({
          arquivo: arquivo.caminho,
          linha: i + 1,
          trecho: cortar(linha),
          ...(trocada !== undefined && trocada !== linha ? { sugestao: cortar(trocada) } : {}),
        });
      }
      if (CRIA_BRANCH_OU_WORKTREE.test(linha) && criaBranchOuWorktree.length < LIMITE_APONTAMENTOS) {
        criaBranchOuWorktree.push({ arquivo: arquivo.caminho, linha: i + 1, trecho: cortar(linha) });
      }
    });
  }
  return { caminhosFixos, criaBranchOuWorktree };
}

/** `true` se `caminho` está dentro de `pasta` (ou é ela). */
export function dentroDe(pasta: string, caminho: string): boolean {
  const rel = relative(pasta, caminho);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
