import { z } from 'zod';
import { MODOS_PERMISSAO } from './agente.js';
import { CategoriaAvisoBay } from './configuracoes.js';
import { FiltroIssues } from './git.js';
import { EnviarAoGithub } from './quadros.js';
import { Complexidade, LocalTarefa, TipoTarefa } from './tarefas.js';
import { PapelRepositorio } from './workspace.js';

/**
 * Bay, o assistente geral (v0.11): conversa e voz que olha todos os projetos e propõe ações. Cada ação
 * nasce pendente e só roda quando o usuário confirma no cartão (D-019).
 */

const IdItem = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use letras minúsculas, números e hífens.')
  .max(64);
const CodigoTarefa = z.string().regex(/^T-\d{3,}$/, 'Use o código da tarefa (T-001).');
const ItemIssue = z.object({ repo: z.string().min(1).max(200), numero: z.number().int().positive() });

export const TIPOS_ACAO_BAY = [
  'criar_tarefa',
  'iniciar_tarefa',
  'continuar_equipe',
  'responder_tarefa',
  'pausar',
  'interromper',
  'propor_equipe',
  'propor_agente',
  'propor_processo',
  'enviar_tarefa_github',
  'abrir',
  'responder_pergunta',
  'importar_issues',
  'ligar_board',
  'importar_issues_novas',
  'dispensar_issues_novas',
  'criar_workspace',
  'adicionar_repositorio',
  'abrir_projeto',
  'importar_skills',
  'gerar_instrucoes',
  'reindexar_grafo',
  'mover_coluna',
] as const;
export const TipoAcaoBay = z.enum(TIPOS_ACAO_BAY);
export type TipoAcaoBay = z.infer<typeof TipoAcaoBay>;

export const ROTULO_ACAO_BAY: Record<TipoAcaoBay, string> = {
  criar_tarefa: 'Criar tarefa',
  iniciar_tarefa: 'Iniciar tarefa',
  continuar_equipe: 'Continuar a equipe',
  responder_tarefa: 'Responder o agente',
  pausar: 'Pausar o agente',
  interromper: 'Interromper o agente',
  propor_equipe: 'Gravar equipe',
  propor_agente: 'Gravar agente',
  propor_processo: 'Gravar processo de entrega',
  enviar_tarefa_github: 'Enviar a tarefa ao GitHub',
  abrir: 'Abrir',
  responder_pergunta: 'Responder a pergunta do agente',
  importar_issues: 'Importar issues',
  ligar_board: 'Ligar o board',
  importar_issues_novas: 'Importar as issues novas',
  dispensar_issues_novas: 'Dispensar as issues novas',
  criar_workspace: 'Criar o workspace',
  adicionar_repositorio: 'Adicionar o repositório',
  abrir_projeto: 'Abrir o projeto',
  importar_skills: 'Importar skills',
  gerar_instrucoes: 'Gerar as instruções',
  reindexar_grafo: 'Reindexar o grafo',
  mover_coluna: 'Mover a tarefa de coluna',
};

/** Ações que só navegam no app: rodam na hora, sem confirmação. */
export const ACOES_SEM_CONFIRMACAO: readonly TipoAcaoBay[] = ['abrir'];

/** Telas que o Bay sabe abrir (ação `abrir`). As de projeto pedem `projeto`; `tarefa` pede também a tarefa. */
export const DESTINOS_BAY = [
  'projetos',
  'projeto',
  'workspace',
  'tarefas',
  'tarefa',
  'enviar_tarefa',
  'importar_issues',
  'issues_novas',
  'board',
  'processo',
  'grafo',
  'instrucoes',
  'importar_skills',
  'biblioteca',
  'limites',
  'configuracoes',
] as const;
export const DestinoBay = z.enum(DESTINOS_BAY);
export type DestinoBay = z.infer<typeof DestinoBay>;

/** Abas da tela da tarefa que o Bay abre: `pedido` é "Conversar sobre o pedido" (v0.14). */
export const ABAS_TAREFA_BAY = ['pedido', 'historico'] as const;
export const AbaTarefaBay = z.enum(ABAS_TAREFA_BAY);
export type AbaTarefaBay = z.infer<typeof AbaTarefaBay>;
export const DESTINOS_DE_PROJETO: readonly DestinoBay[] = [
  'projeto',
  'workspace',
  'tarefas',
  'tarefa',
  'enviar_tarefa',
  'importar_issues',
  'issues_novas',
  'board',
  'processo',
  'grafo',
  'instrucoes',
  'importar_skills',
];

