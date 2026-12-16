import { z } from 'zod';
import { AchadoInjecao } from './docs.js';
import { CamposTarefa, Complexidade, LocalTarefa, TipoTarefa } from './tarefas.js';

/**
 * Git e GitHub (v0.9): branch e worktree por tarefa, PR depois da aprovação do usuário, CI por
 * polling, notificações por Telegram e ntfy e issues como tarefas. Decisões em `docs/DECISOES.md` (D-014).
 */

// ── Branch, PR e CI de uma tarefa ───────────────────────────────────────────

export const EstadoPr = z.enum(['aberto', 'mergeado', 'fechado']);
export type EstadoPr = z.infer<typeof EstadoPr>;

export const EstadoCi = z.enum(['pendente', 'passou', 'falhou', 'sem-ci']);
export type EstadoCi = z.infer<typeof EstadoCi>;

export const ROTULO_ESTADO_CI: Record<EstadoCi, string> = {
  pendente: 'CI rodando',
  passou: 'CI passou',
  falhou: 'CI falhou',
  'sem-ci': 'Sem CI',
};

export const EstadoCheck = z.enum(['pendente', 'passou', 'falhou', 'neutro']);
export type EstadoCheck = z.infer<typeof EstadoCheck>;

/** Um check do PR (check-run do GitHub Actions ou status de commit). */
export const CheckCi = z.object({
  nome: z.string(),
  estado: EstadoCheck,
  url: z.string().nullable(),
});
export type CheckCi = z.infer<typeof CheckCi>;

/** Decisão das revisões do PR: a última de cada revisor que aprovou ou pediu mudanças. */
export const DecisaoPr = z.enum(['aprovado', 'mudancas', 'pendente']);
export type DecisaoPr = z.infer<typeof DecisaoPr>;

export const ROTULO_DECISAO_PR: Record<DecisaoPr, string> = {
  aprovado: 'Aprovado',
  mudancas: 'Mudanças pedidas',
  pendente: 'Aguardando revisão',
};

export const PrTarefa = z.object({
  numero: z.number().int().positive(),
  url: z.string(),
  estado: EstadoPr,
  /** Decisão das revisões lida no último polling (`null` antes da primeira leitura). */
  decisao: DecisaoPr.nullable().default(null),
});
export type PrTarefa = z.infer<typeof PrTarefa>;

export const CiTarefa = z.object({
  estado: EstadoCi,
  checks: z.array(CheckCi),
  verificadoEm: z.iso.datetime().nullable(),
  /** Resumo da falha escrito pelo agente barato (opcional, `ci.resumirFalha`). */
  resumo: z.string().nullable(),
});
export type CiTarefa = z.infer<typeof CiTarefa>;

/** Branch, worktree, PR e CI de uma tarefa. */
export const GitTarefa = z.object({
  /** Repositório do workspace (v0.12); `''` num projeto de um repositório. */
  repoId: z.string().default(''),
  branch: z.string(),
  /** Branch de onde a tarefa saiu e para onde vai o PR. */
  base: z.string(),
  /** Caminho absoluto do worktree; `null` depois de removido (a branch fica). */
  worktree: z.string().nullable(),
  /** `owner/nome` no GitHub; `null` quando o remoto não é do GitHub. */
  repo: z.string().nullable(),
  pr: PrTarefa.nullable(),
  /** Último commit enviado (o CI lido é o dele). */
  sha: z.string().nullable(),
  ci: CiTarefa.nullable(),
  /** Por que o último commit, push ou PR falhou (a tarefa fica em Para revisar). */
  erroPublicacao: z.string().nullable(),
  /** Tarefa de workspace (v0.12): o agente não mexeu neste repositório, que ficou sem commit e sem PR na aprovação. */
  semMudancas: z.boolean().default(false),
  criadoEm: z.iso.datetime(),
});
export type GitTarefa = z.infer<typeof GitTarefa>;

// ── O PR no app (ajuste da v0.9) ────────────────────────────────────────────

export const CommitPr = z.object({
  sha: z.string(),
  mensagem: z.string(),
  autor: z.string(),
  em: z.iso.datetime().nullable(),
  url: z.string(),
});
export type CommitPr = z.infer<typeof CommitPr>;

