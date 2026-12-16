import { z } from 'zod';
import { StatusTarefa, TarefaDetalhe } from './tarefas.js';

// ── Papéis e colunas (v0.13) ──────────────────────────────────────────────────

/** O que cada coluna significa para o sistema, qualquer que seja o nome dela. */
export const PAPEIS_COLUNA = [
  'esperando',
  'trabalhando',
  'aguardando',
  'revisao',
  'pronto',
  'bloqueado',
  'falhou',
] as const;
export const PapelColuna = z.enum(PAPEIS_COLUNA);
export type PapelColuna = z.infer<typeof PapelColuna>;

export const ROTULO_PAPEL_COLUNA: Record<PapelColuna, string> = {
  esperando: 'Esperando começar',
  trabalhando: 'Agente trabalhando',
  aguardando: 'Esperando você',
  revisao: 'Em revisão',
  pronto: 'Pronto',
  bloqueado: 'Bloqueado',
  falhou: 'Falhou',
};

export const PAPEL_DO_STATUS: Record<StatusTarefa, PapelColuna> = {
  'na-fila': 'esperando',
  estudando: 'trabalhando',
  trabalhando: 'trabalhando',
  revisando: 'trabalhando',
  testando: 'trabalhando',
  'para-revisar': 'revisao',
  pronto: 'pronto',
  aguardando: 'aguardando',
  bloqueado: 'bloqueado',
  falhou: 'falhou',
};

/** Status que o papel impõe; `null` quando o agente decide (trabalhando) ou o usuário (revisão). */
export const STATUS_DO_PAPEL: Record<PapelColuna, StatusTarefa | null> = {
  esperando: 'na-fila',
  trabalhando: null,
  aguardando: 'aguardando',
  revisao: null,
  pronto: 'pronto',
  bloqueado: 'bloqueado',
  falhou: 'falhou',
};

/** A cor da coluna é o token `status-<valor>`. */
export const CorColuna = StatusTarefa;
export type CorColuna = z.infer<typeof CorColuna>;

export const COR_DO_PAPEL: Record<PapelColuna, StatusTarefa> = {
  esperando: 'na-fila',
  trabalhando: 'trabalhando',
  aguardando: 'aguardando',
  revisao: 'para-revisar',
  pronto: 'pronto',
  bloqueado: 'bloqueado',
  falhou: 'falhou',
};

export const COLUNAS_PADRAO: { nome: string; papel: PapelColuna }[] = [
  { nome: 'Na fila', papel: 'esperando' },
  { nome: 'Trabalhando', papel: 'trabalhando' },
  { nome: 'Aguardando você', papel: 'aguardando' },
  { nome: 'Para revisar', papel: 'revisao' },
  { nome: 'Pronto', papel: 'pronto' },
  { nome: 'Bloqueado', papel: 'bloqueado' },
  { nome: 'Falhou', papel: 'falhou' },
];

export const Coluna = z.object({
  id: z.uuid(),
  quadroId: z.uuid(),
  nome: z.string().trim().min(1).max(60),
  cor: CorColuna,
  ordem: z.number().int(),
  papel: PapelColuna,
  /** Opção do campo Status no Project do GitHub; `null` no quadro local. */
  opcaoId: z.string().nullable(),
});
export type Coluna = z.infer<typeof Coluna>;

/** Coluna de destino de cada papel (onde a tarefa cai quando o sistema a move). */
export const DestinosQuadro = z.object({
  esperando: z.uuid().nullable(),
  trabalhando: z.uuid().nullable(),
  aguardando: z.uuid().nullable(),
  revisao: z.uuid().nullable(),
  pronto: z.uuid().nullable(),
  bloqueado: z.uuid().nullable(),
  falhou: z.uuid().nullable(),
});
export type DestinosQuadro = z.infer<typeof DestinosQuadro>;

// ── Campos do board ───────────────────────────────────────────────────────────

export const CampoTarefaBoard = z.enum([
  'prioridade',
  'tamanho',
  'pontos',
  'inicio',
  'entrega',
  'tipoNoBoard',
]);
export type CampoTarefaBoard = z.infer<typeof CampoTarefaBoard>;