/** Campos do formulário (v0.4) que o Bay pergunta, por tipo de tarefa, na ordem; `obrigatorio` como no `DetalhesTarefa`. */
export const CAMPOS_TAREFA_BAY: Record<
  TipoTarefa,
  { campo: string; rotulo: string; obrigatorio: boolean }[]
> = {
  bug: [
    { campo: 'atual', rotulo: 'O que acontece', obrigatorio: true },
    { campo: 'esperado', rotulo: 'Como deveria funcionar', obrigatorio: true },
    { campo: 'passos', rotulo: 'Passos para reproduzir', obrigatorio: false },
  ],
  feature: [
    { campo: 'esperado', rotulo: 'Comportamento esperado', obrigatorio: true },
    { campo: 'ondeEntra', rotulo: 'Onde entra', obrigatorio: false },
    { campo: 'regras', rotulo: 'Regras', obrigatorio: false },
  ],
  melhoria: [
    { campo: 'desejado', rotulo: 'Resultado desejado', obrigatorio: true },
    { campo: 'incomoda', rotulo: 'O que incomoda hoje', obrigatorio: false },
    { campo: 'naoPodeMudar', rotulo: 'O que não pode mudar', obrigatorio: false },
  ],
  refatoracao: [
    { campo: 'desejado', rotulo: 'Resultado desejado', obrigatorio: true },
    { campo: 'incomoda', rotulo: 'O que incomoda hoje', obrigatorio: false },
    { campo: 'naoPodeMudar', rotulo: 'O que não pode mudar', obrigatorio: false },
  ],
  documentacao: [
    { campo: 'objetivo', rotulo: 'Objetivo', obrigatorio: true },
    { campo: 'esperado', rotulo: 'Como deve ficar', obrigatorio: false },
  ],
  outro: [
    { campo: 'objetivo', rotulo: 'Objetivo', obrigatorio: true },
    { campo: 'esperado', rotulo: 'Como deve ficar', obrigatorio: false },
  ],
};

/** Tarefa que o Bay monta conversando (v0.11): vira a ação `criar_tarefa` quando não falta nada. */
export const RascunhoTarefaBay = z.object({
  projeto: z.uuid().nullable().default(null),
  /** Nome do projeto, para o cartão. */
  nomeProjeto: z.string().nullable().default(null),
  titulo: z.string().max(200).nullable().default(null),
  tipoTarefa: TipoTarefa.nullable().default(null),
  /** Campos do tipo (`CAMPOS_TAREFA_BAY`). */
  campos: z.record(z.string(), z.string().max(4000)).default({}),
  /** O que o usuário disse sobre onde mexer, e o lugar do grafo encontrado. */
  onde: z.string().max(300).nullable().default(null),
  locais: z.array(LocalTarefa).max(5).default([]),
  complexidade: Complexidade.nullable().default(null),
  /** Rótulos do que ainda falta (obrigatórios). */
  faltando: z.array(z.string()).default([]),
  /** Prévia do gerador (código e complexidade sugerida), quando completo. */
  previa: z
    .object({ codigo: z.string(), complexidade: Complexidade, arquivos: z.array(z.string()) })
    .nullable()
    .default(null),
  /** Ação `criar_tarefa` pendente feita a partir deste rascunho. */
  acao: z.number().int().nonnegative().nullable().default(null),
});
export type RascunhoTarefaBay = z.infer<typeof RascunhoTarefaBay>;

/** Resposta à pergunta do agente que o Bay pode dar (subconjunto de `RespostaPergunta`). */
export const RespostaPeloBay = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('permissao'),
    decisao: z.enum(['permitir', 'negar']),
    motivo: z.string().trim().max(4000).default(''),
  }),
  z.object({
    tipo: z.literal('escolha'),
    respostas: z.record(z.string(), z.string().trim().min(1).max(4000)),
  }),
  z.object({ tipo: z.literal('ajuda'), texto: z.string().trim().min(1).max(4000) }),
]);
export type RespostaPeloBay = z.infer<typeof RespostaPeloBay>;

