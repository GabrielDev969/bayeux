import { z } from 'zod';
import { Linguagem } from './biblioteca.js';
import { Esforco, NomeItem } from './instrucoes.js';
import {
  ARQUIVO_DA_ETAPA,
  ARQUIVOS_RESERVADOS,
  Complexidade,
  NomeEtapa,
  ROTULO_ETAPA,
  TIPO_DA_ETAPA,
  TIPOS_ETAPA,
  TipoEtapa,
  TipoTarefa,
  arquivoPadraoDaEtapa,
  ehEtapaEmbutida,
  etapaBase,
  rotuloPadraoDaEtapa,
  type EtapaEmbutida,
} from './tarefas.js';
import { ModeloAgente, type EconomiaTarefa } from './uso.js';
import { ROTEAMENTO } from '../uso.js';
import { SessaoDetalhe } from './agente.js';

/**
 * Equipes de agentes (v0.10, especificação "Agentes, equipes e orquestração"): cada etapa da tarefa é um
 * agente próprio, numa conversa própria; o orquestrador passa o bastão pelo entregável.
 */

// ── Definição (equipe.yaml) ──────────────────────────────────────────────────

/**
 * Condição para a etapa rodar (ajuste da v0.10). Todas as dadas precisam bater; ausente = sempre roda.
 * `caminhos` confere os lugares da tarefa e, depois da escrita, os arquivos alterados.
 */
export const CondicaoEtapa = z.object({
  complexidade: z.array(Complexidade).min(1).optional(),
  tipos: z.array(TipoTarefa).min(1).optional(),
  caminhos: z.array(z.string().trim().min(1).max(200)).min(1).max(30).optional(),
});
export type CondicaoEtapa = z.infer<typeof CondicaoEtapa>;

const ARQUIVO_ETAPA = /^[a-z0-9][a-z0-9-]{0,59}\.md$/;

/** Uma etapa da equipe, já normalizada (o YAML usa `{ <etapa>: { agente, tipo?, se_reprovar?... } }`). */
export const EtapaEquipe = z.preprocess(
  // Equipes gravadas antes dos tipos (snapshot na orquestração) só tinham etapa e agente.
  (v) => {
    if (!v || typeof v !== 'object') return v;
    const e = v as Record<string, unknown>;
    const id = typeof e.etapa === 'string' ? e.etapa : '';
    return {
      ...e,
      nome: e.nome ?? rotuloPadraoDaEtapa(id),
      tipo: e.tipo ?? (ehEtapaEmbutida(id) ? TIPO_DA_ETAPA[id] : undefined),
      entregavel: e.entregavel ?? arquivoPadraoDaEtapa(id),
    };
  },
  z.object({
    etapa: NomeEtapa,
    /** Nome na tela ("UX e acessibilidade"). */
    nome: z.string().trim().min(1).max(60),
    tipo: TipoEtapa,
    /** Entregável na pasta da tarefa (`ux.md`). */
    entregavel: z.string().regex(ARQUIVO_ETAPA),
    agente: NomeItem,
    /** Julgamento reprovado volta para esta etapa (anterior, de escrita). */
    seReprovar: NomeEtapa.optional(),
    /** Teste com falha volta para esta etapa (anterior, de escrita). */
    seFalhar: NomeEtapa.optional(),
    quando: CondicaoEtapa.optional(),
    /** Instruções só desta etapa, somadas às do agente. */
    instrucoes: z.string().max(4000).optional(),
    /** Repositório da cópia da etapa numa tarefa com vários (v0.12, `expandirPorRepositorio`). */
    repo: z.string().optional(),
  }),
);
export type EtapaEquipe = z.infer<typeof EtapaEquipe>;

export const Equipe = z.object({
  nome: NomeItem,
  linguagens: z.array(Linguagem).default([]),
  etapas: z.array(EtapaEquipe).min(1),
  /** Tarefas desta equipe rodando ao mesmo tempo. */
  maxParalelo: z.number().int().min(1).max(20),
  /** Estouro → Falhou; `null` = sem orçamento. */
  orcamentoPorTarefaUsd: z.number().positive().nullable(),
  /** Retornos (revisão reprovada, teste falho, verificação) antes de Aguardando você. */
  maxRetornos: z.number().int().min(0).max(20),
});
export type Equipe = z.infer<typeof Equipe>;

/** Valor de `tarefas.equipe` para o modo antigo: um agente faz todas as etapas numa conversa. */
export const AGENTE_UNICO = 'agente-unico';
/** Id da equipe padrão do Bayeux (embutida; um item `padrao` do projeto a sobrescreve). */
export const ID_EQUIPE_PADRAO = 'padrao';

function embutida(etapa: EtapaEmbutida, agente: string, extra: Partial<EtapaEquipe> = {}): EtapaEquipe {
  return { etapa, nome: ROTULO_ETAPA[etapa], tipo: TIPO_DA_ETAPA[etapa], entregavel: ARQUIVO_DA_ETAPA[etapa], agente, ...extra };
}