export const ArquivoPr = z.object({
  caminho: z.string(),
  /** `added`, `modified`, `removed`, `renamed`... como o GitHub informa. */
  situacao: z.string(),
  adicoes: z.number().int().nonnegative(),
  remocoes: z.number().int().nonnegative(),
});
export type ArquivoPr = z.infer<typeof ArquivoPr>;

export const EstadoRevisao = z.enum([
  'aprovado',
  'mudancas',
  'comentario',
  'dispensado',
  'pendente',
]);
export type EstadoRevisao = z.infer<typeof EstadoRevisao>;

export const RevisaoPr = z.object({
  id: z.number().int(),
  autor: z.string(),
  estado: EstadoRevisao,
  /** Texto do revisor: conteúdo externo, mostrado como dado. */
  corpo: z.string(),
  em: z.iso.datetime().nullable(),
  url: z.string(),
  /** Autor fora de OWNER, MEMBER e COLLABORATOR do repositório. */
  externo: z.boolean().default(false),
  /** Trechos suspeitos de prompt injection no texto (mesmo filtro das issues e dos docs). */
  achados: z.array(AchadoInjecao).default([]),
});
export type RevisaoPr = z.infer<typeof RevisaoPr>;

/** Comentário da conversa do PR (`conversa`) ou numa linha do código (`linha`). */
export const ComentarioPr = z.object({
  id: z.number().int(),
  tipo: z.enum(['conversa', 'linha']),
  autor: z.string(),
  corpo: z.string(),
  em: z.iso.datetime().nullable(),
  url: z.string(),
  caminho: z.string().nullable(),
  linha: z.number().int().nullable(),
  /** Comentário de linha que este responde (o fio da conversa). */
  respostaA: z.number().int().nullable(),
  /** Escrito pela conta conectada ao Bayeux. */
  meu: z.boolean(),
  externo: z.boolean().default(false),
  achados: z.array(AchadoInjecao).default([]),
});
export type ComentarioPr = z.infer<typeof ComentarioPr>;

/** Print da entrega aprovada, para arrastar para a descrição do PR no navegador. */
export const ProvaPr = z.object({
  arquivo: z.string(),
  /** Caminho absoluto (o desktop arrasta o arquivo dali). */
  caminho: z.string(),
  descricao: z.string(),
  perguntaId: z.uuid(),
});
export type ProvaPr = z.infer<typeof ProvaPr>;

/** `GET /projetos/:id/tarefas/:tid/git/pr`: o PR como está no GitHub agora. */
export const PrDetalhe = z.object({
  /** Repositório do workspace dono do PR (v0.12); `''` num projeto de um repositório. */
  repoId: z.string().default(''),
  numero: z.number().int(),
  url: z.string(),
  titulo: z.string(),
  corpo: z.string(),
  estado: EstadoPr,
  rascunho: z.boolean(),
  autor: z.string(),
  head: z.string(),
  base: z.string(),
  repo: z.string(),
  decisao: DecisaoPr,
  commits: z.array(CommitPr),
  arquivos: z.array(ArquivoPr),
  revisoes: z.array(RevisaoPr),
  comentarios: z.array(ComentarioPr),
  provas: z.array(ProvaPr),
});
export type PrDetalhe = z.infer<typeof PrDetalhe>;

export const ResponderComentarioPr = z.object({
  /** Tarefa de workspace (v0.12): o repositório do PR; sem ele, o primeiro PR da tarefa. */
  repoId: z.string().max(100).optional(),
  tipo: z.enum(['conversa', 'linha', 'revisao']),
  id: z.number().int(),
  texto: z.string().trim().min(1, 'Escreva a resposta.').max(10_000),
});
export type ResponderComentarioPr = z.infer<typeof ResponderComentarioPr>;

