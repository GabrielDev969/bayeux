import { z } from 'zod';
import { NoResumo, Linhas, TipoNo } from './grafo.js';
import { Esforco } from './instrucoes.js';
import { ModeloAgente } from './uso.js';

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

/** Etapas do fluxo de agentes e o entregável de cada uma (`.bayeux/tarefas/<pasta>/`). */
export const ETAPAS = ['estudo', 'execucao', 'revisao', 'testes'] as const;
export const NomeEtapa = z.enum(ETAPAS);
export type NomeEtapa = z.infer<typeof NomeEtapa>;

export const ARQUIVO_DA_ETAPA: Record<NomeEtapa, string> = {
  estudo: 'estudo.md',
  execucao: 'execucao.md',
  revisao: 'revisao.md',
  testes: 'testes.md',
};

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

export const CriarTarefa = FormularioTarefa.extend({
  /** Prompt como o usuário deixou na saída do formulário. */
  prompt: z.string().trim().min(1, 'O prompt está vazio.').max(100_000),
  /** Modelo, esforço e servidores MCP escolhidos no formulário; ausente = automático ou padrão do projeto (v0.6). */
  modelo: ModeloAgente.nullable().optional(),
  esforco: Esforco.nullable().optional(),
  mcps: z.array(z.string().min(1)).nullable().optional(),
});
export type CriarTarefa = z.infer<typeof CriarTarefa>;

export const MudarStatus = z.object({ status: StatusTarefa });
export type MudarStatus = z.infer<typeof MudarStatus>;

export const EditarPrompt = z.object({ prompt: z.string().trim().min(1, 'O prompt está vazio.').max(100_000) });
export type EditarPrompt = z.infer<typeof EditarPrompt>;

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
  criadaEm: z.iso.datetime(),
  atualizadaEm: z.iso.datetime(),
});
export type Tarefa = z.infer<typeof Tarefa>;

export const StatusEtapa = z.enum(['pendente', 'concluida']);
export type StatusEtapa = z.infer<typeof StatusEtapa>;

export const Etapa = z.object({
  etapa: NomeEtapa,
  /** Entregável relativo à raiz do projeto. */
  arquivo: z.string(),
  status: StatusEtapa,
  /** Quantas vezes o agente entrou na etapa (1 = feita de primeira; v0.6). */
  tentativas: z.number().int().nonnegative().default(0),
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
