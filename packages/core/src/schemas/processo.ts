import { z } from 'zod';
import { parse, stringify } from 'yaml';
import { NomeItem } from './instrucoes.js';
import { CondicaoEtapa } from './equipes.js';

/**
 * Processo de entrega por projeto (v0.14, D-026): a lista de passos que a tarefa percorre até o PR,
 * em `processo.yaml`. Sem o arquivo vale `PROCESSO_PADRAO`, que é o fluxo da v0.13.
 */

export const QUEM_PASSO = ['bayeux', 'agente', 'equipe', 'usuario'] as const;
export const QuemPasso = z.enum(QUEM_PASSO);
export type QuemPasso = z.infer<typeof QuemPasso>;

export const ACOES_BAYEUX = ['preparar-git', 'publicar', 'tirar-rascunho'] as const;
export const ACOES_USUARIO = ['aprovar-entrega', 'confirmar'] as const;
export const AcaoPasso = z.enum([...ACOES_BAYEUX, ...ACOES_USUARIO]);
export type AcaoPasso = z.infer<typeof AcaoPasso>;

export const TIPOS_PROVA = ['prints', 'video', 'saida-testes', 'nenhuma'] as const;
export const TipoProva = z.enum(TIPOS_PROVA);
export type TipoProva = z.infer<typeof TipoProva>;

export const CAMPOS_PASSO = ['responsavel', 'inicio', 'entrega', 'prioridade', 'tamanho', 'pontos', 'labels'] as const;
export const CampoPasso = z.enum(CAMPOS_PASSO);
export type CampoPasso = z.infer<typeof CampoPasso>;

/** Agente que roda uma skill do passo "agente" quando o passo não escolhe outro (registrado na Task 6). */
export const AGENTE_EXECUTOR_SKILL = 'executor-de-skill';

export const IdPasso = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Use letras minúsculas, números e hífens (ex.: "codigo", "pegar-issue").');

const camposDoPasso = {
  quem: QuemPasso,
  acao: AcaoPasso.optional(),
  skill: NomeItem.optional(),
  agente: NomeItem.optional(),
  equipe: NomeItem.optional(),
  texto: z.string().max(2000).optional(),
  rascunho: z.boolean().optional(),
  coluna: z.string().trim().min(1).max(100).optional(),
  colunaAoTerminar: z.string().trim().min(1).max(100).optional(),
  campos: z.array(CampoPasso).default([]),
  trava: z.boolean().optional(),
  provas: z.array(TipoProva).default([]),
  quando: CondicaoEtapa.optional(),
  gatilho: z.literal('revisao-no-pr').optional(),
};

/** Um passo, já normalizado (o YAML usa `{ <id>: { quem, ... } }`). Sem `nome`, vale o id. */
export const PassoProcesso = z.preprocess(
  (v) => {
    if (!v || typeof v !== 'object') return v;
    const p = v as Record<string, unknown>;
    return { ...p, nome: p.nome ?? p.id };
  },
  z.object({ id: IdPasso, nome: z.string().trim().min(1).max(60), ...camposDoPasso }),
);
export type PassoProcesso = z.infer<typeof PassoProcesso>;

export const Processo = z.object({
  nome: z.string().trim().min(1).max(60),
  /** Trava de aprovação: com ela ligada, nada chega ao GitHub sem o sim do usuário. */
  trava: z.boolean().default(true),
  /** Só começa com o pedido aceito na conversa (§8 do desenho). */
  pedidoAceito: z.boolean().default(false),
  passos: z.array(PassoProcesso).min(1, 'O processo precisa de pelo menos um passo.').max(30),
});
export type Processo = z.infer<typeof Processo>;

const CorpoPassoYaml = z.strictObject({
  nome: z.string().trim().min(1).max(60).optional(),
  ...camposDoPasso,
  quando: z.strictObject(CondicaoEtapa.shape).optional(),
});