/** "Mandar para o agente": os comentários (e revisões) que ele deve resolver. */
export const CorrigirPeloPr = z.object({
  /** Tarefa de workspace (v0.12): o repositório do PR; sem ele, o primeiro PR da tarefa. */
  repoId: z.string().max(100).optional(),
  itens: z
    .array(
      z.object({
        tipo: z.enum(['conversa', 'linha', 'revisao']),
        id: z.number().int(),
        /** O texto que o usuário leu na tela: se o GitHub devolver outro (editado depois), o pedido é recusado. */
        corpo: z.string().max(65_536),
      }),
    )
    .min(1, 'Escolha ao menos um comentário.'),
  instrucao: z.string().trim().max(5000).optional(),
  /** Confirma o envio de comentários com trechos suspeitos ou de pessoas de fora do repositório. */
  confirmarAchados: z.boolean().default(false),
  /** Ao enviar a correção ao PR, responder em cada comentário "Corrigido em <sha>". */
  responderAoEnviar: z.boolean().default(true),
});
export type CorrigirPeloPr = z.infer<typeof CorrigirPeloPr>;

/** Novidade no PR vinda de outra pessoa (polling): revisão ou comentário. */
export const NovidadePr = z.object({
  tipo: z.enum(['revisao', 'conversa', 'linha']),
  id: z.number().int(),
  autor: z.string(),
  estado: EstadoRevisao.nullable(),
  trecho: z.string(),
  url: z.string(),
  caminho: z.string().nullable(),
});
export type NovidadePr = z.infer<typeof NovidadePr>;

/** Resposta de `GET /projetos/:id/tarefas/:tid/git` (`git: null` antes do primeiro agente ou sem git). */
export const GitDaTarefa = z.object({
  git: GitTarefa.nullable(),
  /** Tarefa de workspace (v0.12): branch e worktree de cada repositório, na ordem da tarefa. */
  repositorios: z.array(GitTarefa).default([]),
});
export type GitDaTarefa = z.infer<typeof GitDaTarefa>;

/**
 * `GET /projetos/:id/tarefas/:tid/git/previa`: o que "Aprovar" vai fazer, montado com o mesmo código
 * da publicação (commit, branch, título e corpo do PR em markdown).
 */
export const PreviaPublicacao = z.object({
  /** Repositório do workspace (v0.12); `''` num projeto de um repositório. */
  repoId: z.string().default(''),
  /** Tarefa de workspace: o agente não mexeu neste repositório, e aprovar não faz commit nem PR nele. */
  semMudancas: z.boolean().default(false),
  branch: z.string(),
  base: z.string(),
  repo: z.string().nullable(),
  tituloCommit: z.string(),
  corpoCommit: z.string(),
  tituloPr: z.string(),
  corpoPr: z.string(),
  /** PR aberto da branch: aprovar só faz um commit novo e o push nele. */
  prExistente: z.object({ numero: z.number().int(), url: z.string() }).nullable(),
  /** Tarefa de workspace: o que o usuário precisa saber antes de aprovar (ex.: mudanças em `.bayeux/` que ficam fora do PR). */
  avisos: z.array(z.string()).default([]),
});
export type PreviaPublicacao = z.infer<typeof PreviaPublicacao>;
export const PreviaDaTarefa = z.object({
  previa: PreviaPublicacao.nullable(),
  /** Tarefa de workspace (v0.12): a prévia de cada repositório, na ordem da tarefa (`previa` fica `null`). */
  repositorios: z.array(PreviaPublicacao).default([]),
});
export type PreviaDaTarefa = z.infer<typeof PreviaDaTarefa>;

// ── Git do projeto ──────────────────────────────────────────────────────────

/** Como o status do Bayeux aparece na issue de origem. */
export const StatusNaIssue = z.enum(['label', 'comentario', 'nenhum']);
export type StatusNaIssue = z.infer<typeof StatusNaIssue>;

/**
 * Padrões de git do projeto (ajuste da v0.9). Os modelos aceitam `{tipo}` (feat, fix...), `{codigo}`
 * (T-012), `{numero}` (12), `{issue}` (número da issue de origem), `{slug}`, `{titulo}`, `{escopo}` e
 * `{resumo}` (os dois últimos o agente manda na entrega). Variável vazia some com o separador ao lado.
 */
export const VARIAVEIS_MODELO_GIT = [
  'tipo',
  'codigo',
  'numero',
  'issue',
  'slug',
  'titulo',
  'escopo',
  'resumo',
] as const;
export const PADROES_GIT_PADRAO = {
  branchBase: null,
  modeloBranch: 'bayeux/{codigo}-{slug}',
  modeloCommit: '{tipo}({codigo}): {titulo}',
  modeloTituloPr: '{codigo}: {titulo}',
  skillPadroes: null,
} as const;
const modelo = (padrao: string) =>
  z.string().trim().min(1, 'O modelo não pode ficar vazio.').max(200).default(padrao);