export const EQUIPE_PADRAO: Equipe = {
  nome: ID_EQUIPE_PADRAO,
  linguagens: [],
  etapas: [
    embutida('estudo', 'analista'),
    embutida('execucao', 'dev'),
    embutida('revisao', 'revisor', { seReprovar: 'execucao' }),
    embutida('testes', 'testador', { seFalhar: 'execucao' }),
  ],
  maxParalelo: 3,
  orcamentoPorTarefaUsd: 2,
  maxRetornos: 3,
};

/** Modelos para começar uma equipe no editor (ajuste da v0.10). A padrão do Bayeux continua a de 4 etapas. */
export const MODELOS_EQUIPE = {
  padrao: { rotulo: 'Padrão', descricao: 'Estudo, execução, revisão e testes.', equipe: EQUIPE_PADRAO },
  enxuta: {
    rotulo: 'Enxuta',
    descricao: 'Um dev que estuda e executa na mesma conversa, e a revisão. Gasta menos.',
    equipe: {
      ...EQUIPE_PADRAO,
      nome: 'enxuta',
      etapas: [embutida('execucao', 'dev-completo'), embutida('revisao', 'revisor', { seReprovar: 'execucao' })],
    },
  },
  'com-seguranca': {
    rotulo: 'Com segurança',
    descricao: 'A padrão, com a revisão de segurança antes dos testes.',
    equipe: {
      ...EQUIPE_PADRAO,
      nome: 'com-seguranca',
      etapas: [
        embutida('estudo', 'analista'),
        embutida('execucao', 'dev'),
        embutida('revisao', 'revisor', { seReprovar: 'execucao' }),
        embutida('seguranca', 'revisor-seguranca', { seReprovar: 'execucao' }),
        embutida('testes', 'testador', { seFalhar: 'execucao' }),
      ],
    },
  },
  vazia: { rotulo: 'Vazia', descricao: 'Só a execução: monte o resto.', equipe: { ...EQUIPE_PADRAO, nome: 'nova', etapas: [embutida('execucao', 'dev')] } },
} as const satisfies Record<string, { rotulo: string; descricao: string; equipe: Equipe }>;
export type ModeloEquipe = keyof typeof MODELOS_EQUIPE;

const CorpoEtapaYaml = z.strictObject({
  agente: NomeItem,
  nome: z.string().trim().min(1).max(60).optional(),
  tipo: TipoEtapa.optional(),
  entregavel: z.string().optional(),
  se_reprovar: z.string().optional(),
  se_falhar: z.string().optional(),
  quando: z.strictObject(CondicaoEtapa.shape).optional(),
  instrucoes: z.string().max(4000).optional(),
});

const EquipeYaml = z.looseObject({
  nome: NomeItem,
  linguagens: z.array(Linguagem).optional(),
  etapas: z.array(z.record(z.string(), z.unknown())).min(1, 'A equipe precisa de pelo menos uma etapa.'),
  max_paralelo: z.number().int().min(1).max(20).optional(),
  orcamento_por_tarefa_usd: z.number().positive().nullable().optional(),
  max_retornos: z.number().int().min(0).max(20).optional(),
});

export type ValidacaoEquipe = { ok: true; equipe: Equipe } | { ok: false; erros: string[] };

