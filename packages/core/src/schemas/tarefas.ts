import { z } from 'zod';
import { NoResumo, Linhas, TipoNo } from './grafo.js';
import { Esforco } from './instrucoes.js';
import { ModeloAgente } from './uso.js';
import { PapelRepositorio } from './workspace.js';

// ── Tipos, status e complexidade ──────────────────────────────────────────────

export const TIPOS_TAREFA = ['feature', 'melhoria', 'bug', 'refatoracao', 'documentacao', 'outro'] as const;
export const TipoTarefa = z.enum(TIPOS_TAREFA);
export type TipoTarefa = z.infer<typeof TipoTarefa>;

export const ROTULO_TIPO_TAREFA: Record<TipoTarefa, string> = {
  feature: 'Nova feature',
  melhoria: 'Melhoria',
  bug: 'Bug',
  refatoracao: 'Refatoração',
  documentacao: 'Documentação',
  outro: 'Outro',
};

/** Ciclo de status da especificação ("Gerador de prompt e tarefas"), na ordem do quadro. */
export const STATUS_TAREFA = [
  'na-fila',
  'estudando',
  'trabalhando',
  'revisando',
  'testando',
  /** O agente terminou e entregou; só o usuário põe Pronto (ou devolve com ajustes). */
  'para-revisar',
  'pronto',
  'aguardando',
  'bloqueado',
  'falhou',
] as const;
export const StatusTarefa = z.enum(STATUS_TAREFA);
export type StatusTarefa = z.infer<typeof StatusTarefa>;

export const ROTULO_STATUS_TAREFA: Record<StatusTarefa, string> = {
  'na-fila': 'Na fila',
  estudando: 'Estudando',
  trabalhando: 'Trabalhando',
  revisando: 'Revisando',
  testando: 'Testando',
  'para-revisar': 'Para revisar',
  pronto: 'Pronto',
  aguardando: 'Aguardando você',
  bloqueado: 'Bloqueado',
  falhou: 'Falhou',
};

export const COMPLEXIDADES = ['simples', 'media', 'complexa'] as const;
export const Complexidade = z.enum(COMPLEXIDADES);
export type Complexidade = z.infer<typeof Complexidade>;

export const ROTULO_COMPLEXIDADE: Record<Complexidade, string> = {
  simples: 'simples',
  media: 'média',
  complexa: 'complexa',
};

/**
 * Etapas embutidas do fluxo de agentes e o entregável de cada uma (`.bayeux/tarefas/<pasta>/`). Desde o
 * ajuste da v0.10, uma equipe pode criar etapas próprias (`ux`, `docs`...), cada uma com um tipo.
 */
export const ETAPAS = ['estudo', 'execucao', 'revisao', 'seguranca', 'testes'] as const;
export const EtapaEmbutida = z.enum(ETAPAS);
export type EtapaEmbutida = z.infer<typeof EtapaEmbutida>;

/**
 * Id de etapa: uma embutida ou uma criada pela equipe (letras minúsculas, números e hífens). Numa tarefa com
 * vários repositórios (v0.12), a cópia de uma etapa de escrita para um repositório ganha `@<repo>`
 * (`execucao@backend`); o `equipe.yaml` não usa o `@`.
 */
export const NomeEtapa = z
  .string()
  .regex(/^[a-z][a-z0-9-]{0,39}(@[a-z0-9][a-z0-9._-]{0,99})?$/, 'Use letras minúsculas, números e hífens (ex.: "ux", "docs").');
export type NomeEtapa = z.infer<typeof NomeEtapa>;

/** Etapa sem o repositório da cópia (`execucao@backend` → `execucao`). */
export function etapaBase(etapa: string): string {
  const i = etapa.indexOf('@');
  return i < 0 ? etapa : etapa.slice(0, i);
}

/** Repositório da cópia da etapa (`execucao@backend` → `backend`); `null` na etapa sem cópia. */
export function repoDaEtapa(etapa: string): string | null {
  const i = etapa.indexOf('@');
  return i < 0 ? null : etapa.slice(i + 1);
}

/** Etapas que toda tarefa tem desde a criação; `seguranca` e as próprias só nas equipes que as declaram. */
export const ETAPAS_BASE = ['estudo', 'execucao', 'revisao', 'testes'] as const satisfies readonly EtapaEmbutida[];

