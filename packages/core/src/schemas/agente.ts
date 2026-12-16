import { z } from 'zod';
import { ID_CONTA_PADRAO } from './contas.js';
import { NomeEtapa, StatusTarefa } from './tarefas.js';

// ── Sessão ────────────────────────────────────────────────────────────────────

/** Provedores de IA. Na v0.5 só o Claude Code; `fake` simula o agente nos testes sem gastar tokens. */
export const PROVEDORES = ['claude-code', 'fake'] as const;
export const ProvedorId = z.enum(PROVEDORES);
export type ProvedorId = z.infer<typeof ProvedorId>;

/**
 * - `rodando`: o agente está trabalhando.
 * - `aguardando`: há pergunta ou permissão esperando o usuário.
 * - `ociosa`: o agente terminou a vez e espera uma mensagem nova.
 * - `interrompida`: parada pelo usuário ou pelo fechamento do app; uma mensagem nova retoma.
 * - `erro`: o provedor falhou; uma mensagem nova tenta retomar.
 */
export const ESTADOS_SESSAO = ['rodando', 'aguardando', 'ociosa', 'interrompida', 'erro'] as const;
export const EstadoSessao = z.enum(ESTADOS_SESSAO);
export type EstadoSessao = z.infer<typeof EstadoSessao>;

/** Estados em que o agente está vivo (há uma consulta aberta no provedor). */
export const ESTADOS_VIVOS: readonly EstadoSessao[] = ['rodando', 'aguardando'];

/**
 * Modo de permissão do agente, como no Claude Code (Shift+Tab):
 * - `perguntar`: edições e comandos pedem permissão;
 * - `aceitar-edicoes`: edita arquivos do projeto sem perguntar; terminal, web e fora do projeto perguntam (padrão);
 * - `plano`: só lê e propõe um plano; nada muda até o usuário aprovar;
 * - `auto`: um classificador do Claude Code aprova ou nega; pergunta quando não tem certeza.
 * "Pular todas as permissões" fica de fora: o agente lê conteúdo externo.
 */
export const MODOS_PERMISSAO = ['perguntar', 'aceitar-edicoes', 'plano', 'auto'] as const;
export const ModoPermissao = z.enum(MODOS_PERMISSAO);
export type ModoPermissao = z.infer<typeof ModoPermissao>;
export const MODO_PADRAO: ModoPermissao = 'aceitar-edicoes';

export const ROTULO_MODO: Record<ModoPermissao, string> = {
  perguntar: 'Perguntar tudo',
  'aceitar-edicoes': 'Aceitar edições',
  plano: 'Plano',
  auto: 'Auto',
};

export const DESCRICAO_MODO: Record<ModoPermissao, string> = {
  perguntar: 'Edições e comandos pedem permissão.',
  'aceitar-edicoes': 'Edita o projeto sem perguntar; terminal e web perguntam.',
  plano: 'Só lê e propõe um plano; nada muda até você aprovar.',
  auto: 'O Claude Code decide cada ação e pergunta quando tem dúvida.',
};

export const MudarModo = z.object({ modo: ModoPermissao });
/** Corpo opcional ao iniciar o agente. */
export const IniciarSessao = z
  .object({
    modo: ModoPermissao.default(MODO_PADRAO),
    /** Conta escolhida no painel antes de iniciar; sem ela, a da tarefa, do projeto ou a padrão. */
    contaId: z.uuid().optional(),
  })
  .prefault({});
export type IniciarSessao = z.infer<typeof IniciarSessao>;
export type MudarModo = z.infer<typeof MudarModo>;