/** Confere e normaliza o `equipe.yaml` (já lido como objeto). Os agentes existirem é conferido pelo daemon. */
export function validarEquipe(bruto: unknown): ValidacaoEquipe {
  const yaml = EquipeYaml.safeParse(bruto);
  if (!yaml.success) return { ok: false, erros: yaml.error.issues.map((i) => `${i.path.join('.') || 'equipe'}: ${i.message}`) };
  const erros: string[] = [];
  const etapas: EtapaEquipe[] = [];
  yaml.data.etapas.forEach((item, i) => {
    const chaves = Object.keys(item);
    if (chaves.length !== 1) {
      erros.push(`etapas.${i}: cada item tem uma etapa só (ex.: "estudo: { agente: analista }").`);
      return;
    }
    const nome = chaves[0]!;
    const id = NomeEtapa.refine((x) => !x.includes('@'), 'O "@" é reservado para as cópias por repositório.').safeParse(nome);
    if (!id.success) {
      erros.push(`etapas.${i}: "${nome}" não serve como id de etapa. ${id.error.issues[0]?.message ?? ''}`.trim());
      return;
    }
    const corpo = CorpoEtapaYaml.safeParse(item[nome]);
    if (!corpo.success) {
      erros.push(`etapas.${i}.${nome}: ${corpo.error.issues.map((x) => `${x.path.length ? `${x.path.join('.')}: ` : ''}${x.message}`).join('; ')}`);
      return;
    }
    if (etapas.some((e) => e.etapa === id.data)) {
      erros.push(`etapas.${i}: a etapa "${nome}" aparece duas vezes.`);
      return;
    }
    const c = corpo.data;
    const fixo = ehEtapaEmbutida(id.data) ? { tipo: TIPO_DA_ETAPA[id.data], arquivo: ARQUIVO_DA_ETAPA[id.data] } : null;
    if (fixo && c.tipo && c.tipo !== fixo.tipo) {
      erros.push(`etapas.${i}.${nome}: a etapa embutida "${nome}" é sempre do tipo ${fixo.tipo}. Para outro tipo, crie uma etapa com outro id.`);
      return;
    }
    if (fixo && c.entregavel && c.entregavel !== fixo.arquivo) {
      erros.push(`etapas.${i}.${nome}: o entregável da etapa embutida "${nome}" é sempre ${fixo.arquivo}.`);
      return;
    }
    const tipo = c.tipo ?? fixo?.tipo;
    if (!tipo) {
      erros.push(`etapas.${i}.${nome}: diga o tipo da etapa (${TIPOS_ETAPA.join(', ')}).`);
      return;
    }
    const entregavel = c.entregavel ?? arquivoPadraoDaEtapa(id.data);
    if (!ARQUIVO_ETAPA.test(entregavel)) {
      erros.push(`etapas.${i}.${nome}.entregavel: use um nome de arquivo .md simples (ex.: "ux.md").`);
      return;
    }
    if ((ARQUIVOS_RESERVADOS as readonly string[]).includes(entregavel) || etapas.some((e) => e.entregavel === entregavel)) {
      erros.push(`etapas.${i}.${nome}.entregavel: "${entregavel}" já está em uso na pasta da tarefa.`);
      return;
    }
    const e: EtapaEquipe = { etapa: id.data, nome: c.nome ?? rotuloPadraoDaEtapa(id.data), tipo, entregavel, agente: c.agente };
    if (c.quando) e.quando = c.quando;
    if (c.instrucoes?.trim()) e.instrucoes = c.instrucoes.trim();
    for (const [campo, chave, tipoQuePode] of [
      ['se_reprovar', 'seReprovar', 'julgamento'],
      ['se_falhar', 'seFalhar', 'teste'],
    ] as const) {
      const alvo = c[campo];
      if (alvo === undefined) continue;
      if (tipo !== tipoQuePode) {
        erros.push(`etapas.${i}.${nome}.${campo}: só etapas do tipo ${tipoQuePode} usam "${campo}".`);
        continue;
      }
      const anterior = etapas.find((x) => x.etapa === alvo);
      if (!anterior) {
        erros.push(`etapas.${i}.${nome}.${campo}: "${alvo}" precisa ser uma etapa anterior da equipe.`);
        continue;
      }
      if (anterior.tipo !== 'escrita') {
        erros.push(`etapas.${i}.${nome}.${campo}: "${alvo}" precisa ser uma etapa de escrita (quem corrige o código).`);
        continue;
      }
      e[chave] = alvo;
    }
    etapas.push(e);
  });
  if (!erros.length && !etapas.some((e) => e.tipo === 'escrita')) erros.push('etapas: a equipe precisa de pelo menos uma etapa de escrita (quem edita o código).');
  for (const e of etapas) {
    const alvoDeRetorno = etapas.some((x) => x.seReprovar === e.etapa || x.seFalhar === e.etapa);
    if (alvoDeRetorno && e.quando) erros.push(`etapas.${e.etapa}.quando: esta etapa recebe os retornos de outra, então precisa rodar sempre (tire a condição).`);
  }
  if (erros.length) return { ok: false, erros };
  return {
    ok: true,
    equipe: {
      nome: yaml.data.nome,
      linguagens: yaml.data.linguagens ?? [],
      etapas,
      maxParalelo: yaml.data.max_paralelo ?? 3,
      orcamentoPorTarefaUsd: yaml.data.orcamento_por_tarefa_usd ?? null,
      maxRetornos: yaml.data.max_retornos ?? 3,
    },
  };
}

/**
 * Equipe → objeto no formato do `equipe.yaml` (o editor visual grava por aqui e valida com `validarEquipe`).
 * Omite o que é padrão, para o YAML ficar curto.
 */