/**
 * Tipo da etapa (ajuste da v0.10): define a coluna do Kanban, as ferramentas mínimas, se ela julga
 * (aprova ou reprova) e o limite de voltas. Com o tipo, as etapas ficam livres e o Kanban fica fixo.
 */
export const TIPOS_ETAPA = ['leitura', 'escrita', 'julgamento', 'teste'] as const;
export const TipoEtapa = z.enum(TIPOS_ETAPA);
export type TipoEtapa = z.infer<typeof TipoEtapa>;

export const ROTULO_TIPO_ETAPA: Record<TipoEtapa, string> = {
  leitura: 'Leitura (estuda, não edita)',
  escrita: 'Escrita (edita o código)',
  julgamento: 'Julgamento (aprova ou reprova)',
  teste: 'Teste (roda e relata)',
};

/** Status da tarefa enquanto uma etapa de cada tipo roda. */
export const STATUS_DO_TIPO = {
  leitura: 'estudando',
  escrita: 'trabalhando',
  julgamento: 'revisando',
  teste: 'testando',
} as const satisfies Record<TipoEtapa, string>;

export const TIPO_DA_ETAPA: Record<EtapaEmbutida, TipoEtapa> = {
  estudo: 'leitura',
  execucao: 'escrita',
  revisao: 'julgamento',
  seguranca: 'julgamento',
  testes: 'teste',
};

export const ARQUIVO_DA_ETAPA: Record<EtapaEmbutida, string> = {
  estudo: 'estudo.md',
  execucao: 'execucao.md',
  revisao: 'revisao.md',
  seguranca: 'seguranca.md',
  testes: 'testes.md',
};

export const ROTULO_ETAPA: Record<EtapaEmbutida, string> = {
  estudo: 'Estudo',
  execucao: 'Execução',
  revisao: 'Revisão',
  seguranca: 'Segurança',
  testes: 'Testes',
};

/** Status da tarefa enquanto cada etapa embutida roda. */
export const STATUS_DA_ETAPA = {
  estudo: 'estudando',
  execucao: 'trabalhando',
  revisao: 'revisando',
  seguranca: 'revisando',
  testes: 'testando',
} as const satisfies Record<EtapaEmbutida, string>;

export function ehEtapaEmbutida(etapa: string): etapa is EtapaEmbutida {
  return (ETAPAS as readonly string[]).includes(etapa);
}

/** "Ux e acessibilidade" de `ux-e-acessibilidade`; o nome das embutidas. */
export function rotuloPadraoDaEtapa(etapa: string): string {
  if (ehEtapaEmbutida(etapa)) return ROTULO_ETAPA[etapa];
  const t = etapa.replace(/-/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Entregável padrão: o das embutidas, `<id>.md` nas próprias. */
export function arquivoPadraoDaEtapa(etapa: string): string {
  return ehEtapaEmbutida(etapa) ? ARQUIVO_DA_ETAPA[etapa] : `${etapa}.md`;
}

/** Nomes que a pasta da tarefa já usa e uma etapa não pode tomar como entregável. */
export const ARQUIVOS_RESERVADOS = ['pedido.md', 'verificacao.md', 'git.json'] as const;

/** Resultado que revisão e testes informam em `concluir_etapa` (v0.10). */
export const ResultadoEtapa = z.enum(['aprovado', 'reprovado']);
export type ResultadoEtapa = z.infer<typeof ResultadoEtapa>;

/** Entregável da verificação determinística (lint, typecheck, testes e segurança), gravado pelo daemon. */
export const ARQUIVO_VERIFICACAO = 'verificacao.md';

export const ARQUIVO_PEDIDO = 'pedido.md';

// ── Formulário ────────────────────────────────────────────────────────────────

const Texto = z.string().trim().max(10_000);
const TextoObrigatorio = (mensagem: string) => Texto.min(1, mensagem);
const Criterios = z.array(z.string().trim().min(1).max(500)).max(30).default([]);

function camposMelhoria() {
  return {
    incomoda: Texto.default(''),
    desejado: TextoObrigatorio('Descreva o resultado desejado.'),
    naoPodeMudar: Texto.default(''),
    criterios: Criterios,
  };
}

/** Documentação e outro: a especificação não define campos, então usamos os genéricos. */
function camposGenericos() {
  return {
    objetivo: TextoObrigatorio('Descreva o objetivo.'),
    esperado: Texto.default(''),
    criterios: Criterios,
  };
}

/** Detalhes por tipo (especificação, passo 3 do formulário). */
export const DetalhesTarefa = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('bug'),
    atual: TextoObrigatorio('Descreva o que acontece.'),
    esperado: TextoObrigatorio('Descreva como deveria funcionar.'),
    passos: Texto.default(''),
    logs: Texto.default(''),
    criterios: Criterios,
  }),
  z.object({
    tipo: z.literal('feature'),
    ondeEntra: Texto.default(''),
    esperado: TextoObrigatorio('Descreva o comportamento esperado.'),
    regras: Texto.default(''),
    criterios: Criterios,
  }),
  z.object({ tipo: z.literal('melhoria'), ...camposMelhoria() }),
  z.object({ tipo: z.literal('refatoracao'), ...camposMelhoria() }),
  z.object({ tipo: z.literal('documentacao'), ...camposGenericos() }),
  z.object({ tipo: z.literal('outro'), ...camposGenericos() }),
]);
export type DetalhesTarefa = z.infer<typeof DetalhesTarefa>;

