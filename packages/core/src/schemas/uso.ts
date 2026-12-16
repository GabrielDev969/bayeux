import { z } from 'zod';
import { Esforco } from './instrucoes.js';

// ── Modelo e esforço ─────────────────────────────────────────────────────────

/** Modelos que o usuário escolhe para uma tarefa (apelidos do Claude Code). */
export const MODELOS_AGENTE = ['haiku', 'sonnet', 'opus', 'fable'] as const;
export const ModeloAgente = z.enum(MODELOS_AGENTE);
export type ModeloAgente = z.infer<typeof ModeloAgente>;

/** Modelo, esforço e servidores MCP de uma tarefa; `null` = automático (complexidade) ou padrão do projeto. */
export const EconomiaTarefa = z.object({
  modelo: ModeloAgente.nullable(),
  esforco: Esforco.nullable(),
  mcps: z.array(z.string().min(1)).nullable(),
});
export type EconomiaTarefa = z.infer<typeof EconomiaTarefa>;

/** `PATCH .../economia`: só os campos enviados mudam. */
export const MudarEconomiaTarefa = EconomiaTarefa.partial();
export type MudarEconomiaTarefa = z.infer<typeof MudarEconomiaTarefa>;

/** Modelo e esforço com que a próxima conversa da tarefa vai rodar. */
export const Roteamento = z.object({
  modelo: ModeloAgente,
  esforco: Esforco,
  /** Veio da tabela pela complexidade (não foi escolhido à mão). */
  automatico: z.boolean(),
});
export type Roteamento = z.infer<typeof Roteamento>;

// ── Registro de uso ──────────────────────────────────────────────────────────

export const ETAPAS_USO = [
  'estudo',
  'execucao',
  'revisao',
  'testes',
  'conversa',
  'resumo-grafo',
  'verificacao-limites',
  'pacote-docs',
  'ci',
  'item-biblioteca',
  'importacao',
  'assistente',
  'bay',
  'bay-confirmacao',
] as const;
export const EtapaUso = z.enum(ETAPAS_USO);
export type EtapaUso = z.infer<typeof EtapaUso>;

export const RegistroUso = z.object({
  id: z.string(),
  contaId: z.string(),
  projetoId: z.string().nullable(),
  tarefaId: z.string().nullable(),
  sessaoId: z.string().nullable(),
  etapa: EtapaUso,
  tipoTarefa: z.string().nullable(),
  complexidade: z.string().nullable(),
  modelo: z.string(),
  esforco: z.string().nullable(),
  tokensEntrada: z.number().int().nonnegative(),
  tokensSaida: z.number().int().nonnegative(),
  tokensCacheLido: z.number().int().nonnegative(),
  tokensCacheCriado: z.number().int().nonnegative(),
  custoUsd: z.number().nonnegative(),
  estimado: z.boolean(),
  resultado: z.string().nullable(),
  criadoEm: z.iso.datetime(),
});
export type RegistroUso = z.infer<typeof RegistroUso>;

export const AGRUPAMENTOS_USO = ['projeto', 'modelo', 'tipo', 'etapa', 'agente', 'dia'] as const;
export const AgrupamentoUso = z.enum(AGRUPAMENTOS_USO);
export type AgrupamentoUso = z.infer<typeof AgrupamentoUso>;

export const ConsultaUso = z.object({
  contaId: z.string().optional(),
  dias: z.coerce.number().int().min(1).max(90).default(7),
  agrupar: AgrupamentoUso.default('dia'),
});
export type ConsultaUso = z.infer<typeof ConsultaUso>;

export const GrupoUso = z.object({
  /** Valor agrupado (id do projeto, modelo, tipo, etapa ou dia `AAAA-MM-DD`). */
  chave: z.string(),
  /** Como mostrar (nome do projeto, por exemplo). */
  rotulo: z.string(),
  custoUsd: z.number().nonnegative(),
  tokens: z.number().int().nonnegative(),
  /** Algum registro do grupo é estimado. */
  estimado: z.boolean(),
});
export type GrupoUso = z.infer<typeof GrupoUso>;

export const RespostaUso = z.object({
  dias: z.number().int(),
  agrupar: AgrupamentoUso,
  grupos: z.array(GrupoUso),
  total: z.object({
    custoUsd: z.number().nonnegative(),
    tokens: z.number().int().nonnegative(),
    estimado: z.boolean(),
  }),
});
export type RespostaUso = z.infer<typeof RespostaUso>;

// ── Limites das contas ───────────────────────────────────────────────────────

export const OrigemLimite = z.enum(['sessao', 'verificacao']);
export type OrigemLimite = z.infer<typeof OrigemLimite>;