export function equipeParaYaml(equipe: Equipe): Record<string, unknown> {
  return {
    nome: equipe.nome,
    ...(equipe.linguagens.length ? { linguagens: equipe.linguagens } : {}),
    etapas: equipe.etapas.map((e) => {
      const embutidaAqui = ehEtapaEmbutida(e.etapa);
      const corpo: Record<string, unknown> = { agente: e.agente };
      if (e.nome !== rotuloPadraoDaEtapa(e.etapa)) corpo.nome = e.nome;
      if (!embutidaAqui) corpo.tipo = e.tipo;
      if (e.entregavel !== arquivoPadraoDaEtapa(e.etapa)) corpo.entregavel = e.entregavel;
      if (e.seReprovar) corpo.se_reprovar = e.seReprovar;
      if (e.seFalhar) corpo.se_falhar = e.seFalhar;
      if (e.quando && Object.keys(e.quando).length) corpo.quando = e.quando;
      if (e.instrucoes) corpo.instrucoes = e.instrucoes;
      return { [e.etapa]: corpo };
    }),
    max_paralelo: equipe.maxParalelo,
    orcamento_por_tarefa_usd: equipe.orcamentoPorTarefaUsd,
    max_retornos: equipe.maxRetornos,
  };
}

// ── Condição das etapas ──────────────────────────────────────────────────────