/** Lugar do grafo escolhido no seletor "Onde": um nó e, opcionalmente, um componente dele. */
export const LocalTarefa = z.object({
  noId: z.string().min(1).max(300),
  tipo: TipoNo,
  nome: z.string().min(1).max(300),
  componente: z.string().min(1).max(300).optional(),
  /** Repositório do nó, no workspace (id do projeto do repositório); ausente num projeto de um repositório. */
  projetoId: z.string().min(1).max(100).optional(),
});
export type LocalTarefa = z.infer<typeof LocalTarefa>;

export const FormularioTarefa = z.object({
  titulo: z.string().trim().min(1, 'Dê um título à tarefa.').max(200),
  locais: z.array(LocalTarefa).max(50).default([]),
  detalhes: DetalhesTarefa,
  /** Escolha do usuário; sem ela, vale a sugestão do sistema. */
  complexidade: Complexidade.optional(),
  /** Conta da tarefa (v0.5.1); sem ela, vale a do projeto. */
  contaId: z.uuid().nullable().optional(),
});
export type FormularioTarefa = z.infer<typeof FormularioTarefa>;

/** Resposta de `POST /projetos/:id/tarefas/prompt` (prévia, nada é gravado). */
export const PromptGerado = z.object({
  /** Código que a tarefa deve receber ao ser criada agora. */
  codigo: z.string(),
  prompt: z.string(),
  complexidadeSugerida: Complexidade,
  motivos: z.array(z.string()),
  /** Notas do grafo citadas (caminho relativo à raiz do projeto). */
  notas: z.array(z.string()),
  /** Arquivos prováveis citados. */
  arquivos: z.array(z.string()),
});
export type PromptGerado = z.infer<typeof PromptGerado>;

// ── Campos, colunas e issues (v0.13) ──────────────────────────────────────────

/** Campos sem padrão: base do `PATCH` (só os enviados mudam). */
const CamposTarefaBase = z.object({
  labels: z.array(z.string().trim().min(1).max(100)).max(30),
  inicio: z.iso.date().nullable(),
  entrega: z.iso.date().nullable(),
  prioridade: z.string().trim().max(50).nullable(),
  tamanho: z.string().trim().max(50).nullable(),
  pontos: z.number().nonnegative().max(1000).nullable(),
  tipoNoBoard: z.string().trim().max(50).nullable(),
});

export const CamposTarefa = z.object({
  labels: CamposTarefaBase.shape.labels.default([]),
  inicio: CamposTarefaBase.shape.inicio.default(null),
  entrega: CamposTarefaBase.shape.entrega.default(null),
  prioridade: CamposTarefaBase.shape.prioridade.default(null),
  tamanho: CamposTarefaBase.shape.tamanho.default(null),
  pontos: CamposTarefaBase.shape.pontos.default(null),
  tipoNoBoard: CamposTarefaBase.shape.tipoNoBoard.default(null),
});
export type CamposTarefa = z.infer<typeof CamposTarefa>;

/** `PATCH` dos campos: só os enviados mudam. */
export const EditarCamposTarefa = CamposTarefaBase.partial().strict();
export type EditarCamposTarefa = z.infer<typeof EditarCamposTarefa>;