/** Uma janela de limite como o provedor informou (`five_hour`, `seven_day`, `seven_day_opus`, `overage`...). */
export const JanelaLimite = z.object({
  janela: z.string(),
  /** Fração usada, de 0 a 1. */
  utilizacao: z.number().min(0),
  renovaEm: z.iso.datetime().nullable(),
  /** `allowed`, `allowed_warning`, `rejected` ou `desconhecido`. */
  status: z.string(),
});
export type JanelaLimite = z.infer<typeof JanelaLimite>;

/** Janela no painel: a última amostra com ritmo e projeção. */
export const JanelaPainel = JanelaLimite.extend({
  origem: OrigemLimite,
  vistoEm: z.iso.datetime(),
  /** Uso ÷ tempo passado da janela (1 = no ritmo; 2 = gastando o dobro); `null` sem duração conhecida. */
  ritmo: z.number().nullable(),
  /** Quando a janela chega a 100% no ritmo atual; `null` se não chega antes de renovar. */
  projecao: z.iso.datetime().nullable(),
});
export type JanelaPainel = z.infer<typeof JanelaPainel>;

export const LimitesConta = z.object({
  contaId: z.string(),
  nome: z.string(),
  tipo: z.string(),
  /** Vazia até a primeira resposta de uma conversa ou o "Atualizar agora". */
  janelas: z.array(JanelaPainel),
  /** A conta informa limites (assinatura); chave de API só tem o custo estimado. */
  temLimites: z.boolean(),
  /** Custo do registro local nas últimas 5 horas e 7 dias (estimativa). */
  custo5h: z.number().nonnegative(),
  custo7d: z.number().nonnegative(),
});
export type LimitesConta = z.infer<typeof LimitesConta>;

export const RespostaLimites = z.object({ contas: z.array(LimitesConta) });
export type RespostaLimites = z.infer<typeof RespostaLimites>;

/** Quanto uma tarefa deve gastar e se o limite restante provavelmente basta. */
export const EstimativaTarefa = z.object({
  custoUsd: z.number().nonnegative(),
  /** Quantas tarefas concluídas da mesma complexidade entraram na média (0 = valor padrão). */
  baseadoEm: z.number().int().nonnegative(),
  janela: z.string().nullable(),
  /** Uso atual da janela (0 a 1). */
  utilizacao: z.number().nullable(),
  /** Fração da janela que a tarefa deve usar; `null` sem dados para converter custo em limite. */
  fracao: z.number().nullable(),
  /** `false` = provavelmente não dá para terminar antes de renovar; `null` = sem dados. */
  basta: z.boolean().nullable(),
});
export type EstimativaTarefa = z.infer<typeof EstimativaTarefa>;

// ── MCP por tarefa ───────────────────────────────────────────────────────────

/**
 * Conjunto salvo de servidores MCP (ajuste da v0.9): vale para todos os projetos. Um deles pode ser o
 * padrão dos projetos que ainda não escolheram a sua lista.
 */
export const ConjuntoMcp = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  nome: z.string().trim().min(1, 'Dê um nome ao conjunto.').max(60),
  /** Servidores ligados no conjunto. */
  mcps: z.array(z.string().min(1).max(200)).max(200),
});
export type ConjuntoMcp = z.infer<typeof ConjuntoMcp>;

export const ConjuntosMcp = z
  .object({
    conjuntos: z.array(ConjuntoMcp).max(30),
    /** Conjunto usado nos projetos sem lista própria; `null` = todos ligados. */
    padrao: z.string().nullable(),
  })
  .refine(
    (c) => new Set(c.conjuntos.map((x) => x.id)).size === c.conjuntos.length,
    'Conjuntos com o mesmo id.',
  )
  .refine(
    (c) => new Set(c.conjuntos.map((x) => x.nome.toLowerCase())).size === c.conjuntos.length,
    'Já existe um conjunto com esse nome.',
  )
  .refine(
    (c) => c.padrao === null || c.conjuntos.some((x) => x.id === c.padrao),
    'O conjunto padrão não existe.',
  );
export type ConjuntosMcp = z.infer<typeof ConjuntosMcp>;

export const McpsProjeto = z.object({
  /** Servidores vistos nas conversas do projeto. */
  vistos: z.array(z.string()),
  /** Ligados por padrão nas tarefas; `null` = segue o conjunto padrão (ou todos, sem conjunto padrão). */
  padrao: z.array(z.string()).nullable(),
  /** Conjunto padrão em uso quando o projeto não tem lista própria. */
  conjuntoPadrao: ConjuntoMcp.nullable().default(null),
});
export type McpsProjeto = z.infer<typeof McpsProjeto>;

export const MudarMcpsProjeto = z.object({ padrao: z.array(z.string().min(1)).nullable() });
export type MudarMcpsProjeto = z.infer<typeof MudarMcpsProjeto>;