/** Glob simples (`**`, `*`, `?`) → expressão regular, sobre caminhos relativos com `/`. */
export function globParaRegex(glob: string): RegExp {
  let r = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          r += '(?:.*/)?';
        } else r += '.*';
      } else r += '[^/]*';
    } else if (ch === '?') r += '[^/]';
    else r += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${r}$`);
}

export interface TarefaParaCondicao {
  complexidade: Complexidade;
  tipo: TipoTarefa;
  /** Lugares da tarefa e, depois da escrita, os arquivos alterados. */
  arquivos: string[];
}

/** A etapa roda nesta tarefa? Com o motivo, quando não roda (vai para a tela). */
export function etapaRoda(etapa: Pick<EtapaEquipe, 'quando'>, t: TarefaParaCondicao): { roda: true } | { roda: false; motivo: string } {
  const q = etapa.quando;
  if (!q) return { roda: true };
  if (q.complexidade && !q.complexidade.includes(t.complexidade)) return { roda: false, motivo: `só roda em tarefas de complexidade ${q.complexidade.join(' ou ')}` };
  if (q.tipos && !q.tipos.includes(t.tipo)) return { roda: false, motivo: `só roda em tarefas do tipo ${q.tipos.join(' ou ')}` };
  if (q.caminhos) {
    const rs = q.caminhos.map((g) => globParaRegex(g.replace(/^\.\//, '')));
    if (!t.arquivos.some((a) => rs.some((r) => r.test(a)))) return { roda: false, motivo: `só roda quando a tarefa mexe em ${q.caminhos.join(', ')}` };
  }
  return { roda: true };
}

export function etapaDaEquipe(equipe: Equipe, etapa: string): EtapaEquipe | undefined {
  return equipe.etapas.find((e) => e.etapa === etapa);
}

/** Equipe válida ou a padrão. */
export function resolverEquipe(equipe: Equipe | null | undefined): Equipe {
  return equipe ?? EQUIPE_PADRAO;
}

export function proximaEtapa(equipe: Equipe, atual: NomeEtapa): NomeEtapa | null {
  const i = equipe.etapas.findIndex((e) => e.etapa === atual);
  return equipe.etapas[i + 1]?.etapa ?? null;
}

/**
 * Para onde a etapa devolve a tarefa quando reprova ou falha; `null` = ela não devolve (segue em frente).
 * Numa tarefa com vários repositórios, `repositorios` (os que a etapa reprovou) leva à primeira cópia
 * deles; sem (ou nenhum conhecido), à primeira cópia.
 */
export function etapaDeRetorno(equipe: Equipe, atual: NomeEtapa, repositorios?: string[]): NomeEtapa | null {
  const e = equipe.etapas.find((x) => x.etapa === atual);
  const alvo = e?.seReprovar ?? e?.seFalhar ?? null;
  if (!alvo || !repositorios?.length) return alvo;
  const base = etapaBase(alvo);
  return equipe.etapas.find((x) => x.repo && repositorios.includes(x.repo) && etapaBase(x.etapa) === base)?.etapa ?? alvo;
}

/**
 * Entregável da cópia de uma etapa para um repositório (`execucao.md` → `execucao-backend.md`). Com
 * `usados`, um nome já tomado (outro id que vira o mesmo sufixo, corte em 60 letras, entregável de outra
 * etapa) ganha um número (`execucao-backend-2.md`).
 */
export function entregavelDaCopia(entregavel: string, repo: string, usados: ReadonlySet<string> = new Set()): string {
  const sufixo = repo.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'repo';
  const nome = `${entregavel.replace(/\.md$/, '')}-${sufixo}`;
  const cortar = (x: string, max: number) => x.slice(0, max).replace(/-+$/, '');
  let candidato = `${cortar(nome, 60)}.md`;
  for (let n = 2; usados.has(candidato); n++) candidato = `${cortar(nome, 59 - String(n).length)}-${n}.md`;
  return candidato;
}

/**
 * Equipe numa tarefa com vários repositórios (v0.12): cada etapa de escrita vira uma por repositório
 * (`execucao@backend`, `execucao@frontend`), na ordem da tarefa; as outras (estudo, revisão, testes) ficam
 * uma só, vendo todos. Os retornos para uma etapa expandida apontam para a primeira cópia. Com um
 * repositório (ou nenhum), a equipe fica igual.
 */
export function expandirPorRepositorio(equipe: Equipe, repositorios: string[]): Equipe {
  if (repositorios.length <= 1) return equipe;
  const primeira = new Map<string, string>();
  const etapas: EtapaEquipe[] = [];
  const usados = new Set<string>([...ARQUIVOS_RESERVADOS, ...equipe.etapas.map((e) => e.entregavel)]);
  for (const e of equipe.etapas) {
    if (e.tipo !== 'escrita' || e.repo) {
      etapas.push(e);
      continue;
    }
    repositorios.forEach((repo, i) => {
      const etapa = `${e.etapa}@${repo}`;
      if (i === 0) primeira.set(e.etapa, etapa);
      const entregavel = entregavelDaCopia(e.entregavel, repo, usados);
      usados.add(entregavel);
      etapas.push({ ...e, etapa, repo, nome: `${e.nome} · ${repo}`.slice(0, 60), entregavel });
    });
  }
  return {
    ...equipe,
    etapas: etapas.map((e) => ({
      ...e,
      ...(e.seReprovar && primeira.has(e.seReprovar) ? { seReprovar: primeira.get(e.seReprovar)! } : {}),
      ...(e.seFalhar && primeira.has(e.seFalhar) ? { seFalhar: primeira.get(e.seFalhar)! } : {}),
    })),
  };
}

// ── Modelo e esforço por etapa ───────────────────────────────────────────────

const DEGRAUS_ESFORCO: Esforco[] = ['baixo', 'medio', 'alto'];
const DEGRAUS_MODELO: ModeloAgente[] = ['haiku', 'sonnet', 'opus'];

/** Sobe `degraus`: primeiro o esforço (até alto), depois o modelo (até opus). */
export function escalar(r: { modelo: ModeloAgente; esforco: Esforco }, degraus: number): { modelo: ModeloAgente; esforco: Esforco } {
  let { modelo, esforco } = r;
  for (let i = 0; i < degraus; i++) {
    const ie = DEGRAUS_ESFORCO.indexOf(esforco);
    if (ie >= 0 && ie < DEGRAUS_ESFORCO.length - 1) {
      esforco = DEGRAUS_ESFORCO[ie + 1]!;
      continue;
    }
    const im = DEGRAUS_MODELO.indexOf(modelo);
    if (im >= 0 && im < DEGRAUS_MODELO.length - 1) {
      modelo = DEGRAUS_MODELO[im + 1]!;
      continue;
    }
    break;
  }
  return { modelo, esforco };
}

/** Um modelo abaixo (perto do limite, para etapas rotineiras). */
export function modeloMenor(m: ModeloAgente): ModeloAgente {
  if (m === 'fable') return 'opus';
  const i = DEGRAUS_MODELO.indexOf(m);
  return DEGRAUS_MODELO[Math.max(0, i - 1)]!;
}

/** Falhas na mesma etapa para subir um degrau (especificação: "duas falhas na mesma etapa"). */
export const FALHAS_POR_DEGRAU = 2;

export interface EntradaRoteamentoEtapa {
  etapa: NomeEtapa;
  tipo: TipoEtapa;
  complexidade: Complexidade;
  /** Modelo e esforço do cabeçalho do agente; `null` = segue a complexidade. */
  agente: { modelo: ModeloAgente | null; esforco: Esforco | null };
  /** Escolha da tarefa (vale na execução). */
  escolha: Pick<EconomiaTarefa, 'modelo' | 'esforco'> | null;
  /** Reprovações e falhas já acumuladas nesta etapa. */
  falhas: number;
  /** Alguma janela da conta passou de 80%. */
  pertoDoLimite: boolean;
}

export interface RoteamentoEtapa {
  modelo: ModeloAgente;
  esforco: Esforco;
  /** Degraus subidos pela escalada. */
  degrau: number;
  /** Desceu um modelo por estar perto do limite. */
  reduzido: boolean;
}

/** Etapas rotineiras: perto do limite descem um modelo. O estudo só quando a tarefa é simples. */
function rotineira(tipo: TipoEtapa, complexidade: Complexidade): boolean {
  return tipo === 'teste' || (tipo === 'leitura' && complexidade === 'simples');
}

export function rotearEtapa(e: EntradaRoteamentoEtapa): RoteamentoEtapa {
  const linha = ROTEAMENTO[e.complexidade];
  const daTarefa = e.tipo === 'escrita' ? e.escolha : null;
  const modeloBase = daTarefa?.modelo ?? e.agente.modelo ?? linha.modelo;
  const base = {
    // Estudo de tarefa simples não precisa do modelo do agente: um abaixo basta (economia por padrão).
    modelo: e.tipo === 'leitura' && e.complexidade === 'simples' && modeloBase !== 'haiku' ? modeloMenor(modeloBase) : modeloBase,
    esforco: daTarefa?.esforco ?? e.agente.esforco ?? linha.esforco,
  };
  const degrau = Math.floor(e.falhas / FALHAS_POR_DEGRAU);
  const subido = escalar(base, degrau);
  const reduzir = e.pertoDoLimite && degrau === 0 && rotineira(e.tipo, e.complexidade) && subido.modelo !== 'haiku';
  return {
    modelo: reduzir ? modeloMenor(subido.modelo) : subido.modelo,
    esforco: subido.esforco,
    degrau,
    reduzido: reduzir,
  };
}

// ── Áreas do grafo (travas) ──────────────────────────────────────────────────

function pastaDe(arquivo: string): string {
  const i = arquivo.lastIndexOf('/');
  return i < 0 ? '.' : arquivo.slice(0, i);
}

/**
 * Áreas que a tarefa ocupa: o módulo do grafo cuja pasta contém cada arquivo dos lugares da tarefa;
 * fora de módulo, a pasta do arquivo. Duas tarefas com uma área em comum não rodam ao mesmo tempo.
 */
export function areasDaTarefa(arquivos: string[], modulos: { nome: string; pasta: string }[]): string[] {
  const areas = new Set<string>();
  for (const arquivo of arquivos) {
    const modulo = modulos
      .filter((m) => arquivo === m.pasta || arquivo.startsWith(`${m.pasta}/`))
      .sort((a, b) => b.pasta.length - a.pasta.length)[0];
    areas.add(modulo ? `modulo:${modulo.nome}` : `pasta:${pastaDe(arquivo)}`);
  }
  return [...areas].sort();
}

/** "checkout" de `modulo:checkout`, "apps/web/app" de `pasta:apps/web/app`. */
export function rotuloArea(area: string): string {
  // No workspace (v0.12) a área leva o repositório na frente: `wave-front:modulo:checkout` → "wave-front/checkout".
  const m = /^(?:([^:]+):)?(?:modulo|pasta):(.*)$/s.exec(area);
  return m ? (m[1] ? `${m[1]}/${m[2]}` : m[2]!) : area;
}

// ── Estado da orquestração (API) ─────────────────────────────────────────────

/**
 * - `fila`: esperando vaga (simultâneos da máquina ou da equipe);
 * - `bloqueada`: uma área do grafo está com outra tarefa;
 * - `rodando`: um agente da equipe está na vez (ou entre etapas);
 * - `pausada-limite`: pausada perto do limite, volta em `retomarEm`;
 * - `aguardando`: passou de `max_retornos` ou foi interrompida; espera o usuário;
 * - `concluida`: a última etapa entregou para revisão;
 * - `falhou`: orçamento estourado ou erro;
 * - `assumida`: o usuário encerrou a equipe e ficou com a tarefa.
 */
export const ESTADOS_ORQUESTRACAO = [
  'fila',
  'bloqueada',
  'rodando',
  'pausada-limite',
  'aguardando',
  'concluida',
  'falhou',
  'assumida',
] as const;
export const EstadoOrquestracao = z.enum(ESTADOS_ORQUESTRACAO);
export type EstadoOrquestracao = z.infer<typeof EstadoOrquestracao>;

/** Estados que ocupam vaga e travam áreas. */
export const ESTADOS_ATIVOS: readonly EstadoOrquestracao[] = ['rodando'];

export const RodadaEtapa = z.object({
  sessaoId: z.uuid(),
  etapa: NomeEtapa,
  nome: z.string(),
  tipo: TipoEtapa,
  agente: z.string(),
  rodada: z.number().int().positive(),
  modelo: z.string().nullable(),
  esforco: z.string().nullable(),
  degrau: z.number().int().nonnegative(),
  estado: z.string(),
  /** `aprovado`, `reprovado` ou `null` (etapa sem julgamento ou ainda rodando). */
  resultado: z.enum(['aprovado', 'reprovado']).nullable(),
  motivo: z.string().nullable(),
  custoUsd: z.number().nonnegative(),
  criadaEm: z.iso.datetime(),
});
export type RodadaEtapa = z.infer<typeof RodadaEtapa>;

export const Orquestracao = z.object({
  tarefaId: z.uuid(),
  projetoId: z.uuid(),
  equipe: Equipe,
  estado: EstadoOrquestracao,
  etapa: NomeEtapa.nullable(),
  /** Nome da etapa da vez na tela ("UX e acessibilidade"). */
  nomeEtapa: z.string().nullable().default(null),
  agente: z.string().nullable(),
  rodada: z.number().int().nonnegative(),
  retornos: z.number().int().nonnegative(),
  /** Conversa do agente da vez (a que recebe as mensagens do usuário). */
  sessaoId: z.uuid().nullable(),
  /**
   * Os testes do projeto passaram na verificação do daemon depois da última execução: a etapa de testes
   * por IA é pulada e a etapa antes dela entrega para revisão.
   */
  testesVerificados: z.boolean(),
  /** Manifestos e lockfiles alterados pelo agente: a verificação espera o usuário liberar (D-018). */
  verificacaoPendente: z.array(z.string()).nullable().default(null),
  /** Degrau de escalada do agente da vez (0 = o modelo e o esforço do agente). */
  degrau: z.number().int().nonnegative(),
  /** Reprovações e falhas por etapa (escalada). */
  falhas: z.record(z.string(), z.number().int().nonnegative()),
  custoUsd: z.number().nonnegative(),
  /** Tarefa e área que bloqueiam esta. */
  bloqueadaPor: z.object({ tarefaId: z.uuid(), codigo: z.string(), area: z.string() }).nullable(),
  /** Posição na fila (1 = próxima), quando `fila`. */
  posicaoFila: z.number().int().positive().nullable(),
  retomarEm: z.iso.datetime().nullable(),
  /** Última mensagem do orquestrador (motivo do retorno, do bloqueio, da pausa). */
  aviso: z.string().nullable(),
  rodadas: z.array(RodadaEtapa),
  atualizadaEm: z.iso.datetime(),
});
export type Orquestracao = z.infer<typeof Orquestracao>;

/** Resumo para o quadro (cartão do Kanban). */
export const ResumoOrquestracao = Orquestracao.pick({
  tarefaId: true,
  estado: true,
  etapa: true,
  nomeEtapa: true,
  agente: true,
  rodada: true,
  retornos: true,
  bloqueadaPor: true,
  posicaoFila: true,
  retomarEm: true,
  degrau: true,
});
export type ResumoOrquestracao = z.infer<typeof ResumoOrquestracao>;

export const MensagemQuadro = z.object({
  id: z.uuid(),
  projetoId: z.uuid(),
  tarefaId: z.uuid(),
  /** Agente que perguntou (`T-012/dev`). */
  de: z.string(),
  /** Agente perguntado. */
  para: z.string(),
  texto: z.string(),
  resposta: z.string().nullable(),
  custoUsd: z.number().nonnegative(),
  em: z.iso.datetime(),
});
export type MensagemQuadro = z.infer<typeof MensagemQuadro>;

export const LinhaQuadro = z.object({
  tarefaId: z.uuid(),
  codigo: z.string(),
  titulo: z.string(),
  status: z.string(),
  orquestracao: ResumoOrquestracao.nullable(),
  areas: z.array(z.string()),
});
export type LinhaQuadro = z.infer<typeof LinhaQuadro>;

export const Quadro = z.object({
  tarefas: z.array(LinhaQuadro),
  mensagens: z.array(MensagemQuadro),
});
export type Quadro = z.infer<typeof Quadro>;

export const MudarEquipeTarefa = z.object({
  /** Id da equipe do projeto, `agente-unico` ou `null` (a do projeto, senão a padrão). */
  equipe: z.string().min(1).max(100).nullable().optional(),
  urgente: z.boolean().optional(),
});
export type MudarEquipeTarefa = z.infer<typeof MudarEquipeTarefa>;

export const EquipeDoProjeto = z.object({
  /** Equipe padrão do projeto (`bayeux.json` → `equipe`); `null` = a do Bayeux. */
  padrao: z.string().nullable(),
  /** Equipes do projeto (`.bayeux/equipes/*.yaml`), com erros de validação e o texto (aba YAML). */
  equipes: z.array(z.object({ id: z.string(), equipe: Equipe.nullable(), erros: z.array(z.string()), yaml: z.string().default('') })),
  embutida: Equipe,
});