/** Campo da tarefa → id do campo no Project. */
export const CorrespondenciaCampos = z.object({
  prioridade: z.string().optional(),
  tamanho: z.string().optional(),
  pontos: z.string().optional(),
  inicio: z.string().optional(),
  entrega: z.string().optional(),
  tipoNoBoard: z.string().optional(),
});
export type CorrespondenciaCampos = z.infer<typeof CorrespondenciaCampos>;

export const CampoBoard = z.object({
  id: z.string(),
  nome: z.string(),
  tipo: z.enum(['single_select', 'date', 'number', 'text', 'outro']),
  opcoes: z.array(z.object({ id: z.string(), nome: z.string() })).default([]),
});
export type CampoBoard = z.infer<typeof CampoBoard>;

export const VisaoBoard = z.object({
  numero: z.number().int(),
  nome: z.string(),
  filtro: z.string(),
});
export type VisaoBoard = z.infer<typeof VisaoBoard>;

export const PadraoBoard = z.object({
  labels: z.array(
    z.object({ repo: z.string(), nome: z.string(), cor: z.string(), descricao: z.string() }),
  ),
  milestones: z.array(z.object({ repo: z.string(), numero: z.number().int(), titulo: z.string() })),
  modelos: z.array(
    z.object({
      repo: z.string(),
      nome: z.string(),
      corpo: z.string(),
      labels: z.array(z.string()),
    }),
  ),
  padraoTitulo: z.string().nullable(),
});
export type PadraoBoard = z.infer<typeof PadraoBoard>;

export const PermissoesBoard = z.object({
  ler: z.boolean(),
  escrever: z.boolean(),
  falta: z.string().nullable(),
});
export type PermissoesBoard = z.infer<typeof PermissoesBoard>;

// ── Quadros ───────────────────────────────────────────────────────────────────

/** `QuadroBoard` e não `Quadro`: o nome já é do quadro de agentes (`equipes.ts`, v0.10). */
export const QuadroBoard = z.object({
  id: z.uuid(),
  projetoId: z.uuid(),
  tipo: z.enum(['local', 'github']),
  nome: z.string(),
  ordem: z.number().int(),
  project: z.string().nullable(),
  url: z.string().nullable(),
  configurado: z.boolean(),
  destinos: DestinosQuadro,
  reserva: z.uuid().nullable(),
  correspondencia: CorrespondenciaCampos,
  campos: z.array(CampoBoard),
  visoes: z.array(VisaoBoard),
  padrao: PadraoBoard.nullable(),
  permissoes: PermissoesBoard.nullable(),
  colunas: z.array(Coluna),
  lidoEm: z.iso.datetime().nullable(),
  /** Importa sozinho as issues novas do usuário no board (nunca inicia agente). */
  importarNovasSozinho: z.boolean().default(false),
});
export type QuadroBoard = z.infer<typeof QuadroBoard>;

export const ListaQuadros = z.object({ quadros: z.array(QuadroBoard) });
export type ListaQuadros = z.infer<typeof ListaQuadros>;

export const LigarBoard = z.object({ link: z.string().trim().min(1).max(500) });
export type LigarBoard = z.infer<typeof LigarBoard>;

export const ConfigurarBoard = z.object({
  papeis: z.array(z.object({ colunaId: z.uuid(), papel: PapelColuna })),
  destinos: DestinosQuadro,
  reserva: z.uuid().nullable(),
  correspondencia: CorrespondenciaCampos,
});
export type ConfigurarBoard = z.infer<typeof ConfigurarBoard>;

export const PropostaBoard = ConfigurarBoard;
export type PropostaBoard = z.infer<typeof PropostaBoard>;

export const ResultadoLeituraBoard = z.object({ quadro: QuadroBoard, avisos: z.array(z.string()) });
export type ResultadoLeituraBoard = z.infer<typeof ResultadoLeituraBoard>;

export const CriarColuna = z.object({
  nome: z.string().trim().min(1).max(60),
  papel: PapelColuna,
  cor: CorColuna.optional(),
});
export type CriarColuna = z.infer<typeof CriarColuna>;

export const EditarColuna = z
  .object({
    nome: z.string().trim().min(1).max(60),
    papel: PapelColuna,
    cor: CorColuna,
    ordem: z.number().int(),
  })
  .partial()
  .strict();
