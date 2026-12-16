import { z } from 'zod';
import { AchadoInjecao } from './docs.js';
import { RelatorioGeracao } from './instrucoes.js';
import { TrechoConflito } from './processo.js';

/**
 * Importar skills, agentes e regras de uma pasta (v0.12): o daemon lê a origem (só texto), a IA sugere o
 * destino de cada item e o usuário confirma item a item. Nada roda na importação e nada é apagado na origem;
 * a cópia global só sai com `tirar-globais`, que a move para a lixeira do Bayeux (D-023).
 */

/** Pastas ou arquivos absolutos: `~/.claude/skills`, `~/.claude/agents`, uma pasta `.claude/`, um `CLAUDE.md` solto. */
export const AnalisarImportacao = z.object({ projetoId: z.string(), origens: z.array(z.string()).min(1) });
export type AnalisarImportacao = z.infer<typeof AnalisarImportacao>;

/**
 * `GET /importacao/origens`: as pastas do Claude Code de onde importar, absolutas (a tela sugere a primeira;
 * a análise só aceita caminho absoluto). `existe` diz se a pasta está no disco.
 */
export const OrigensImportacao = z.object({
  origens: z.array(z.object({ caminho: z.string(), rotulo: z.string(), existe: z.boolean() })),
});
export type OrigensImportacao = z.infer<typeof OrigensImportacao>;

export const TipoItemImportacao = z.enum(['skill', 'agente', 'regras']);
export type TipoItemImportacao = z.infer<typeof TipoItemImportacao>;

export const SugestaoImportacao = z.enum(['workspace', 'biblioteca', 'ignorar']);
export type SugestaoImportacao = z.infer<typeof SugestaoImportacao>;

export const ItemImportacao = z.object({
  id: z.string(),
  tipo: TipoItemImportacao,
  nome: z.string(),
  origem: z.string(),
  arquivos: z.array(z.string()),
  sugestao: SugestaoImportacao,
  motivo: z.string(),
  caminhosFixos: z.array(z.object({ arquivo: z.string(), linha: z.number(), trecho: z.string(), sugestao: z.string().optional() })),
  criaBranchOuWorktree: z.array(z.object({ arquivo: z.string(), linha: z.number(), trecho: z.string() })),
  /** Trechos que o Bayeux faz no processo de entrega (worktree, branch, push, PR, mutação no GitHub); a análise sempre preenche. */
  conflitos: z.array(TrechoConflito.extend({ arquivo: z.string() })).optional(),
  achadosInjecao: z.array(AchadoInjecao),
  jaExiste: z.boolean(),
  /** Arquivos da origem que não entram (binários, grandes demais, ocultos ou ilegíveis). */
  pulados: z.array(z.object({ arquivo: z.string(), motivo: z.string() })).default([]),
});
export type ItemImportacao = z.infer<typeof ItemImportacao>;

export const AnaliseImportacao = z.object({
  itens: z.array(ItemImportacao),
  /** Origens sem nada para importar ou ilegíveis. */
  avisos: z.array(z.string()).default([]),
});
export type AnaliseImportacao = z.infer<typeof AnaliseImportacao>;

export const AplicarImportacao = z.object({
  projetoId: z.string(),
  itens: z.array(z.object({ id: z.string(), destino: z.enum(['workspace', 'biblioteca']), corrigirCaminhos: z.boolean() })),
  /** Ids dos itens com achados do filtro de injeção que o usuário leu e quer importar mesmo assim; os outros dão 409. */
  confirmarAchados: z.array(z.string()).default([]),
});
export type AplicarImportacao = z.infer<typeof AplicarImportacao>;

export const ResultadoImportacao = z.object({
  importados: z.array(z.object({ id: z.string(), destino: z.string(), caminho: z.string() })),
  /** Origens importadas que continuam em `~/.claude` (o agente veria duas com o mesmo nome). */
  duplicatasGlobais: z.array(z.string()),
  /** Itens que não foram gravados (já existem, análise vencida, destino que o tipo não aceita). */
  ignorados: z.array(z.object({ id: z.string(), motivo: z.string() })).default([]),
  /** Relatório da geração na raiz depois de gravar nas fontes (`null` se nada foi para o workspace). */
  geracao: RelatorioGeracao.nullable().default(null),
  /** Avisos para o usuário (ex.: skill de fora com o mesmo nome na raiz, que não é sobrescrita). */
  avisos: z.array(z.string()).default([]),
});
export type ResultadoImportacao = z.infer<typeof ResultadoImportacao>;

export const TirarGlobais = z.object({ caminhos: z.array(z.string()).min(1).max(200) });
export type TirarGlobais = z.infer<typeof TirarGlobais>;

export const ResultadoTirarGlobais = z.object({
  /** Pasta da lixeira do Bayeux com o que foi movido (recuperável). */
  lixeira: z.string(),
  /** `link`: o item era um link; só o link foi para a lixeira e o original continua neste caminho. */
  movidos: z.array(z.object({ de: z.string(), para: z.string(), link: z.string().optional() })),
});
export type ResultadoTirarGlobais = z.infer<typeof ResultadoTirarGlobais>;
