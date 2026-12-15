import { z } from 'zod';

/** Arquivo do workspace na raiz dele (v0.12, D-022). */
export const ARQUIVO_WORKSPACE = 'bayeux-workspace.json';
/** Pasta de dados do Bayeux na raiz do workspace (os repositórios nunca recebem arquivos do Bayeux). */
export const PASTA_WORKSPACE = '.bayeux-workspace';

export const TipoProjeto = z.enum(['projeto', 'workspace', 'repositorio']);
export type TipoProjeto = z.infer<typeof TipoProjeto>;

export const PapelRepositorio = z.enum(['infra', 'backend', 'frontend', 'outro']);
export type PapelRepositorio = z.infer<typeof PapelRepositorio>;

/** Repositório como fica no `bayeux-workspace.json`: caminho relativo (`./api`) dentro da raiz, absoluto fora dela. */
export const RepositorioWorkspace = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/),
  caminho: z.string(),
  remoto: z.string().optional(),
  papel: PapelRepositorio,
  stack: z.record(z.string(), z.string()).default({}),
});
export type RepositorioWorkspace = z.infer<typeof RepositorioWorkspace>;

/** Conteúdo do `bayeux-workspace.json`. */
export const ManifestoWorkspace = z.object({
  nome: z.string().min(1),
  repositorios: z.array(RepositorioWorkspace),
  fonte_de_tarefas: z
    .object({ tipo: z.literal('github-projects'), projeto: z.string() })
    .optional(),
});
export type ManifestoWorkspace = z.infer<typeof ManifestoWorkspace>;

/** `pasta` é a raiz do workspace (vazia ou nova). */
export const CriarWorkspace = z.object({ pasta: z.string(), nome: z.string().min(1) });
export type CriarWorkspace = z.infer<typeof CriarWorkspace>;

/** Repositório local (`caminho`) ou link para clonar (`url`). */
export const AdicionarRepositorio = z.union([
  z.object({ caminho: z.string() }),
  z.object({ url: z.string(), repo: z.string().optional() }),
]);
export type AdicionarRepositorio = z.infer<typeof AdicionarRepositorio>;

export const MudarRepositorio = z.object({
  papel: PapelRepositorio.optional(),
  ordem: z.number().int().optional(),
});
export type MudarRepositorio = z.infer<typeof MudarRepositorio>;

/** Repositório do workspace com o projeto filho que o representa no Bayeux. */
export const RepositorioDoWorkspace = RepositorioWorkspace.extend({
  projetoId: z.string(),
  ordem: z.number().int(),
  /** `false` quando a pasta não está no disco (volume desligado): os dados ficam, sem índice nem observador. */
  disponivel: z.boolean().default(true),
});
export type RepositorioDoWorkspace = z.infer<typeof RepositorioDoWorkspace>;

/** Andamento do clone de um repositório para dentro do workspace (evento `workspace.clone`). */
export const EventoClone = z.object({
  tipo: z.literal('workspace.clone'),
  workspaceId: z.string(),
  repoId: z.string(),
  estado: z.enum(['clonando', 'concluido', 'erro']),
  fase: z.string().optional(),
  percentual: z.number().nullable().optional(),
  mensagem: z.string().optional(),
});
export type EventoClone = z.infer<typeof EventoClone>;