/** O que a IA manda no bloco `<acao tipo="...">{json}</acao>`: projeto pelo id, tarefa pelo código. */
export const DadosAcaoBay = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('criar_tarefa'),
    projeto: z.uuid(),
    titulo: z.string().trim().min(1).max(200),
    tipoTarefa: TipoTarefa.default('feature'),
    /** O que fazer (bug: o que acontece hoje). Sem `campos`, é obrigatória. */
    descricao: z.string().trim().max(4000).optional(),
    /** Campos do formulário por tipo (`CAMPOS_TAREFA_BAY`), vindos do rascunho. */
    campos: z.record(z.string(), z.string().max(4000)).optional(),
    locais: z.array(LocalTarefa).max(5).optional(),
    /** Como deve ficar (opcional; no bug, o comportamento esperado). */
    esperado: z.string().trim().max(4000).optional(),
    complexidade: Complexidade.optional(),
  }),
  z.object({
    tipo: z.literal('iniciar_tarefa'),
    projeto: z.uuid(),
    tarefa: CodigoTarefa,
    /** Id de uma equipe do projeto ou `agente-unico`; ausente = a da tarefa. */
    equipe: z.string().min(1).max(100).optional(),
    modo: z.enum(MODOS_PERMISSAO).optional(),
  }),
  z.object({ tipo: z.literal('continuar_equipe'), projeto: z.uuid(), tarefa: CodigoTarefa }),
  z.object({
    tipo: z.literal('responder_tarefa'),
    projeto: z.uuid(),
    tarefa: CodigoTarefa,
    texto: z.string().trim().min(1).max(4000),
  }),
  z.object({ tipo: z.literal('pausar'), projeto: z.uuid(), tarefa: CodigoTarefa }),
  z.object({ tipo: z.literal('interromper'), projeto: z.uuid(), tarefa: CodigoTarefa }),
  z.object({
    tipo: z.literal('propor_equipe'),
    projeto: z.uuid(),
    id: IdItem,
    conteudo: z.string().min(1).max(50_000),
  }),
  z.object({
    tipo: z.literal('propor_agente'),
    projeto: z.uuid(),
    id: IdItem,
    conteudo: z.string().min(1).max(50_000),
  }),
  /** O daemon monta a proposta (`conteudo`, o `processo.yaml`) ao validar; confirmar só grava. */
  z.object({
    tipo: z.literal('propor_processo'),
    projeto: z.uuid(),
    pedido: z.string().trim().min(1).max(2000).optional(),
    conteudo: z.string().min(1).max(50_000).optional(),
  }),
  /**
   * Envia a tarefa ao board (v0.14, §11). `envio` é a prévia que o cartão mostrou, preenchida ao validar;
   * confirmar envia exatamente ela (se a tarefa mudou, recusa e pede um cartão novo).
   */
  z.object({
    tipo: z.literal('enviar_tarefa_github'),
    projeto: z.uuid(),
    tarefa: CodigoTarefa,
    quadroId: z.uuid().optional(),
    colunaId: z.uuid().optional(),
    envio: EnviarAoGithub.optional(),
  }),
  z
    .object({
      tipo: z.literal('abrir'),
      destino: DestinoBay,
      projeto: z.uuid().optional(),
      tarefa: CodigoTarefa.optional(),
      aba: AbaTarefaBay.optional(),
    })
    .refine((d) => !d.aba || d.destino === 'tarefa', { message: 'A aba só vale no destino "tarefa".', path: ['aba'] }),
  /**
   * Responde a pergunta pendente do agente (a mais recente da tarefa), no formato de `RespostaPergunta`.
   * Por voz não vale "permitir sempre", e a entrega só pode ser devolvida com ajustes (aprovar é no app).
   */
  z.object({
    tipo: z.literal('responder_pergunta'),
    projeto: z.uuid(),
    tarefa: CodigoTarefa,
    resposta: RespostaPeloBay,
  }),
  /** `issues` é a lista da prévia, preenchida ao validar; confirmar importa exatamente ela. */
  z.object({
    tipo: z.literal('importar_issues'),
    projeto: z.uuid(),
    /** O link do Project colado vira `dono/número` (como na tela de importar). */
    filtro: FiltroIssues,
    issues: z.array(ItemIssue).max(200).optional(),
  }),
  z.object({ tipo: z.literal('ligar_board'), projeto: z.uuid(), link: z.string().trim().min(1).max(2000) }),
  z.object({
    tipo: z.literal('importar_issues_novas'),
    projeto: z.uuid(),
    quadroId: z.uuid().optional(),
    todas: z.literal(true).optional(),
    itens: z.array(ItemIssue).max(200).optional(),
  }),
  z.object({
    tipo: z.literal('dispensar_issues_novas'),
    projeto: z.uuid(),
    quadroId: z.uuid().optional(),
    itens: z.array(ItemIssue).min(1).max(200),
  }),
  z.object({
    tipo: z.literal('criar_workspace'),
    nome: z.string().trim().min(1).max(100),
    pasta: z.string().trim().min(1).max(2000),
    /** Links dos repositórios a clonar. */
    repositorios: z.array(z.string().trim().min(1).max(2000)).max(10),
  }),
  z
    .object({
      tipo: z.literal('adicionar_repositorio'),
      projeto: z.uuid(),
      link: z.string().trim().min(1).max(2000).optional(),
      caminho: z.string().trim().min(1).max(2000).optional(),
      papel: PapelRepositorio.optional(),
    })
    .refine((d) => (d.link === undefined) !== (d.caminho === undefined), {
      message: 'Informe o link ou o caminho, só um dos dois.',
      path: ['link'],
    }),
  z.object({
    tipo: z.literal('abrir_projeto'),
    caminho: z.string().trim().min(1).max(2000),
    criar: z.object({ nome: z.string().trim().min(1).max(100) }).optional(),
  }),
  z.object({ tipo: z.literal('importar_skills'), projeto: z.uuid(), pasta: z.string().trim().min(1).max(2000) }),
  z.object({ tipo: z.literal('gerar_instrucoes'), projeto: z.uuid() }),
  z.object({ tipo: z.literal('reindexar_grafo'), projeto: z.uuid(), completo: z.boolean().optional() }),
  /** `coluna` é o nome da coluna do board. */
  z.object({
    tipo: z.literal('mover_coluna'),
    projeto: z.uuid(),
    tarefa: CodigoTarefa,
    coluna: z.string().trim().min(1).max(100),
    quadroId: z.uuid().optional(),
  }),
]);
export type DadosAcaoBay = z.infer<typeof DadosAcaoBay>;