export const PadroesGit = z.object({
  /** Branch de onde as tarefas saem e para onde vão os PRs; `null` = a branch padrão do remoto. */
  branchBase: z.string().trim().min(1).max(200).nullable().default(null),
  modeloBranch: modelo(PADROES_GIT_PADRAO.modeloBranch),
  modeloCommit: modelo(PADROES_GIT_PADRAO.modeloCommit),
  modeloTituloPr: modelo(PADROES_GIT_PADRAO.modeloTituloPr),
  /** Skill do projeto (`.claude/skills/<nome>/`) com os padrões de commit e PR, que o agente segue na entrega. */
  skillPadroes: z.string().trim().min(1).max(200).nullable().default(null),
});
export type PadroesGit = z.infer<typeof PadroesGit>;

export const ConfigGitProjeto = z.object({
  /** Branch e worktree por tarefa (padrão: ligado quando a pasta é um repositório git). */
  usarWorktree: z.boolean(),
  statusNaIssue: StatusNaIssue,
  padroes: PadroesGit,
});
export type ConfigGitProjeto = z.infer<typeof ConfigGitProjeto>;

export const ConfigGitProjetoPatch = ConfigGitProjeto.partial()
  .extend({
    /** Repositório do GitHub (`dono/nome` ou URL): cria o `origin` se faltar; senão, liga o projeto a ele. */
    repoGithub: z.string().trim().min(1).max(300).optional(),
  })
  .strict();
export type ConfigGitProjetoPatch = z.infer<typeof ConfigGitProjetoPatch>;

export const GitDoProjeto = ConfigGitProjeto.extend({
  /** A pasta é um repositório git. */
  git: z.boolean(),
  /** URL do remoto `origin`, sem credenciais. */
  remoto: z.string().nullable(),
  /** `owner/nome` quando o `origin` é do GitHub. */
  repo: z.string().nullable(),
  branchPadrao: z.string().nullable(),
  /** As próximas tarefas rodam em worktree (repositório git e opção ligada). */
  worktreeAtivo: z.boolean(),
  /** Skills do projeto (`.claude/skills/*`), para escolher a de padrões. */
  skills: z.array(z.string()).default([]),
  /** Como ficam os nomes com os padrões atuais, numa tarefa de exemplo. */
  exemplos: z
    .object({ branch: z.string(), commit: z.string(), tituloPr: z.string() })
    .nullable()
    .default(null),
});
export type GitDoProjeto = z.infer<typeof GitDoProjeto>;

// ── Conexão com o GitHub ────────────────────────────────────────────────────

export const OrigemConexaoGithub = z.enum(['app', 'token']);
export type OrigemConexaoGithub = z.infer<typeof OrigemConexaoGithub>;

export const ConexaoGithub = z.object({
  conectado: z.boolean(),
  login: z.string().nullable(),
  origem: OrigemConexaoGithub.nullable(),
  /** Client ID do GitHub App usado no login pelo navegador (não é segredo). */
  clientId: z.string().nullable(),
  /** Login pelo navegador em andamento. */
  loginPendente: z
    .object({ codigo: z.string(), url: z.string(), expiraEm: z.iso.datetime() })
    .nullable(),
  erro: z.string().nullable(),
});
export type ConexaoGithub = z.infer<typeof ConexaoGithub>;

export const ConfigGithub = z.object({
  clientId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{1,100}$/, 'Client ID inválido.')
    .nullable(),
});
export type ConfigGithub = z.infer<typeof ConfigGithub>;

export const ConectarTokenGithub = z.object({
  token: z.string().trim().min(10, 'Cole o token completo.').max(500),
});
export type ConectarTokenGithub = z.infer<typeof ConectarTokenGithub>;

// ── Notificações ────────────────────────────────────────────────────────────

/** Prioridades da tabela "Notificações" da especificação. */
export const Prioridade = z.enum(['alta', 'normal', 'baixa']);
export type Prioridade = z.infer<typeof Prioridade>;