export const OrigemColuna = z.enum(['usuario', 'agente', 'sistema', 'board']);
export type OrigemColuna = z.infer<typeof OrigemColuna>;

export const ColunaDaTarefa = z.object({
  quadroId: z.uuid(),
  colunaId: z.uuid(),
  mudadaEm: z.iso.datetime(),
  origem: OrigemColuna,
  /** Tarefa com várias issues em colunas diferentes (desenho §1). */
  porRepositorio: z.array(z.object({ repoId: z.string(), colunaId: z.uuid() })).default([]),
});
export type ColunaDaTarefa = z.infer<typeof ColunaDaTarefa>;

export const IssueLigada = z.object({
  repoId: z.string(),
  repo: z.string(),
  numero: z.number().int().positive(),
  url: z.string(),
  issueId: z.string(),
  itemId: z.string().nullable(),
  quadroId: z.uuid().nullable(),
  pontos: z.number().nullable(),
  papel: z.enum(['filha', 'raiz']),
});
export type IssueLigada = z.infer<typeof IssueLigada>;

/** Issue pai (raiz) das issues da tarefa, com a tarefa do Bayeux ligada a ela, se houver. */
export const RaizDaTarefa = z.object({
  tarefaId: z.string().nullable(),
  codigo: z.string().nullable(),
  repo: z.string(),
  numero: z.number().int().positive(),
});
export type RaizDaTarefa = z.infer<typeof RaizDaTarefa>;

/** Tarefa cuja issue é sub-issue de uma issue desta tarefa. */
export const FilhaDaTarefa = z.object({
  tarefaId: z.string(),
  codigo: z.string(),
  titulo: z.string(),
  status: StatusTarefa,
});
export type FilhaDaTarefa = z.infer<typeof FilhaDaTarefa>;

/**
 * Tarefa de acompanhamento: a da issue raiz, com sub-issues como tarefas próprias. Não roda agente: os agentes
 * trabalham nas filhas.
 */
export function tarefaDeAcompanhamento(t: { issues: Pick<IssueLigada, 'papel'>[]; filhas: unknown[] }): boolean {
  return t.filhas.length > 0 && t.issues.some((i) => i.papel === 'raiz');
}

export const CampoLidoDoBoard = z.object({ nome: z.string(), valor: z.string() });
export type CampoLidoDoBoard = z.infer<typeof CampoLidoDoBoard>;

export const CriarTarefa = FormularioTarefa.extend({
  /** Prompt como o usuário deixou na saída do formulário. */
  prompt: z.string().trim().min(1, 'O prompt está vazio.').max(100_000),
  /** Modelo, esforço e servidores MCP escolhidos no formulário; ausente = automático ou padrão do projeto (v0.6). */
  modelo: ModeloAgente.nullable().optional(),
  esforco: Esforco.nullable().optional(),
  mcps: z.array(z.string().min(1)).nullable().optional(),
  /**
   * Workspace (v0.12): ids dos repositórios, na ordem de execução. Ausente ou vazio: vêm dos `projetoId`
   * dos `locais`, na ordem por papel (infra → backend → frontend → outro).
   */
  repositorios: z.array(z.string().min(1).max(100)).max(50).optional(),
  /** Campos iniciais (v0.13). */
  campos: CamposTarefa.optional(),
});
export type CriarTarefa = z.infer<typeof CriarTarefa>;

export const MudarStatus = z.object({ status: StatusTarefa });
export type MudarStatus = z.infer<typeof MudarStatus>;

export const EditarPrompt = z.object({ prompt: z.string().trim().min(1, 'O prompt está vazio.').max(100_000) });
export type EditarPrompt = z.infer<typeof EditarPrompt>;

/** Conversa sobre o pedido (v0.14): guardada em `conversa-pedido.json` na pasta da tarefa. */
export const MensagemPedido = z.object({ papel: z.enum(['usuario', 'ia']), texto: z.string(), em: z.string() });
export type MensagemPedido = z.infer<typeof MensagemPedido>;

export const PropostaPedido = z.object({ pedido: z.string(), resumo: z.string() });
export type PropostaPedido = z.infer<typeof PropostaPedido>;

export const ConversaPedido = z.object({
  id: z.string(),
  tarefaId: z.string(),
  mensagens: z.array(MensagemPedido),
  proposta: PropostaPedido.nullable(),
  aceitaEm: z.string().nullable(),
});
export type ConversaPedido = z.infer<typeof ConversaPedido>;