export const EstadoAcaoBay = z.enum(['pendente', 'rodando', 'feita', 'cancelada', 'falhou', 'desfeita']);
export type EstadoAcaoBay = z.infer<typeof EstadoAcaoBay>;

export const AcaoBay = z.object({
  /** Posição na conversa (para confirmar e cancelar). */
  n: z.number().int().nonnegative(),
  tipo: TipoAcaoBay,
  dados: z.record(z.string(), z.unknown()),
  /** Título do cartão ("Iniciar T-003 no PersonalOrganizer"). */
  titulo: z.string(),
  /** Linhas do cartão: equipe, modo, conta, estimativa, prévia. */
  detalhes: z.array(z.string()),
  /** Aviso antes de confirmar (limite da conta, trechos suspeitos). */
  aviso: z.string().nullable(),
  /** Erros de validação; com erro, o cartão não confirma. */
  erros: z.array(z.string()),
  estado: EstadoAcaoBay,
  /** O que aconteceu ao confirmar (ou o erro). */
  resultado: z.string().nullable(),
  /** Projeto e tarefa resolvidos, para o link do cartão. */
  projetoId: z.uuid().nullable(),
  tarefaId: z.uuid().nullable(),
  /** Equipe e agente: o arquivo de antes, para desfazer (`null` = não existia). */
  anterior: z.string().nullable().default(null),
  /** Como o usuário confirmou: no botão, ou dizendo sim (falado ou escrito) logo depois da pergunta. */
  confirmadaPor: z.enum(['clique', 'voz', 'texto']).nullable().default(null),
});
export type AcaoBay = z.infer<typeof AcaoBay>;

/** Campo que o chat mostra no lugar do texto livre (link, pasta ou arquivo): nunca senha nem token. */
export const CampoBay = z.object({
  tipo: z.enum(['link', 'pasta', 'arquivo']),
  /** Ação a que o valor se destina. */
  para: TipoAcaoBay,
  rotulo: z.string().max(80),
});
export type CampoBay = z.infer<typeof CampoBay>;

/** O que o usuário preencheu no campo; o texto da mensagem continua obrigatório ("(link colado)"). */
export const AnexoBay = z.object({
  tipo: CampoBay.shape.tipo,
  valor: z.string().trim().min(1).max(2000),
});
export type AnexoBay = z.infer<typeof AnexoBay>;