export const Sessao = z.object({
  id: z.uuid(),
  tarefaId: z.uuid(),
  projetoId: z.uuid(),
  provedor: ProvedorId,
  /** ID da sessão no provedor (no Claude Code, o `session_id`), usado para retomar. */
  sessaoExterna: z.string(),
  estado: EstadoSessao,
  /** Com padrão: um daemon de antes do modo (ainda rodando em dev) não quebra a tela. */
  modo: ModoPermissao.default(MODO_PADRAO),
  /** Conta em que a conversa roda (fixa: o histórico do Claude Code fica no perfil dela). */
  contaId: z.uuid().default(ID_CONTA_PADRAO),
  custoUsd: z.number().nonnegative(),
  tokensEntrada: z.number().int().nonnegative(),
  tokensSaida: z.number().int().nonnegative(),
  /** Modelo e esforço fixados no início (v0.6); `null` = padrão do Claude Code (conversas anteriores). */
  modelo: z.string().nullable().default(null),
  esforco: z.string().nullable().default(null),
  /** Contexto ocupado na última resposta e o tamanho da janela (anel interno do chat); 0 = sem dado. */
  contextoTokens: z.number().int().nonnegative().default(0),
  contextoJanela: z.number().int().nonnegative().default(0),
  /** Etapa e agente da equipe (v0.10); `null` = conversa de agente único, que passa por todas as etapas. */
  etapa: NomeEtapa.nullable().default(null),
  agente: z.string().nullable().default(null),
  /** Vez desta etapa na tarefa (1 = primeira; sobe a cada retorno). */
  rodada: z.number().int().positive().default(1),
  /** Degraus subidos pela escalada automática. */
  degrau: z.number().int().nonnegative().default(0),
  criadaEm: z.iso.datetime(),
  atualizadaEm: z.iso.datetime(),
});
export type Sessao = z.infer<typeof Sessao>;

// ── Perguntas e permissões ────────────────────────────────────────────────────

/**
 * "Permitir sempre nesta tarefa": a ferramenta e, opcionalmente, o conteúdo coberto
 * (`pnpm test:*` = prefixo do comando; `domain:exemplo.com` = domínio do WebFetch; sem conteúdo = a ferramenta toda).
 */
export const RegraPermissao = z.object({ ferramenta: z.string(), conteudo: z.string().optional() });
export type RegraPermissao = z.infer<typeof RegraPermissao>;

/** Como a regra aparece no botão "Permitir sempre nesta tarefa". */
export function descreverRegra(regra: RegraPermissao): string {
  if (!regra.conteudo) return regra.ferramenta;
  if (regra.conteudo.startsWith('domain:')) return `${regra.ferramenta} em ${regra.conteudo.slice('domain:'.length)}`;
  return regra.conteudo.endsWith(':*') ? `${regra.conteudo.slice(0, -2)} …` : regra.conteudo;
}

// ── Entrega para revisão ──────────────────────────────────────────────────────

/** Extensões aceitas como print na entrega. */
export const EXTENSOES_PROVA = ['png', 'jpg', 'jpeg', 'webp', 'gif'] as const;
/** Extensões aceitas como vídeo (v0.14); o `.gif` também vale como imagem. */
export const EXTENSOES_VIDEO_PROVA = ['mp4', 'webm', 'gif'] as const;
/** Saída de testes guardada como texto (v0.14). */
export const EXTENSOES_TEXTO_PROVA = ['txt'] as const;
export const PASTA_PROVAS = 'provas';