export const ProcessoYaml = z.strictObject({
  nome: z.string().trim().min(1).max(60),
  trava: z.boolean().optional(),
  pedidoAceito: z.boolean().optional(),
  passos: z.array(z.record(IdPasso, z.unknown())).min(1, 'O processo precisa de pelo menos um passo.').max(30),
});

export const PROCESSO_PADRAO: Processo = {
  nome: 'Padrão do Bayeux',
  trava: true,
  pedidoAceito: false,
  passos: [
    { id: 'codigo', nome: 'Código', quem: 'equipe', campos: [], provas: [] },
    { id: 'aprovacao', nome: 'Aprovação', quem: 'usuario', acao: 'aprovar-entrega', campos: [], provas: [] },
    { id: 'publicar', nome: 'Publicar', quem: 'bayeux', acao: 'publicar', campos: [], provas: [] },
  ],
};

/** A trava vale do passo, se ele disser; senão, do processo. */
export function travaDoPasso(p: Processo, passo: PassoProcesso): boolean {
  return passo.trava ?? p.trava;
}

export type ContextoProcesso = { skills: string[]; agentes: string[]; equipes: string[]; colunas: string[] | null };

/** Confere o processo (já normalizado). Skill ou coluna desconhecida é aviso: podem vir de fora do projeto. */
export function validarProcesso(p: Processo, ctx: ContextoProcesso): { erros: string[]; avisos: string[] } {
  const erros: string[] = [];
  const avisos: string[] = [];
  const vistos = new Set<string>();
  let temEquipe = false;
  let aprovou = false;
  let publicou = false;
  let entregou = false;
  p.passos.forEach((s, i) => {
    const onde = `passos.${i}.${s.id}`;
    if (vistos.has(s.id)) erros.push(`${onde}: o passo "${s.id}" aparece duas vezes.`);
    vistos.add(s.id);
    if (s.acao) {
      const permitidas: readonly string[] = s.quem === 'bayeux' ? ACOES_BAYEUX : s.quem === 'usuario' ? ACOES_USUARIO : [];
      if (!permitidas.includes(s.acao)) erros.push(`${onde}.acao: "${s.acao}" não existe para quem "${s.quem}".`);
    } else if (s.quem === 'bayeux' || s.quem === 'usuario') {
      erros.push(`${onde}.acao: diga a ação do passo (${(s.quem === 'bayeux' ? ACOES_BAYEUX : ACOES_USUARIO).join(', ')}).`);
    }
    if (s.rascunho !== undefined && s.acao !== 'publicar') erros.push(`${onde}.rascunho: só o passo "publicar" usa rascunho.`);
    if (s.quem === 'agente' && !s.skill && !s.texto) avisos.push(`${onde}: passo de agente sem skill nem texto; o agente não terá o que fazer.`);
    if (s.skill && !ctx.skills.includes(s.skill)) avisos.push(`${onde}.skill: "${s.skill}" não foi achada no projeto (pode vir de ~/.claude/skills).`);
    if (s.agente && !ctx.agentes.includes(s.agente)) erros.push(`${onde}.agente: o agente "${s.agente}" não existe no projeto.`);
    if (s.equipe) {
      if (s.quem !== 'equipe') erros.push(`${onde}.equipe: só o passo "equipe" escolhe equipe.`);
      else if (!ctx.equipes.includes(s.equipe)) erros.push(`${onde}.equipe: a equipe "${s.equipe}" não existe.`);
    }
    if (ctx.colunas) {
      for (const c of [s.coluna, s.colunaAoTerminar]) {
        if (c && !ctx.colunas.includes(c)) avisos.push(`${onde}: a coluna "${c}" não existe no quadro ligado.`);
      }
    }
    if (s.quem === 'equipe') {
      if (temEquipe) erros.push(`${onde}: só pode haver um passo "equipe".`);
      temEquipe = true;
    }
    if (s.gatilho && !publicou) erros.push(`${onde}.gatilho: o gatilho "${s.gatilho}" só vale depois de um passo "publicar".`);
    if (s.quem === 'equipe' || s.quem === 'agente') entregou = true;
    if (s.acao === 'aprovar-entrega') {
      // Sem um passo que entrega antes, não há o que aprovar (e a pergunta da entrega não tem conversa onde abrir).
      if (!entregou) erros.push(`${onde}: a aprovação precisa vir depois de um passo que entrega (equipe ou agente).`);
      aprovou = true;
    }
    if (s.acao === 'publicar' || s.acao === 'tirar-rascunho') {
      if (!aprovou) {
        if (travaDoPasso(p, s)) {
          erros.push(`${onde}: "${s.acao}" com a trava ligada precisa de um passo "aprovar-entrega" antes dele (ou desligue a trava neste passo).`);
        } else {
          avisos.push(`${onde}: este passo ${s.acao === 'publicar' ? 'publica' : 'tira o PR de rascunho'} sem perguntar.`);
        }
      }
      if (s.acao === 'publicar') publicou = true;
      // Com a trava ligada, cada publicação consome a aprovação.
      if (travaDoPasso(p, s)) aprovou = false;
    }
  });
  avisos.push(...mudancasDepoisDaAprovacao(p));
  return { erros, avisos };
}