// ── Editar equipes e agentes (ajuste da v0.10) ───────────────────────────────

/** Gravar uma equipe do projeto: pelo editor visual (`equipe`) ou pela aba YAML (`yaml`). */
export const SalvarEquipe = z
  .object({ equipe: Equipe.optional(), yaml: z.string().max(100_000).optional() })
  .refine((c) => (c.equipe === undefined) !== (c.yaml === undefined), 'Mande `equipe` ou `yaml`.');
export type SalvarEquipe = z.infer<typeof SalvarEquipe>;

/** Criar uma equipe no projeto a partir de um modelo ou de outra equipe. */
export const NovaEquipe = z.object({
  id: NomeItem,
  modelo: z.enum(Object.keys(MODELOS_EQUIPE) as [ModeloEquipe, ...ModeloEquipe[]]).optional(),
  /** Id de uma equipe do projeto para duplicar. */
  copiarDe: NomeItem.optional(),
});
export type NovaEquipe = z.infer<typeof NovaEquipe>;

export const ValidarEquipeYaml = z.object({ yaml: z.string().max(100_000) });
export type ValidarEquipeYaml = z.infer<typeof ValidarEquipeYaml>;

export const ResultadoValidacaoEquipe = z.object({
  equipe: Equipe.nullable(),
  erros: z.array(z.string()),
  /** O texto no formato do YAML (o formulário mostra a mesma equipe que a aba YAML). */
  yaml: z.string(),
});
export type ResultadoValidacaoEquipe = z.infer<typeof ResultadoValidacaoEquipe>;