/** O que o agente manda ao terminar (ferramenta `entregar_para_revisao`). */
export const EntradaEntrega = z.object({
  resumo: z.string().trim().min(1).max(4000),
  criterios: z
    .array(z.object({ criterio: z.string().trim().min(1).max(500), atendido: z.boolean(), como: z.string().trim().max(1000).default('') }))
    .max(30)
    .default([]),
  comandos: z
    .array(z.object({ comando: z.string().trim().min(1).max(500), ok: z.boolean(), resultado: z.string().max(4000).default('') }))
    .max(20)
    .default([]),
  /** Prints em `<pasta da tarefa>/provas/`, pelo nome do arquivo. */
  provas: z
    .array(
      z.object({
        arquivo: z.string().trim().min(1).max(200),
        legenda: z.string().max(300).default(''),
        /** `texto`: saída de testes guardada como `.txt` (v0.14). */
        tipo: z.enum(['imagem', 'video', 'texto']).default('imagem'),
      }),
    )
    .max(10)
    .default([]),
  /** Textos de git no padrão do projeto (ajuste da v0.9): usados no commit e no PR ao aprovar. */
  git: z
    .object({
      /** Escopo do commit (`{escopo}`), ex.: o módulo. */
      escopo: z
        .string()
        .trim()
        .max(40)
        .regex(/^[a-z0-9][a-z0-9._-]*$/i, 'Escopo só com letras, números, ponto, hífen e sublinhado.')
        .optional(),
      /** Resumo curto do commit (`{resumo}`), uma linha. */
      resumo: z.string().trim().min(1).max(100).regex(/^[^\n]*$/, 'O resumo é uma linha só.').optional(),
      tituloPr: z.string().trim().min(1).max(120).regex(/^[^\n]*$/, 'O título é uma linha só.').optional(),
      /** Descrição do PR em markdown, quando a skill de padrões define o formato. */
      descricaoPr: z.string().trim().min(1).max(20_000).optional(),
    })
    .optional(),
});
export type EntradaEntrega = z.infer<typeof EntradaEntrega>;

export const SituacaoArquivo = z.enum(['modificado', 'novo', 'removido', 'renomeado']);
export type SituacaoArquivo = z.infer<typeof SituacaoArquivo>;
export const ArquivoAlterado = z.object({ caminho: z.string(), situacao: SituacaoArquivo });
export type ArquivoAlterado = z.infer<typeof ArquivoAlterado>;

/** Diff de um arquivo da entrega (texto do `git diff`, cortado se for grande demais). */
export const DiffArquivo = z.object({ caminho: z.string(), diff: z.string(), cortado: z.boolean() });
export type DiffArquivo = z.infer<typeof DiffArquivo>;

/** Print da entrega, em base64 (a tela só carrega imagens `data:`). */
export const ImagemProva = z.object({ arquivo: z.string(), tipo: z.string(), base64: z.string() });
export type ImagemProva = z.infer<typeof ImagemProva>;

export const OpcaoEscolha = z.object({ rotulo: z.string(), descricao: z.string().default('') });
export type OpcaoEscolha = z.infer<typeof OpcaoEscolha>;

export const ItemEscolha = z.object({
  pergunta: z.string(),
  titulo: z.string().default(''),
  opcoes: z.array(OpcaoEscolha),
  multipla: z.boolean().default(false),
});
export type ItemEscolha = z.infer<typeof ItemEscolha>;

/**
 * - `permissao`: o agente quer usar uma ferramenta que pede autorização (terminal, web, arquivo fora do projeto).
 * - `escolha`: perguntas com opções (o `AskUserQuestion` do Claude Code).
 * - `ajuda`: pergunta livre feita pela ferramenta MCP `pedir_ajuda`.
 */