const publica = (s: PassoProcesso) => s.acao === 'publicar' || s.acao === 'tirar-rascunho';

/**
 * Passo `agente` ou `equipe` entre um `aprovar-entrega` e o `publicar`/`tirar-rascunho` seguinte com a trava ligada: ele
 * pode mudar o worktree, a assinatura da prévia deixa de bater e a publicação pede a aprovação de novo.
 */
function mudancasDepoisDaAprovacao(p: Processo): string[] {
  const avisos: string[] = [];
  p.passos.forEach((s, i) => {
    if (s.quem !== 'agente' && s.quem !== 'equipe') return;
    const antes = p.passos.slice(0, i);
    const aprovacao = antes.map((x) => x.acao).lastIndexOf('aprovar-entrega');
    if (aprovacao < 0) return;
    // Uma publicação com trava entre a aprovação e o passo já consumiu o sim.
    if (antes.slice(aprovacao + 1).some((x) => publica(x) && travaDoPasso(p, x))) return;
    const proxima = p.passos.slice(i + 1).find(publica);
    if (proxima && travaDoPasso(p, proxima)) {
      avisos.push(`passos.${i}.${s.id}: este passo muda o código depois da aprovação; a publicação vai pedir aprovação de novo.`);
    }
  });
  return avisos;
}

/** Processo → texto do `processo.yaml` (omite o que é padrão, para ficar curto). */
export function processoParaYaml(p: Processo): string {
  const obj = {
    nome: p.nome,
    trava: p.trava,
    pedidoAceito: p.pedidoAceito,
    passos: p.passos.map((s) => {
      const corpo: Record<string, unknown> = {};
      const { id, nome, campos, provas, ...resto } = s;
      if (nome !== id) corpo.nome = nome;
      for (const [k, v] of Object.entries(resto)) if (v !== undefined) corpo[k] = v;
      if (campos.length) corpo.campos = campos;
      if (provas.length) corpo.provas = provas;
      return { [id]: corpo };
    }),
  };
  return stringify(obj);
}

function mensagens(erro: z.ZodError, prefixo = ''): string[] {
  return erro.issues.map((i) => `${[prefixo, ...i.path].filter((x) => x !== '').join('.') || 'processo'}: ${i.message}`);
}