export const ROTULO_PRIORIDADE: Record<Prioridade, string> = {
  alta: 'Alta',
  normal: 'Normal',
  baixa: 'Baixa',
};

/** O que gerou a notificação (tabela "Notificações" da especificação). */
export const EventoNotificacao = z.enum([
  'pergunta',
  'ci-falhou',
  'falhou',
  'limite',
  'pr-aberto',
  'pronto',
  'ci-passou',
  'teste',
  /** Ajuste da v0.9: revisões e comentários no PR. */
  'pr-mudancas',
  'pr-aprovado',
  'pr-comentario',
  /** v0.10: a tarefa bloqueada por área começou; a equipe pausou perto do limite. */
  'equipe-liberada',
  'equipe-pausada',
]);
export type EventoNotificacao = z.infer<typeof EventoNotificacao>;

export const PRIORIDADE_DO_EVENTO: Record<EventoNotificacao, Prioridade> = {
  pergunta: 'alta',
  'ci-falhou': 'alta',
  falhou: 'alta',
  limite: 'alta',
  'pr-aberto': 'normal',
  pronto: 'normal',
  'ci-passou': 'baixa',
  teste: 'normal',
  'pr-mudancas': 'alta',
  'pr-aprovado': 'normal',
  'pr-comentario': 'normal',
  'equipe-liberada': 'normal',
  'equipe-pausada': 'baixa',
};

export const Notificacao = z.object({
  evento: EventoNotificacao,
  prioridade: Prioridade,
  titulo: z.string(),
  corpo: z.string(),
  projetoId: z.uuid().optional(),
  tarefaId: z.uuid().optional(),
  /** Link para abrir (PR, check do CI). */
  url: z.string().optional(),
});
export type Notificacao = z.infer<typeof Notificacao>;

export const CanalNotificacao = z.enum(['telegram', 'ntfy']);
export type CanalNotificacao = z.infer<typeof CanalNotificacao>;

const ChatIdTelegram = z
  .string()
  .trim()
  .regex(/^(-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/, 'Use o número do chat ou @canal.');
const TopicoNtfy = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,64}$/, 'Use só letras, números, _ e - no tópico.');

export const ConfigNotificacoes = z.object({
  telegram: z.object({
    ativo: z.boolean(),
    chatId: ChatIdTelegram.nullable(),
    prioridadeMinima: Prioridade,
    /** O token do bot está no cofre (o valor nunca sai do daemon). */
    temToken: z.boolean(),
  }),
  ntfy: z.object({
    ativo: z.boolean(),
    servidor: z.url({ protocol: /^https?$/ }),
    topico: TopicoNtfy.nullable(),
    prioridadeMinima: Prioridade,
    temToken: z.boolean(),
  }),
  ci: z.object({
    /** Um agente barato lê o log do CI que falhou, resume a causa e propõe a correção. */
    resumirFalha: z.boolean(),
  }),
});
export type ConfigNotificacoes = z.infer<typeof ConfigNotificacoes>;

/** Mudança nas notificações. Tokens só entram (string grava, `null` apaga); nunca voltam na leitura. */
export const SalvarNotificacoes = z
  .object({
    telegram: z
      .object({
        ativo: z.boolean(),
        chatId: ChatIdTelegram.nullable(),
        prioridadeMinima: Prioridade,
        token: z.string().trim().min(10).max(200).nullable(),
      })
      .partial()
      .strict(),
    ntfy: z
      .object({
        ativo: z.boolean(),
        servidor: z.url({ protocol: /^https?$/ }),
        topico: TopicoNtfy.nullable(),
        prioridadeMinima: Prioridade,
        token: z.string().trim().min(1).max(200).nullable(),
      })
      .partial()
      .strict(),
    ci: z.object({ resumirFalha: z.boolean() }).partial().strict(),
  })
  .partial()
  .strict();
export type SalvarNotificacoes = z.infer<typeof SalvarNotificacoes>;

export const TesteNotificacao = z.object({ canal: CanalNotificacao });
export type TesteNotificacao = z.infer<typeof TesteNotificacao>;

export const ResultadoTesteNotificacao = z.object({ ok: z.boolean(), mensagem: z.string() });
export type ResultadoTesteNotificacao = z.infer<typeof ResultadoTesteNotificacao>;