export const EnviarMensagemPedido = z.object({ texto: z.string().trim().min(1, 'A mensagem está vazia.').max(10_000) });
export type EnviarMensagemPedido = z.infer<typeof EnviarMensagemPedido>;

/** Uma versão do pedido guardada em `.bayeux/prompts/`: o nome do arquivo e quando foi gravada. */
export const VersaoPedido = z.object({ arquivo: z.string(), em: z.string() });
export type VersaoPedido = z.infer<typeof VersaoPedido>;

export const DiffVersoesPedido = z.object({ de: z.string().min(1), para: z.string().min(1) });
export type DiffVersoesPedido = z.infer<typeof DiffVersoesPedido>;

export const LinhaDiffPedido = z.object({ tipo: z.enum(['igual', 'mais', 'menos']), texto: z.string() });
export type LinhaDiffPedido = z.infer<typeof LinhaDiffPedido>;

export const DiffPedido = z.object({ linhas: z.array(LinhaDiffPedido) });
export type DiffPedido = z.infer<typeof DiffPedido>;

export const FiltroTarefas = z.object({ status: StatusTarefa.optional(), contaId: z.uuid().optional() });
export type FiltroTarefas = z.infer<typeof FiltroTarefas>;

// ── Entidades ─────────────────────────────────────────────────────────────────

/** `T-001`, `T-012`, `T-1000`. */
export const CODIGO_TAREFA = /^T-\d{3,}$/;

export function codigoDaTarefa(numero: number): string {
  return `T-${String(numero).padStart(3, '0')}`;
}

/** De onde a tarefa veio, quando não foi criada no formulário (v0.9: issue do GitHub). */
export const OrigemTarefa = z.object({
  tipo: z.literal('github-issue'),
  repo: z.string(),
  numero: z.number().int().positive(),
  url: z.string(),
  autor: z.string(),
  /** Autor de fora do repositório: o agente só inicia depois de `aprovadaEm`. */
  externa: z.boolean(),
  aprovadaEm: z.iso.datetime().nullable(),
});
export type OrigemTarefa = z.infer<typeof OrigemTarefa>;

export const Tarefa = z.object({
  id: z.uuid(),
  projetoId: z.uuid(),
  numero: z.number().int().positive(),
  codigo: z.string().regex(CODIGO_TAREFA),
  titulo: z.string(),
  tipo: TipoTarefa,
  status: StatusTarefa,
  complexidade: Complexidade,
  complexidadeSugerida: Complexidade,
  locais: z.array(LocalTarefa),
  detalhes: DetalhesTarefa,
  prompt: z.string(),
  /** Pasta dos entregáveis, relativa à raiz do projeto (`.bayeux/tarefas/T-001-slug`). */
  pasta: z.string(),
  /** Conta escolhida para a tarefa; `null` usa a do projeto. */
  contaId: z.uuid().nullable().default(null),
  /** Modelo e esforço escolhidos à mão; `null` segue a complexidade (v0.6). */
  modelo: ModeloAgente.nullable().default(null),
  esforco: Esforco.nullable().default(null),
  /** Servidores MCP ligados na tarefa; `null` usa o padrão do projeto (v0.6). */
  mcps: z.array(z.string()).nullable().default(null),
  /** Issue de origem (v0.9); `null` nas criadas no formulário. */
  origem: OrigemTarefa.nullable().default(null),
  /** Equipe da tarefa (v0.10): id de uma equipe do projeto, `agente-unico` ou `null` (a do projeto, senão a padrão). */
  equipe: z.string().nullable().default(null),
  /** Urgente não é pausada perto do limite da conta (v0.10). */
  urgente: z.boolean().default(false),
  /** Workspace (v0.12): ids dos repositórios da tarefa, na ordem de execução; `[]` num projeto de um repositório. */
  repositorios: z.array(z.string()).default([]),
  /** Campos do board (v0.13). */
  campos: CamposTarefa.default(() => CamposTarefa.parse({})),
  /** Coluna em cada quadro (v0.13); `[]` até a tarefa entrar num quadro. */
  colunas: z.array(ColunaDaTarefa).default([]),
  /** Issues ligadas (v0.13). */
  issues: z.array(IssueLigada).default([]),
  /** Issue pai das issues desta tarefa (sub-issue de outra); `null` sem pai (v0.13). */
  raiz: RaizDaTarefa.nullable().default(null),
  /** Tarefas das sub-issues das issues desta tarefa (v0.13). */
  filhas: z.array(FilhaDaTarefa).default([]),
  /** Campos do board sem correspondência, só para exibir (v0.13). */
  camposDoBoard: z.array(CampoLidoDoBoard).default([]),
  /** Aviso da última leitura do board; `null` sem aviso (v0.13). */
  avisoBoard: z.string().nullable().default(null),
  criadaEm: z.iso.datetime(),
  atualizadaEm: z.iso.datetime(),
});
export type Tarefa = z.infer<typeof Tarefa>;