export const ConteudoPergunta = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('permissao'),
    ferramenta: z.string(),
    /** Uma linha: o comando, o arquivo ou a URL. */
    resumo: z.string(),
    /** Por que o provedor pediu (ex.: caminho fora do projeto). */
    motivo: z.string().default(''),
    /** "Permitir sempre nesta tarefa" disponível (há `regra`). */
    podeLembrar: z.boolean(),
    /** O que "permitir sempre" guardaria, calculado da entrada original (nunca do resumo). */
    regra: RegraPermissao.nullable().default(null),
  }),
  z.object({ tipo: z.literal('escolha'), itens: z.array(ItemEscolha).min(1) }),
  /** `pedir_ajuda`: pergunta aberta ou, com `opcoes`, de escolha (com resposta própria). Responde-se com texto. */
  z.object({
    tipo: z.literal('ajuda'),
    texto: z.string(),
    opcoes: z.array(OpcaoEscolha).default([]),
    multipla: z.boolean().default(false),
    /** Passo `usuario: confirmar` do processo de entrega (v0.14) que fez a pergunta: a resposta vai ao processo, não ao agente. */
    passo: z.string().optional(),
  }),
  /**
   * Entrega para revisão: a tarefa fica em "Para revisar". Responde-se como `permissao`: permitir aprova
   * (Pronto, pelo usuário); negar com `motivo` devolve ao agente com os ajustes.
   */
  EntradaEntrega.extend({
    tipo: z.literal('entrega'),
    /** Arquivos alterados no projeto (git), fora de `.bayeux/`. */
    arquivos: z.array(ArquivoAlterado),
    /** Provas que o passo pediu e a entrega não trouxe (v0.14): `prints`, `video` ou `saida-testes`. */
    faltando: z.array(z.enum(['prints', 'video', 'saida-testes'])).default([]),
    /** O projeto não é um repositório git: sem lista de arquivos nem diff. */
    semGit: z.boolean(),
  }),
  /** Pergunta da porta única (v0.14): o Bayeux só escreve no GitHub depois do sim. `previa` diz o que vai acontecer. */
  z.object({
    tipo: z.literal('github'),
    acao: z.enum(['comentario', 'campos', 'publicar', 'tirar-rascunho']),
    alvo: z.string(),
    previa: z.string(),
  }),
  /** Fim do modo plano: aprovar (resposta `permissao` com `permitir`) passa para "aceitar edições"; negar continua planejando. */
  z.object({ tipo: z.literal('plano'), plano: z.string() }),
]);
export type ConteudoPergunta = z.infer<typeof ConteudoPergunta>;

export const DecisaoPermissao = z.enum(['permitir', 'permitir-sempre', 'negar']);
export type DecisaoPermissao = z.infer<typeof DecisaoPermissao>;

const TextoResposta = z.string().trim().max(20_000);

export const RespostaPergunta = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('permissao'), decisao: DecisaoPermissao, motivo: TextoResposta.default('') }),
  /** Pergunta → resposta (várias opções separadas por vírgula, como o Claude Code espera). */
  z.object({ tipo: z.literal('escolha'), respostas: z.record(z.string(), TextoResposta) }),
  z.object({ tipo: z.literal('ajuda'), texto: TextoResposta.min(1, 'Escreva a resposta.') }),
]);
export type RespostaPergunta = z.infer<typeof RespostaPergunta>;

/** `expirada`: o app fechou com a pergunta aberta; responder retoma a conversa levando a resposta como mensagem. */
export const EstadoPergunta = z.enum(['pendente', 'respondida', 'expirada']);
export type EstadoPergunta = z.infer<typeof EstadoPergunta>;

export const Pergunta = z.object({
  id: z.uuid(),
  sessaoId: z.uuid(),
  tarefaId: z.uuid(),
  conteudo: ConteudoPergunta,
  estado: EstadoPergunta,
  resposta: RespostaPergunta.nullable(),
  criadaEm: z.iso.datetime(),
  respondidaEm: z.iso.datetime().nullable(),
});
export type Pergunta = z.infer<typeof Pergunta>;

// ── Mensagens ─────────────────────────────────────────────────────────────────

export const ConteudoMensagem = z.discriminatedUnion('papel', [
  z.object({ papel: z.literal('usuario'), texto: z.string() }),
  z.object({ papel: z.literal('agente'), texto: z.string() }),
  /**
   * Uso de ferramenta, recolhido em uma linha no chat. Desde o ajuste da v0.9, a mesma mensagem é
   * regravada quando a ferramenta termina: `fim`, `erro` e o fim da `saida` (texto puro, nunca HTML).
   */
  z.object({
    papel: z.literal('ferramenta'),
    nome: z.string(),
    resumo: z.string(),
    ferramentaId: z.string().optional(),
    fim: z.iso.datetime().optional(),
    erro: z.boolean().optional(),
    saida: z.string().optional(),
  }),
  /** Cartão de pergunta ou permissão; o conteúdo está na pergunta. */
  z.object({ papel: z.literal('pergunta'), perguntaId: z.uuid() }),
  z.object({ papel: z.literal('sistema'), texto: z.string(), nivel: z.enum(['info', 'erro']) }),
]);
export type ConteudoMensagem = z.infer<typeof ConteudoMensagem>;