// ── Issues como tarefas ─────────────────────────────────────────────────────

export interface LinkDoProject {
  /** `dono/número`. */
  project: string;
  /** Número da visão (`/views/<v>`), se o link for de uma. */
  visao: number | null;
  /** `filterQuery` do link (já decodificado), se tiver. */
  filterQuery: string | null;
}

/** Lê o link do navegador `orgs|users/<x>/projects/<n>[/views/<v>][?filterQuery=...]`; `null` se não for um link de Project. */
export function lerLinkDoProject(valor: string): LinkDoProject | null {
  const m =
    /^https?:\/\/(?:www\.)?github\.com\/(?:orgs|users)\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/projects\/(\d{1,6})(?:\/views\/(\d{1,6}))?([/?#].*)?$/i.exec(
      valor.trim(),
    );
  if (!m) return null;
  let filterQuery: string | null = null;
  const consulta = /[?&]filterQuery=([^&#]*)/.exec(m[4] ?? '');
  if (consulta) {
    try {
      filterQuery = decodeURIComponent(consulta[1]!.replace(/\+/g, ' ')) || null;
    } catch {
      filterQuery = null;
    }
  }
  return { project: `${m[1]}/${m[2]}`, visao: m[3] ? Number(m[3]) : null, filterQuery };
}

/** `https://github.com/orgs/<org>/projects/<n>[/views/...]` (ou `users/<login>`) vira `<dono>/<n>`; o resto fica igual. */
export function projectDoLink(valor: string): string {
  return lerLinkDoProject(valor)?.project ?? valor;
}

export const FiltroIssuesCampos = z.object({
  label: z.string().trim().max(100).optional(),
  milestone: z.string().trim().max(100).optional(),
  /** Login do responsável (`assignee`). */
  responsavel: z.string().trim().max(100).optional(),
  /** Valor do campo Status do board (ex.: Ready); só com o GitHub Project. */
  status: z.string().trim().max(100).optional(),
  /** Número da visão do board; a busca usa o filtro dela. */
  visao: z.number().int().positive().optional(),
  /** Consulta livre na sintaxe do filtro do board (ex.: `status:Ready assignee:@me`). */
  consulta: z.string().trim().max(300).optional(),
  /** Valor do campo Priority do board (ex.: P1). */
  prioridade: z.string().trim().max(100).optional(),
  /** Valor do campo Item Type do board (ex.: Bug). */
  itemType: z.string().trim().max(100).optional(),
  /** Valor do campo Size do board (ex.: M). */
  tamanho: z.string().trim().max(100).optional(),
  /**
   * GitHub Project: `org/12` ou `@me/3` (usuário). Aceita também o link colado do navegador
   * (`https://github.com/orgs/org/projects/12`, com ou sem `/views/...`). Sem ele, as issues do repositório.
   */
  project: z
    .string()
    .trim()
    .regex(
      /^(@me|[A-Za-z0-9][A-Za-z0-9-]{0,38})\/\d{1,6}$/,
      'Use dono/número, como org/12, ou o link do Project.',
    )
    .optional(),
});

/**
 * Filtros da prévia de issues. O link colado do Project vira `dono/número`; o `/views/N` vira `visao` e o
 * `filterQuery`, `consulta` (os que o chamador já enviou valem mais). `visao` vindo da query string é texto.
 */
export const FiltroIssues = z.preprocess((valor) => {
  if (!valor || typeof valor !== 'object') return valor;
  const f: Record<string, unknown> = { ...(valor as Record<string, unknown>) };
  if (typeof f.visao === 'string' && /^\d+$/.test(f.visao)) f.visao = Number(f.visao);
  if (typeof f.project !== 'string') return f;
  const link = lerLinkDoProject(f.project);
  if (!link) return f;
  f.project = link.project;
  if (link.visao !== null && f.visao === undefined) f.visao = link.visao;
  if (link.filterQuery && f.consulta === undefined) f.consulta = link.filterQuery;
  return f;
}, FiltroIssuesCampos);
export type FiltroIssues = z.infer<typeof FiltroIssues>;

export const PreviaIssue = z.object({
  repo: z.string(),
  numero: z.number().int().positive(),
  titulo: z.string(),
  url: z.string(),
  autor: z.string(),
  /** Autor de fora do repositório (não é dono, membro nem colaborador): o agente só roda com aprovação. */
  externa: z.boolean(),
  rotulos: z.array(z.string()),
  /** Começo do texto da issue, para a prévia. */
  trecho: z.string(),
  tipoSugerido: TipoTarefa,
  locaisSugeridos: z.array(LocalTarefa),
  complexidadeSugerida: Complexidade,
  achados: z.array(AchadoInjecao),
  /** Já existe tarefa para esta issue. */
  jaImportada: z.boolean(),
  /** No workspace (v0.12): repositório (id no workspace) de onde a issue veio; ausente em projeto de um repositório. */
  repoId: z.string().optional(),
  /** Id global (node id) da issue; vazio quando ela não veio de um board. */
  issueId: z.string().default(''),
  /** Status da issue no board ligado (nome da coluna). */
  coluna: z.string().nullable().default(null),
  /** Campos lidos do board (pela correspondência) e os labels da issue. */
  campos: CamposTarefa.default(() => CamposTarefa.parse({})),
  /** Tarefa que já tem esta issue (por `tarefas_issues`); `jaImportada` é `tarefaLigada !== null`. */
  tarefaLigada: z.object({ id: z.string(), codigo: z.string() }).nullable().default(null),
  /** Issue pai nativa. */
  pai: z.object({ repo: z.string(), numero: z.number().int().positive() }).nullable().default(null),
});
export type PreviaIssue = z.infer<typeof PreviaIssue>;

export const ListaPreviaIssues = z.object({
  issues: z.array(PreviaIssue),
  /** Aviso (ex.: Project de usuário que o token não lê). */
  aviso: z.string().nullable(),
});
export type ListaPreviaIssues = z.infer<typeof ListaPreviaIssues>;

export const ItemImportarIssue = z.object({
  repo: z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/),
  numero: z.number().int().positive(),
  tipo: TipoTarefa.optional(),
  locais: z.array(LocalTarefa).max(50).optional(),
  complexidade: Complexidade.optional(),
});
export type ItemImportarIssue = z.infer<typeof ItemImportarIssue>;

export const ImportarIssues = z.object({
  issues: z.array(ItemImportarIssue).min(1).max(50),
  /** Importa mesmo com trechos suspeitos de prompt injection. */
  confirmarAchados: z.boolean().default(false),
  /** Grupos de issues que viram uma tarefa só (uma por repositório em cada grupo). */
  juntar: z
    .array(
      z
        .array(
          z.object({
            repo: z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/),
            numero: z.number().int().positive(),
          }),
        )
        .min(2),
    )
    .default([]),
  /** A raiz marcada traz as sub-issues ligadas (como `filha`; a raiz entra como `raiz`). */
  comFilhas: z.boolean().default(true),
});
export type ImportarIssues = z.infer<typeof ImportarIssues>;

/** Repositório da conta do GitHub (próprio, de colaboração ou de organização) para clonar num workspace. */
export const RepositorioGithub = z.object({
  repo: z.string(),
  url: z.string(),
  privado: z.boolean(),
});
export type RepositorioGithub = z.infer<typeof RepositorioGithub>;

/** Opções para filtrar a prévia pelo board (contagens pelas opções do Status nos itens abertos). */
export const FiltrosDoBoard = z.object({
  /** Quadro ligado a este Project; `null` quando só se leu o board. */
  quadroId: z.uuid().nullable(),
  colunas: z.array(z.object({ nome: z.string(), quantidade: z.number().int() })),
  /** O usuário conectado primeiro. */
  responsaveis: z.array(z.string()),
  labels: z.array(z.string()),
  milestones: z.array(z.string()),
  prioridades: z.array(z.string()),
  itemTypes: z.array(z.string()),
  tamanhos: z.array(z.string()),
  /** Filtros da visão ou do `filterQuery` do link colado. */
  filtroDoLink: FiltroIssues.nullable(),
  /** Board grande demais para ler inteiro: as contagens e as listas são parciais. */
  aviso: z.string().nullable().default(null),
});
export type FiltrosDoBoard = z.infer<typeof FiltrosDoBoard>;