/** Lê o texto do `processo.yaml`. Lança `Error` com as mensagens de validação. */
export function lerProcessoYaml(texto: string): Processo {
  let bruto: unknown;
  try {
    bruto = parse(texto);
  } catch (e) {
    throw new Error(`processo.yaml: o YAML não pôde ser lido. ${(e as Error).message}`, { cause: e });
  }
  const yaml = ProcessoYaml.safeParse(bruto);
  if (!yaml.success) throw new Error(mensagens(yaml.error).join('\n'));
  const erros: string[] = [];
  const passos: unknown[] = [];
  yaml.data.passos.forEach((item, i) => {
    const chaves = Object.keys(item);
    if (chaves.length !== 1) {
      erros.push(`passos.${i}: cada item tem um passo só (ex.: "codigo: { quem: equipe }").`);
      return;
    }
    const id = chaves[0]!;
    const corpo = CorpoPassoYaml.safeParse(item[id]);
    if (!corpo.success) {
      erros.push(...mensagens(corpo.error, `passos.${i}.${id}`));
      return;
    }
    passos.push({ ...corpo.data, id });
  });
  if (erros.length) throw new Error(erros.join('\n'));
  const r = Processo.safeParse({ nome: yaml.data.nome, trava: yaml.data.trava, pedidoAceito: yaml.data.pedidoAceito, passos });
  if (!r.success) throw new Error(mensagens(r.error).join('\n'));
  return r.data;
}

// ── Trechos de skills que conflitam com o processo (Task 8) ──────────────────

export const MOTIVOS_CONFLITO = ['worktree', 'branch', 'push', 'pr', 'github'] as const;
export const MotivoConflito = z.enum(MOTIVOS_CONFLITO);
export type MotivoConflito = z.infer<typeof MotivoConflito>;

/** Nota mostrada ao lado de cada trecho: no processo, o Bayeux faz isso (a skill nunca é reescrita, D-023). */
export const NOTA_CONFLITO = 'este passo é do Bayeux no processo';

export const TrechoConflito = z.object({ linha: z.number().int().positive(), trecho: z.string(), motivo: MotivoConflito });
export type TrechoConflito = z.infer<typeof TrechoConflito>;

export const ConflitosDaSkill = z.object({ skill: z.string(), trechos: z.array(TrechoConflito) });
export type ConflitosDaSkill = z.infer<typeof ConflitosDaSkill>;

/** Resposta de `POST /projetos/:id/processo/proposta`: a proposta validada, ainda não gravada. */
export const PropostaProcesso = z.object({
  processo: Processo,
  yaml: z.string(),
  avisos: z.array(z.string()),
  conflitos: z.array(ConflitosDaSkill),
});
export type PropostaProcesso = z.infer<typeof PropostaProcesso>;

/** Resposta de `GET/PUT /projetos/:id/processo`: o processo (o do arquivo ou o padrão) com os avisos e os conflitos. */
export const ProcessoDoProjeto = z.object({
  processo: Processo,
  padrao: z.boolean(),
  avisos: z.array(z.string()),
  conflitos: z.array(ConflitosDaSkill),
});
export type ProcessoDoProjeto = z.infer<typeof ProcessoDoProjeto>;

// ── Andamento por tarefa ─────────────────────────────────────────────────────

export const EstadoPasso = z.enum(['pendente', 'esperando-gatilho', 'rodando', 'aguardando-usuario', 'concluido', 'falhou', 'pulado']);
export type EstadoPasso = z.infer<typeof EstadoPasso>;

export const RevisaoRetida = z.object({
  numero: z.number().int(),
  itens: z.array(z.object({ id: z.number().int(), tipo: z.enum(['revisao', 'conversa', 'linha']), autor: z.string(), motivo: z.string() })),
});
export type RevisaoRetida = z.infer<typeof RevisaoRetida>;

export const AndamentoProcesso = z.object({
  /** Cópia congelada quando a tarefa começou. */
  processo: Processo,
  /** Sem `processo.yaml`: vale o processo padrão. */
  padrao: z.boolean(),
  passoAtual: z.string().nullable(),
  passos: z.array(
    z.object({
      id: z.string(),
      estado: EstadoPasso,
      rodadas: z.number().int().nonnegative(),
      iniciadoEm: z.string().nullable(),
      terminadoEm: z.string().nullable(),
      aviso: z.string().nullable(),
      /** Revisão no PR que não acordou o passo (de fora ou suspeita): só quem, o quê e por quê, nunca o texto dela. */
      retida: RevisaoRetida.optional(),
    }),
  ),
});
export type AndamentoProcesso = z.infer<typeof AndamentoProcesso>;
