import { z } from 'zod';
import { Stack } from './projeto.js';

/** Nome de agente ou skill: minúsculas, números e hífens (vira nome de arquivo e de pasta). */
export const NOME_ITEM = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const NomeItem = z.string().max(64).regex(NOME_ITEM, 'Use só letras minúsculas, números e hífens.');

// ── Formato neutro (.bayeux/agentes/*.md) ─────────────────────────────────────

export const NivelModelo = z.enum(['pequeno', 'medio', 'grande']);
export type NivelModelo = z.infer<typeof NivelModelo>;

export const Esforco = z.enum(['baixo', 'medio', 'alto', 'muito-alto', 'maximo']);
export type Esforco = z.infer<typeof Esforco>;

/** Grupos de ferramentas genéricos; cada adaptador traduz para as ferramentas da sua IA. */
export const Ferramenta = z.enum(['leitura', 'escrita', 'terminal', 'web']);
export type Ferramenta = z.infer<typeof Ferramenta>;

/** O que o agente recebe na primeira mensagem de uma etapa da equipe (ajuste da v0.10). */
export const RecebeAgente = z.strictObject({
  /** Diff da tarefa pronto; padrão: só quem julga. */
  diff: z.boolean().optional(),
  /** Relatório da verificação determinística; padrão: só quem julga. */
  verificacao: z.boolean().optional(),
  /** Entregáveis a ler: os das etapas anteriores (padrão), todos, ou uma lista de etapas. */
  entregaveis: z.union([z.enum(['anteriores', 'todos']), z.array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)).max(20)]).optional(),
});
export type RecebeAgente = z.infer<typeof RecebeAgente>;

/** Cabeçalho de um agente no formato neutro. O nome vem do nome do arquivo. */
export const AgenteNeutro = z.strictObject({
  papel: z.string().trim().min(1, 'Descreva o papel do agente em uma frase.'),
  nivel_modelo: NivelModelo.default('medio'),
  esforco: Esforco.default('medio'),
  ferramentas: z.array(Ferramenta).min(1).default(['leitura']),
  // Ajuste da v0.10 (equipes configuráveis): todos opcionais.
  /** Nas equipes, modelo e esforço seguem a complexidade da tarefa (como o dev embutido). */
  seguir_complexidade: z.boolean().optional(),
  /** Modelo exato; vale mais que `nivel_modelo`. */
  modelo: z.enum(['haiku', 'sonnet', 'opus', 'fable']).optional(),
  /** Limite de voltas numa etapa; vale mais que o padrão do tipo da etapa. */
  max_voltas: z.number().int().min(1).max(500).optional(),
  /** Skills do projeto (`.bayeux/skills/<id>/`) que o agente deve usar. */
  skills: z.array(NomeItem).max(30).optional(),
  /** Pacotes de documentação do projeto (`stripe` ou `stripe@14`) que o agente consulta com `buscar_docs`. */
  docs: z.array(z.string().regex(/^[a-z0-9][a-z0-9.-]*(@[^\s]+)?$/)).max(30).optional(),
  /** Conjuntos de servidores MCP (os salvos na v0.9) ligados nas sessões do agente. */
  mcp: z.array(z.string().regex(/^[a-z0-9-]{1,40}$/)).max(10).optional(),
  recebe: RecebeAgente.optional(),
});
export type AgenteNeutro = z.infer<typeof AgenteNeutro>;

// ── Formato do Claude Code ────────────────────────────────────────────────────

export const ModeloClaude = z.enum(['haiku', 'sonnet', 'opus', 'fable', 'inherit']);
export type ModeloClaude = z.infer<typeof ModeloClaude>;

export const EsforcoClaude = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
export type EsforcoClaude = z.infer<typeof EsforcoClaude>;

/**
 * Cabeçalho de subagente do Claude Code (`.claude/agents/*.md`).
 * Campos que o Bayeux não traduz (`color`, `permissionMode`...) são aceitos e
 * guardados nos extras do adaptador.
 */
export const CabecalhoAgenteClaude = z.looseObject({
  /** Até 256 caracteres, sem `:` (reservado a plugins) e sem começar com `-`. */
  name: z
    .string()
    .min(1)
    .max(256)
    .refine((n) => !n.includes(':') && !n.startsWith('-') && n.trim() === n, { message: 'Nome de subagente inválido.' }),
  description: z.string().trim().min(1),
  tools: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  effort: z.string().min(1).optional(),
});
export type CabecalhoAgenteClaude = z.infer<typeof CabecalhoAgenteClaude>;