/** `pulada`: a condição (`quando`) da etapa na equipe não bateu com a tarefa (ajuste da v0.10). */
export const StatusEtapa = z.enum(['pendente', 'concluida', 'pulada']);
export type StatusEtapa = z.infer<typeof StatusEtapa>;

export const Etapa = z.object({
  etapa: NomeEtapa,
  /** Nome para a tela ("UX e acessibilidade"); nas embutidas, o rótulo delas. */
  nome: z.string().default(''),
  tipo: TipoEtapa.default('escrita'),
  /** Entregável relativo à raiz do projeto. */
  arquivo: z.string(),
  status: StatusEtapa,
  /** Quantas vezes o agente entrou na etapa (1 = feita de primeira; v0.6). */
  tentativas: z.number().int().nonnegative().default(0),
  /** Último julgamento de revisão ou testes (v0.10); `null` nas etapas sem julgamento. */
  resultado: ResultadoEtapa.nullable().default(null),
  motivo: z.string().nullable().default(null),
  atualizadaEm: z.iso.datetime(),
});
export type Etapa = z.infer<typeof Etapa>;

/** Quem mudou o status. Ausente nas mudanças gravadas antes da v0.5 (eram todas do usuário). */
export const OrigemStatus = z.enum(['usuario', 'agente', 'sistema']);
export type OrigemStatus = z.infer<typeof OrigemStatus>;

export const MudancaStatus = z.object({
  de: StatusTarefa.nullable(),
  para: StatusTarefa,
  em: z.iso.datetime(),
  origem: OrigemStatus.optional(),
  /** Motivo dado pelo agente em `atualizar_status`. */
  motivo: z.string().optional(),
});
export type MudancaStatus = z.infer<typeof MudancaStatus>;

export const TarefaDetalhe = z.object({
  tarefa: Tarefa,
  etapas: z.array(Etapa),
  historico: z.array(MudancaStatus),
});
export type TarefaDetalhe = z.infer<typeof TarefaDetalhe>;

export const ListaTarefas = z.array(Tarefa);

// ── Seletor "Onde" ────────────────────────────────────────────────────────────

export const ComponenteLocal = z.object({
  nome: z.string(),
  arquivo: z.string(),
  linhas: Linhas,
});
export type ComponenteLocal = z.infer<typeof ComponenteLocal>;

/** Uma tela com os componentes dela e as rotas de API que ela alcança. */
export const RamoLocal = z.object({
  tela: NoResumo,
  componentes: z.array(ComponenteLocal),
  rotas: z.array(NoResumo),
});
export type RamoLocal = z.infer<typeof RamoLocal>;

export const ArvoreLocal = z.array(RamoLocal);
export type ArvoreLocal = z.infer<typeof ArvoreLocal>;

/**
 * Árvore do "Onde" de um workspace (v0.12): a de cada repositório, na ordem por papel. Repositório sem a pasta
 * no disco (`disponivel: false`) entra com a árvore vazia.
 */
export const ArvoreLocalWorkspace = z.object({
  repositorios: z.array(
    z.object({
      repoId: z.string(),
      /** Id do projeto do repositório: vai em `LocalTarefa.projetoId`. */
      projetoId: z.string(),
      papel: PapelRepositorio,
      disponivel: z.boolean(),
      arvore: ArvoreLocal,
    }),
  ),
});
export type ArvoreLocalWorkspace = z.infer<typeof ArvoreLocalWorkspace>;

/** Nó achado na busca do workspace, com o repositório dele. */
export const NoResumoWorkspace = NoResumo.extend({ projetoId: z.string(), repoId: z.string() });
export type NoResumoWorkspace = z.infer<typeof NoResumoWorkspace>;