export type EditarColuna = z.infer<typeof EditarColuna>;

export const TirarColuna = z.object({ moverPara: z.uuid().optional() });
export type TirarColuna = z.infer<typeof TirarColuna>;

export const MoverColuna = z.object({ quadroId: z.uuid(), colunaId: z.uuid() });
export type MoverColuna = z.infer<typeof MoverColuna>;

// ── Enviar ao GitHub (v0.13) ──────────────────────────────────────────────────

/** Uma issue a criar: uma por repositório da tarefa, com o que o usuário editou no diálogo. */
export const IssueAEnviar = z.object({
  repoId: z.string(),
  repo: z.string(),
  titulo: z.string().trim().min(1).max(256),
  corpo: z.string().max(60000),
  labels: z.array(z.string()),
  pontos: z.number().nullable(),
  responsaveis: z.array(z.string()),
  milestone: z.number().int().nullable(),
});
export type IssueAEnviar = z.infer<typeof IssueAEnviar>;

export const EnviarAoGithub = z.object({
  quadroId: z.uuid(),
  colunaId: z.uuid(),
  issues: z.array(IssueAEnviar).min(1),
  /** Issue raiz com as filhas como sub-issues; `repoId` é o repositório onde ela nasce. */
  raiz: z
    .object({
      repoId: z.string(),
      titulo: z.string().trim().min(1).max(256),
      corpo: z.string().max(60000),
    })
    .nullable()
    .default(null),
});
export type EnviarAoGithub = z.infer<typeof EnviarAoGithub>;

/** O diálogo "Enviar ao GitHub" já preenchido, com as listas para escolher. */
export const PreviaEnvio = EnviarAoGithub.extend({
  modelos: PadraoBoard.shape.modelos,
  labelsDisponiveis: z.record(z.string(), z.array(z.string())),
  milestonesDisponiveis: z.record(
    z.string(),
    z.array(z.object({ numero: z.number().int(), titulo: z.string() })),
  ),
  quadros: z.array(z.object({ id: z.uuid(), nome: z.string() })),
});
export type PreviaEnvio = z.infer<typeof PreviaEnvio>;

export const ResultadoEnvio = z.object({
  tarefa: TarefaDetalhe,
  criadas: z.array(z.object({ repo: z.string(), numero: z.number().int(), url: z.string() })),
  /** O que não deu certo; o envio de novo retoma daqui sem recriar o que existe. */
  faltam: z.array(
    z.object({
      repo: z.string(),
      etapa: z.enum(['issue', 'project', 'campos', 'sub-issue']),
      erro: z.string(),
    }),
  ),
});
export type ResultadoEnvio = z.infer<typeof ResultadoEnvio>;

/** `POST /projetos/:id/board/sincronizar`: quantas tarefas mudaram pelo que veio do board. */
export const ResultadoSincronizacaoBoard = z.object({ mudadas: z.number().int().nonnegative() });
export type ResultadoSincronizacaoBoard = z.infer<typeof ResultadoSincronizacaoBoard>;

/** Issue nova do usuário no board, ainda não importada (v0.14). */
export const IssueNova = z.object({
  repo: z.string(),
  numero: z.number().int().positive(),
  titulo: z.string(),
  url: z.string(),
});
export type IssueNova = z.infer<typeof IssueNova>;

export const ListaIssuesNovas = z.object({ issues: z.array(IssueNova) });
export type ListaIssuesNovas = z.infer<typeof ListaIssuesNovas>;

export const DispensarIssueNova = z.object({
  repo: z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/),
  numero: z.number().int().positive(),
});
export type DispensarIssueNova = z.infer<typeof DispensarIssueNova>;

export const ImportarIssuesNovas = z.union([
  z.object({ todas: z.literal(true) }),
  z.object({ itens: z.array(DispensarIssueNova).min(1).max(50) }),
]);
export type ImportarIssuesNovas = z.infer<typeof ImportarIssuesNovas>;

export const ConfigurarIssuesNovas = z.object({ importarNovasSozinho: z.boolean() });
export type ConfigurarIssuesNovas = z.infer<typeof ConfigurarIssuesNovas>;