/** Como o Bay entende uma frase dita logo depois de uma pergunta com cartões pendentes. */
export const ClassificacaoFrase = z.enum(['confirma', 'pergunta', 'muda', 'nega', 'outro']);
export type ClassificacaoFrase = z.infer<typeof ClassificacaoFrase>;

export const MensagemBay = z.object({
  papel: z.enum(['usuario', 'bay', 'erro']),
  texto: z.string(),
  /** Ações que vieram nesta mensagem (posições em `acoes`). */
  acoes: z.array(z.number().int().nonnegative()).default([]),
  /** Cartões pendentes a que a pergunta desta mensagem se refere: só para eles um "sim" em seguida confirma. */
  pergunta: z.array(z.number().int().nonnegative()).default([]),
  /**
   * A pergunta desta mensagem volta a um cartão antigo (`<perguntar n>`): o daemon escreve a pergunta e
   * um "sim" digitado e exato não pula a classificação da IA (revisão de segurança da v0.15).
   */
  reperguntada: z.boolean().optional(),
  /** A mensagem do usuário veio por voz. */
  porVoz: z.boolean().default(false),
  /** Campo que o chat mostra para o usuário preencher (link, pasta ou arquivo). */
  campo: CampoBay.nullable().default(null),
  /** Mensagem do usuário: o que ele preencheu no campo, já conferido pelo daemon (v0.15). */
  anexo: AnexoBay.optional(),
  /** Aviso que o próprio Bay deu (agente terminou, esperando você, falha, PR), montado pelo daemon. */
  aviso: z
    .object({
      categoria: CategoriaAvisoBay,
      projetoId: z.uuid().nullable(),
      tarefaId: z.uuid().nullable(),
    })
    .nullable()
    .default(null),
  em: z.iso.datetime(),
});
export type MensagemBay = z.infer<typeof MensagemBay>;

export const ConversaBay = z.object({
  id: z.uuid(),
  mensagens: z.array(MensagemBay),
  acoes: z.array(AcaoBay),
  /** Tarefa sendo montada na conversa. */
  rascunho: RascunhoTarefaBay.nullable().default(null),
  custoUsd: z.number().nonnegative(),
  contaId: z.uuid().nullable(),
  criadaEm: z.iso.datetime(),
  atualizadaEm: z.iso.datetime(),
});
export type ConversaBay = z.infer<typeof ConversaBay>;

export const ResumoConversaBay = ConversaBay.pick({
  id: true,
  custoUsd: true,
  criadaEm: true,
  atualizadaEm: true,
}).extend({
  /** Primeira mensagem do usuário (título na lista). */
  titulo: z.string(),
});
export type ResumoConversaBay = z.infer<typeof ResumoConversaBay>;

export const NovaConversaBay = z.object({ contaId: z.uuid().optional() }).prefault({});
export type NovaConversaBay = z.infer<typeof NovaConversaBay>;

export const MensagemParaBay = z.object({
  texto: z.string().trim().min(1, 'Fale ou escreva o que você quer.').max(4000),
  porVoz: z.boolean().default(false),
  anexo: AnexoBay.optional(),
});
export type MensagemParaBay = z.infer<typeof MensagemParaBay>;

export const SUGESTOES_BAY = [
  'O que temos para hoje?',
  'O que as equipes fizeram desde ontem?',
  'O que está esperando por mim?',
  'Como estão os limites das contas?',
];

// ── Voz ───────────────────────────────────────────────────────────────────────

export const EstadoVoz = z.object({
  /** `ausente`: o modelo ainda não foi baixado; `baixando`: com `progresso`; `pronto`; `erro`: com `erro`. */
  modelo: z.enum(['ausente', 'baixando', 'pronto', 'erro']),
  /** 0 a 1, quando `baixando`. */
  progresso: z.number().min(0).max(1).nullable(),
  /** Tamanho aproximado do download, em MB. */
  tamanhoMb: z.number().nonnegative(),
  nome: z.string(),
  erro: z.string().nullable(),
});
export type EstadoVoz = z.infer<typeof EstadoVoz>;

export const Transcricao = z.object({
  texto: z.string(),
  duracaoMs: z.number().int().nonnegative(),
});
export type Transcricao = z.infer<typeof Transcricao>;

// ── Escuta (microfone por WebSocket, D-021) ──────────────────────────────────

/**
 * WebSocket `/bay/microfone`: a tela manda o microfone em PCM 16 bits, mono, 16 kHz (mensagens binárias) e
 * comandos (JSON). O daemon separa a voz com o Silero VAD, reconhece o nome no começo de cada trecho de fala
 * e transcreve o pedido com o Whisper. Uma tela por vez: a conexão nova derruba a anterior.
 */