/** Cabeçalho de skill (`SKILL.md`), igual no `.bayeux/skills/` e no `.claude/skills/`. */
export const CabecalhoSkill = z.looseObject({
  name: NomeItem,
  description: z.string().trim().min(1).max(1024),
});
export type CabecalhoSkill = z.infer<typeof CabecalhoSkill>;

/**
 * Cabeçalho de uma regra com escopo (`.bayeux/regras/<nome>.md`, v0.6): só carrega quando a IA lê
 * arquivos que batem com `caminhos` (globs, como `apps/web/**`). No Claude Code vira `.claude/rules/` com `paths:`.
 */
export const CabecalhoRegra = z.strictObject({
  descricao: z.string().trim().max(1024).optional(),
  caminhos: z.array(z.string().trim().min(1).max(300)).min(1, 'Diga em `caminhos` quais arquivos a regra cobre.'),
});
export type CabecalhoRegra = z.infer<typeof CabecalhoRegra>;

// ── API ───────────────────────────────────────────────────────────────────────

/** `fonte`: editada pelo usuário. `gerado`: feito pelo Bayeux a partir das fontes. */
export const PapelArquivo = z.enum(['fonte', 'gerado']);
export type PapelArquivo = z.infer<typeof PapelArquivo>;

export const GrupoArquivo = z.enum(['projeto', 'memoria', 'agentes', 'skills', 'regras', 'extras', 'gerados']);
export type GrupoArquivo = z.infer<typeof GrupoArquivo>;

/**
 * - `ok`: em dia.
 * - `editado-a-mao`: gerado alterado fora do Bayeux (não é sobrescrito).
 * - `fonte-mudou`: a fonte mudou depois da última geração.
 * - `ausente`: esperado e não está no disco.
 * - `de-fora`: existe no disco, não foi feito pelo Bayeux e fica como está até o usuário assumi-lo (D-023).
 */
export const EstadoArquivo = z.enum(['ok', 'editado-a-mao', 'fonte-mudou', 'ausente', 'de-fora']);
export type EstadoArquivo = z.infer<typeof EstadoArquivo>;

/** Caminho relativo à raiz do projeto, sempre com `/`. */
export const CaminhoRelativo = z
  .string()
  .min(1)
  .max(300)
  .refine((c) => !c.startsWith('/') && !c.includes('\\') && !c.split('/').some((p) => p === '' || p === '.' || p === '..'), {
    message: 'Caminho inválido.',
  });

export const ArquivoInstrucao = z.object({
  caminho: z.string(),
  papel: PapelArquivo,
  grupo: GrupoArquivo,
  estado: EstadoArquivo,
  /** `CLAUDE.md` de fora: o Bayeux cuida só do trecho entre marcadores (D-023). */
  emTrecho: z.literal(true).optional(),
  /** Fonte inválida (YAML ou JSON com erro, campo desconhecido...): não gera até ser corrigida. */
  erro: z.string().optional(),
});
export type ArquivoInstrucao = z.infer<typeof ArquivoInstrucao>;

export const ListaInstrucoes = z.object({
  /** `false` enquanto o projeto nunca passou pelo "Gerar". */
  gerado: z.boolean(),
  /** `false` com a opção "não gerar arquivos" (só `AGENTS.md` e `CLAUDE.md` no projeto). */
  gerarArquivos: z.boolean().default(true),
  arquivos: z.array(ArquivoInstrucao),
});
export type ListaInstrucoes = z.infer<typeof ListaInstrucoes>;

export const ConteudoArquivo = ArquivoInstrucao.extend({
  /** `null` quando o arquivo não existe no disco. */
  conteudo: z.string().nullable(),
});
export type ConteudoArquivo = z.infer<typeof ConteudoArquivo>;

export const LerArquivo = z.object({ caminho: CaminhoRelativo });

export const SalvarArquivo = z.object({
  caminho: CaminhoRelativo,
  conteudo: z.string().max(512 * 1024, 'O arquivo passou de 512 KB.'),
});
export type SalvarArquivo = z.infer<typeof SalvarArquivo>;