export const Mensagem = z.object({
  id: z.uuid(),
  sessaoId: z.uuid(),
  /** Ordem dentro da sessão, a partir de 1. */
  ordem: z.number().int().positive(),
  em: z.iso.datetime(),
  conteudo: ConteudoMensagem,
});
export type Mensagem = z.infer<typeof Mensagem>;

// ── Atividade ao vivo ─────────────────────────────────────────────────────────

/** Comando ou subagente que o agente deixou rodando em segundo plano (Agent SDK, `background_tasks_changed`). */
export const TarefaDeFundo = z.object({
  id: z.string(),
  /** `local_bash`, `local_agent`, `monitor`... como o provedor informa. */
  tipo: z.string(),
  descricao: z.string(),
  desde: z.iso.datetime(),
});
export type TarefaDeFundo = z.infer<typeof TarefaDeFundo>;

/** O que o agente está fazendo agora; só na memória do daemon (some quando a vez termina). */
export const AtividadeSessao = z.object({
  sessaoId: z.uuid(),
  /** Começo da vez atual do agente; `null` com o agente parado. */
  vezDesde: z.iso.datetime().nullable(),
  /** Ferramenta rodando agora (a mais recente sem resultado). */
  ferramenta: z.object({ id: z.string(), nome: z.string(), resumo: z.string(), desde: z.iso.datetime() }).nullable(),
  fundo: z.array(TarefaDeFundo),
});
export type AtividadeSessao = z.infer<typeof AtividadeSessao>;

export const atividadeParada = (sessaoId: string): AtividadeSessao => ({ sessaoId, vezDesde: null, ferramenta: null, fundo: [] });

// ── API ───────────────────────────────────────────────────────────────────────

/** `GET /projetos/:id/tarefas/:tarefaId/sessao`. */
export const SessaoDetalhe = z.object({
  sessao: Sessao,
  mensagens: z.array(Mensagem),
  /** Todas as perguntas da sessão (os cartões do chat mostram as respondidas também). */
  perguntas: z.array(Pergunta),
  atividade: AtividadeSessao.optional(),
});
export type SessaoDetalhe = z.infer<typeof SessaoDetalhe>;

/** Item de `GET /sessoes`: o que as abas e a barra de status precisam. */
export const SessaoResumo = z.object({
  sessao: Sessao,
  codigo: z.string(),
  titulo: z.string(),
  status: StatusTarefa,
  perguntasPendentes: z.number().int().nonnegative(),
});
export type SessaoResumo = z.infer<typeof SessaoResumo>;

export const ListaSessoes = z.array(SessaoResumo);

export const FiltroSessoes = z.object({
  /** Vários estados separados por vírgula (`rodando,aguardando`). */
  estado: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').filter(Boolean) : undefined))
    .pipe(z.array(EstadoSessao).optional()),
  projetoId: z.uuid().optional(),
  contaId: z.uuid().optional(),
});
export type FiltroSessoes = z.infer<typeof FiltroSessoes>;

export const EnviarMensagem = z.object({ texto: z.string().trim().min(1, 'Escreva a mensagem.').max(20_000) });
export type EnviarMensagem = z.infer<typeof EnviarMensagem>;

// ── gh só de leitura do agente (v0.15) ───────────────────────────────────────

/** O que o `gh` do Bayeux, no PATH da sessão do agente, manda ao daemon (`POST /agente/gh`). */
export const PedidoGhAgente = z.object({
  argv: z.array(z.string().max(10_000)).max(200),
  cwd: z.string().min(1).max(4_096),
});
export type PedidoGhAgente = z.infer<typeof PedidoGhAgente>;

/** Saída, erro e código do `gh` (ou a recusa do daemon, com código 1). */
export const RespostaGhAgente = z.object({
  saida: z.string(),
  erro: z.string(),
  codigo: z.number().int(),
});
export type RespostaGhAgente = z.infer<typeof RespostaGhAgente>;