/**
 * Agente que as equipes podem usar: embutido, do projeto ou embutido personalizado (arquivo do projeto com
 * o mesmo id). `texto` é o arquivo no formato neutro (o editor mostra em formulário e em texto).
 */
export const AgenteDaEquipe = z.object({
  id: z.string(),
  origem: z.enum(['embutido', 'projeto', 'personalizado']),
  papel: z.string(),
  /** `null` = segue a complexidade da tarefa. */
  modelo: z.string().nullable(),
  esforco: z.string().nullable(),
  maxVoltas: z.number().int().nullable(),
  skills: z.array(z.string()),
  docs: z.array(z.string()),
  mcp: z.array(z.string()),
  /** Equipes do projeto (e a do Bayeux) que usam o agente. */
  usadoEm: z.array(z.string()),
  texto: z.string(),
  /** Arquivo do projeto inválido (o embutido de mesmo nome, se houver, roda no lugar). */
  erro: z.string().nullable(),
});
export type AgenteDaEquipe = z.infer<typeof AgenteDaEquipe>;

/** Agentes e o que o formulário oferece para escolher (skills, pacotes de docs, conjuntos MCP). */
export const AgentesDoProjeto = z.object({
  agentes: z.array(AgenteDaEquipe),
  skills: z.array(z.object({ id: z.string(), descricao: z.string() })),
  docs: z.array(z.string()),
  conjuntosMcp: z.array(z.object({ id: z.string(), nome: z.string() })),
});
export type AgentesDoProjeto = z.infer<typeof AgentesDoProjeto>;