export const ROTA_MICROFONE = '/bay/microfone';

/** Quem pediu a escuta: o nome dito ("Bay, ..."), o clique no Bay ou a resposta a uma pergunta do Bay. */
export const OrigemEscuta = z.enum(['chamado', 'clique', 'resposta']);
export type OrigemEscuta = z.infer<typeof OrigemEscuta>;

export const ComandoEscuta = z.discriminatedUnion('tipo', [
  /** Atender quando chamado pelo nome (o interruptor do painel). */
  z.object({ tipo: z.literal('atender'), ligado: z.boolean() }),
  /** Gravar um pedido agora. `perguntaId`: a mensagem do Bay que está sendo respondida. */
  z.object({
    tipo: z.literal('ouvir'),
    origem: z.enum(['clique', 'resposta']),
    perguntaId: z.string().max(80).nullable().default(null),
    esperaMs: z.number().int().min(1000).max(30_000).nullable().default(null),
  }),
  /** Para de gravar sem transcrever (o usuário começou a digitar). */
  z.object({ tipo: z.literal('cancelar') }),
  /** Para de gravar e transcreve o que já ouviu (o clique de novo). */
  z.object({ tipo: z.literal('encerrar') }),
  /** O Bay vai falar: nada do microfone conta até `retomar` (ele não ouve a própria voz). */
  z.object({ tipo: z.literal('pausar') }),
  z.object({ tipo: z.literal('retomar') }),
]);
export type ComandoEscuta = z.infer<typeof ComandoEscuta>;

export const EstadoEscuta = z.enum([
  'parado',
  'atento',
  'conferindo',
  'gravando',
  'transcrevendo',
  'pausado',
]);
export type EstadoEscuta = z.infer<typeof EstadoEscuta>;

export const MensagemEscuta = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('estado'), estado: EstadoEscuta, origem: OrigemEscuta.nullable() }),
  /** O que o Whisper entendeu de um trecho na escuta pelo nome (o painel mostra a linha "Ouvi:"). */
  z.object({ tipo: z.literal('ouvido'), texto: z.string(), chamou: z.boolean() }),
  /** O nome foi dito: o Bay já está gravando o pedido. */
  z.object({ tipo: z.literal('chamou') }),
  z.object({
    tipo: z.literal('transcrito'),
    texto: z.string(),
    origem: OrigemEscuta,
    perguntaId: z.string().nullable(),
  }),
  /** Ninguém falou (ou só ruído): nada foi transcrito. */
  z.object({ tipo: z.literal('nada'), origem: OrigemEscuta }),
  z.object({ tipo: z.literal('erro'), mensagem: z.string() }),
]);
export type MensagemEscuta = z.infer<typeof MensagemEscuta>;

// ── Fala (voz do Bay) ────────────────────────────────────────────────────────

/** Estado da voz "faber" (Piper, D-020): mesma forma do modelo de transcrição, com as licenças do download. */
export const EstadoFala = EstadoVoz.extend({
  /** O que o download traz e sob que licença (mostrado antes de baixar). */
  licencas: z.array(z.object({ nome: z.string(), licenca: z.string() })),
});
export type EstadoFala = z.infer<typeof EstadoFala>;

/** Texto que o Bay fala (`POST /bay/fala`, devolve audio/wav). */
export const MAX_TEXTO_FALA = 2000;
export const PedidoFala = z.object({
  texto: z.string().trim().min(1, 'Nada para falar.').max(MAX_TEXTO_FALA),
});
export type PedidoFala = z.infer<typeof PedidoFala>;

/** O texto como deve ser lido em voz alta: sem markdown, códigos de tarefa e valores por extenso. */
export function textoParaFalar(texto: string): string {
  return texto
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/[*_#>]/g, '')
    .replace(/\bT-0*(\d+)\b/g, 'T $1')
    .replace(/US\$ ?(\d+)[.,](\d+)/g, '$1 dólares e $2 centavos')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Áudio aceito por `POST /bay/voz/transcrever`: WAV PCM 16 bits, mono, 16 kHz, até 60 s. */
export const AUDIO_VOZ = {
  taxa: 16_000,
  maxSegundos: 120,
  maxBytes: 44 + 16_000 * 2 * 120,
} as const;