export const GerarInstrucoes = z.object({
  /** Gerados editados à mão que devem ser sobrescritos ("descartar minha edição"). */
  sobrescrever: z.array(CaminhoRelativo).max(200).optional(),
});
export type GerarInstrucoes = z.infer<typeof GerarInstrucoes>;

export const RelatorioGeracao = z.object({
  criados: z.array(z.string()),
  atualizados: z.array(z.string()),
  removidos: z.array(z.string()),
  /** Arquivos de fora do Bayeux trazidos para a fonte, com o destino. */
  importados: z.array(z.object({ de: z.string(), para: z.string() })),
  /** Gerados editados à mão que não foram sobrescritos. */
  pulados: z.array(z.string()),
  /** Arquivos de fora do Bayeux mantidos intocados (D-023). */
  preservados: z.array(z.string()),
  /** Fontes inválidas que ficaram de fora. */
  erros: z.array(z.object({ caminho: z.string(), mensagem: z.string() })),
});
export type RelatorioGeracao = z.infer<typeof RelatorioGeracao>;

export const ResultadoSalvar = z.object({
  arquivo: ConteudoArquivo,
  /** Regeneração feita depois de salvar; `null` se o projeto nunca foi gerado. */
  relatorio: RelatorioGeracao.nullable(),
});
export type ResultadoSalvar = z.infer<typeof ResultadoSalvar>;

export const Comparacao = z.object({
  caminho: z.string(),
  /** O que o Bayeux geraria a partir das fontes. */
  esperado: z.string().nullable(),
  /** O que está no disco. */
  atual: z.string().nullable(),
});
export type Comparacao = z.infer<typeof Comparacao>;

export const TrazerParaFonte = z.object({ caminho: CaminhoRelativo });

/** "Deixar o Bayeux cuidar deste arquivo": importa o arquivo de fora para a fonte e passa a gerá-lo. */
export const AssumirArquivo = z.object({ caminho: CaminhoRelativo });
export type AssumirArquivo = z.infer<typeof AssumirArquivo>;

/** O que "assumir" faria, sem gravar nada: o arquivo de hoje e o que o Bayeux passaria a gerar. */
export const PreviaAssumir = z.object({
  caminho: z.string(),
  atual: z.string(),
  /** Caminho que o Bayeux passa a gerar (outro nome, se o item é renomeado). */
  caminhoGerado: z.string(),
  gerado: z.string(),
});
export type PreviaAssumir = z.infer<typeof PreviaAssumir>;

/** Campos do `projeto.md` que o código não diz. */
export const FormularioProjeto = z.object({
  oQueE: z.string().max(4000),
  objetivo: z.string().max(4000),
  publico: z.string().max(4000),
});
export type FormularioProjeto = z.infer<typeof FormularioProjeto>;

export const DadosProjetoMd = FormularioProjeto.extend({ stack: Stack });
export type DadosProjetoMd = z.infer<typeof DadosProjetoMd>;

export const ResultadoArquivosAlterados = z.object({ projetos: z.number().int().nonnegative() });
export type ResultadoArquivosAlterados = z.infer<typeof ResultadoArquivosAlterados>;

/** Corpo do aviso mandado pelo hook `PostToolUse`: caminhos absolutos dos arquivos editados. */
export const ArquivosAlterados = z.object({
  caminhos: z.array(z.string().min(1).max(4096)).min(1).max(200),
});
export type ArquivosAlterados = z.infer<typeof ArquivosAlterados>;

export const ARQUIVO_GERADOS = 'gerados.json';

/** `.bayeux/gerados.json`: hash do que o Bayeux gravou em cada arquivo gerado. */
export const RegistroGerados = z.object({
  versao: z.literal(1),
  arquivos: z.record(
    z.string(),
    z.object({
      hash: z.string(),
      /** O Bayeux cuida só do trecho entre marcadores (CLAUDE.md de fora); `hash` é o do trecho. */
      trecho: z.literal(true).optional(),
    }),
  ),
});
export type RegistroGerados = z.infer<typeof RegistroGerados>;

export const MudarGerarArquivos = z.object({ gerarArquivos: z.boolean() });
export type MudarGerarArquivos = z.infer<typeof MudarGerarArquivos>;

/** O que sai do projeto ao desligar a geração: gerados intactos saem; editados à mão ficam. */
export const PreviaSemArquivos = z.object({ remover: z.array(z.string()), manter: z.array(z.string()) });
export type PreviaSemArquivos = z.infer<typeof PreviaSemArquivos>;