export const SalvarAgente = z.object({ texto: z.string().min(1).max(100_000) });
export type SalvarAgente = z.infer<typeof SalvarAgente>;
export type EquipeDoProjeto = z.infer<typeof EquipeDoProjeto>;

export const MudarEquipePadrao = z.object({ padrao: z.string().min(1).max(100).nullable() });
export type MudarEquipePadrao = z.infer<typeof MudarEquipePadrao>;

// ── Verificação determinística ───────────────────────────────────────────────

export const ComandoVerificacao = z.object({
  nome: z.string().trim().min(1).max(60),
  /** Programa e argumentos, sem shell (`["pnpm", "lint"]`). */
  argv: z.array(z.string().min(1).max(500)).min(1).max(30),
});
export type ComandoVerificacao = z.infer<typeof ComandoVerificacao>;

export const ConfigVerificacao = z.object({
  /** Comandos confirmados pelo usuário; vazio = a verificação não roda. */
  comandos: z.array(ComandoVerificacao).max(10).default([]),
  gitleaks: z.boolean().default(true),
  audit: z.boolean().default(true),
});
export type ConfigVerificacao = z.infer<typeof ConfigVerificacao>;

export const VerificacaoDoProjeto = z.object({
  config: ConfigVerificacao,
  /** `null` = nunca confirmada. */
  confirmadaEm: z.iso.datetime().nullable(),
  detectados: z.array(ComandoVerificacao),
  ferramentas: z.object({ gitleaks: z.boolean(), audit: z.string().nullable() }),
});
export type VerificacaoDoProjeto = z.infer<typeof VerificacaoDoProjeto>;

export const ResultadoComando = z.object({
  nome: z.string(),
  comando: z.string(),
  ok: z.boolean(),
  codigo: z.number().int().nullable(),
  duracaoMs: z.number().int().nonnegative(),
  saida: z.string(),
});
export type ResultadoComando = z.infer<typeof ResultadoComando>;

// ── Iniciar a tarefa (equipe ou agente único) ────────────────────────────────

export const IniciarTarefa = z
  .object({
    modo: z.enum(['perguntar', 'aceitar-edicoes', 'plano', 'auto']).default('aceitar-edicoes'),
    contaId: z.uuid().optional(),
    /** Troca a equipe antes de iniciar (`agente-unico` = um agente faz tudo); ausente = a da tarefa. */
    equipe: z.string().min(1).max(100).optional(),
  })
  .prefault({});
export type IniciarTarefa = z.infer<typeof IniciarTarefa>;

/** Resposta de `POST .../tarefas/:id/iniciar`: a orquestração (com equipe) e a conversa da vez, se já começou. */
export const IniciarResposta = z.object({
  orquestracao: Orquestracao.nullable(),
  sessao: SessaoDetalhe.nullable(),
});
export type IniciarResposta = z.infer<typeof IniciarResposta>;
