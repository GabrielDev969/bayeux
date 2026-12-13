import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/**
 * Contas de IA (v0.5.1). A do login padrão do Claude Code é criada pela migração e não sai.
 * Nada de credencial aqui: o perfil guarda o login do Claude Code, e a chave de API fica no cofre do sistema.
 */
export const contas = sqliteTable('contas', {
  id: text('id').primaryKey(),
  nome: text('nome').notNull(),
  tipo: text('tipo').notNull(),
  /** Pasta do perfil (`claude-assinatura`), relativa a `~/.bayeux/contas`. */
  pasta: text('pasta'),
  estado: text('estado').notNull().default('nao-verificada'),
  email: text('email'),
  plano: text('plano'),
  organizacao: text('organizacao'),
  finalChave: text('final_chave'),
  verificadaEm: text('verificada_em'),
  criadaEm: text('criada_em').notNull(),
});

export const projetos = sqliteTable('projetos', {
  id: text('id').primaryKey(),
  caminho: text('caminho').notNull().unique(),
  nome: text('nome').notNull(),
  /** JSON com a stack detectada (`Record<string, string>`). */
  stack: text('stack').notNull().default('{}'),
  criadoEm: text('criado_em').notNull(),
  ultimaAbertura: text('ultima_abertura').notNull(),
  /** Conta do projeto; `null` usa a padrão geral. */
  contaId: text('conta_id').references(() => contas.id, { onDelete: 'set null' }),
  /** Resume com IA, sozinho, os nós que mudarem (liga depois do primeiro "Resumir com IA"). */
  resumosAutomaticos: integer('resumos_automaticos', { mode: 'boolean' }).notNull().default(false),
});

export const configuracoes = sqliteTable('configuracoes', {
  chave: text('chave').primaryKey(),
  /** Valor em JSON. */
  valor: text('valor').notNull(),
});

/** Nós do grafo de cada projeto. */
export const nos = sqliteTable(
  'nos',
  {
    projetoId: text('projeto_id')
      .notNull()
      .references(() => projetos.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    tipo: text('tipo').notNull(),
    nome: text('nome').notNull(),
    /** JSON: `ArquivoNo[]`. */
    arquivos: text('arquivos').notNull(),
    /** JSON: `Simbolo[]`. */
    simbolos: text('simbolos').notNull(),
    hash: text('hash').notNull(),
    desatualizado: integer('desatualizado', { mode: 'boolean' }).notNull().default(false),
    /** Data (AAAA-MM-DD) gravada no frontmatter da nota. */
    atualizado: text('atualizado').notNull(),
    /** Quando a linha mudou pela última vez (ISO). */
    atualizadoEm: text('atualizado_em').notNull(),
  },
  (t) => [primaryKey({ columns: [t.projetoId, t.id] })],
);

export const arestas = sqliteTable(
  'arestas',
  {
    projetoId: text('projeto_id')
      .notNull()
      .references(() => projetos.id, { onDelete: 'cascade' }),
    origem: text('origem').notNull(),
    destino: text('destino').notNull(),
    tipo: text('tipo').notNull(),
    evidenciaArquivo: text('evidencia_arquivo').notNull(),
    evidenciaLinha: integer('evidencia_linha').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projetoId, t.origem, t.destino, t.tipo] }),
    index('arestas_destino').on(t.projetoId, t.destino),
  ],
);

/** Cache da análise por arquivo: só arquivos com hash novo são reanalisados. */
export const arquivosIndexados = sqliteTable(
  'arquivos_indexados',
  {
    projetoId: text('projeto_id')
      .notNull()
      .references(() => projetos.id, { onDelete: 'cascade' }),
    caminho: text('caminho').notNull(),
    hash: text('hash').notNull(),
    tamanho: integer('tamanho').notNull(),
    mtimeMs: real('mtime_ms').notNull(),
    /** JSON com os fatos extraídos (`EntradaCache` sem hash, tamanho e mtime). */
    dados: text('dados').notNull(),
  },
  (t) => [primaryKey({ columns: [t.projetoId, t.caminho] })],
);

/** Estado da última indexação de cada projeto. */
export const estadoGrafo = sqliteTable('estado_grafo', {
  projetoId: text('projeto_id')
    .primaryKey()
    .references(() => projetos.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  iniciadoEm: text('iniciado_em'),
  concluidoEm: text('concluido_em'),
  duracaoMs: integer('duracao_ms'),
  totalArquivos: integer('total_arquivos').notNull().default(0),
  totalNos: integer('total_nos').notNull().default(0),
  totalArestas: integer('total_arestas').notNull().default(0),
  erro: text('erro'),
});

/** Tarefas de cada projeto. Os entregáveis ficam em `.bayeux/tarefas/<pasta>/`. */
export const tarefas = sqliteTable(
  'tarefas',
  {
    id: text('id').primaryKey(),
    projetoId: text('projeto_id')
      .notNull()
      .references(() => projetos.id, { onDelete: 'cascade' }),
    /** Sequencial por projeto: 1 → `T-001`. */
    numero: integer('numero').notNull(),
    titulo: text('titulo').notNull(),
    tipo: text('tipo').notNull(),
    status: text('status').notNull(),
    complexidade: text('complexidade').notNull(),
    complexidadeSugerida: text('complexidade_sugerida').notNull(),
    /** JSON: `LocalTarefa[]`. */
    locais: text('locais').notNull(),
    /** JSON: `DetalhesTarefa`. */
    detalhes: text('detalhes').notNull(),
    prompt: text('prompt').notNull(),
    /** Relativa à raiz do projeto. */
    pasta: text('pasta').notNull(),
    /** JSON: `MudancaStatus[]`. */
    historico: text('historico').notNull(),
    /** Conta da tarefa; `null` usa a do projeto. */
    contaId: text('conta_id').references(() => contas.id, { onDelete: 'set null' }),
    criadaEm: text('criada_em').notNull(),
    atualizadaEm: text('atualizada_em').notNull(),
  },
  (t) => [uniqueIndex('tarefas_numero').on(t.projetoId, t.numero)],
);

/** Etapas do fluxo de cada tarefa (estudo, execução, revisão, testes) e o entregável de cada uma. */
export const etapas = sqliteTable(
  'etapas',
  {
    tarefaId: text('tarefa_id')
      .notNull()
      .references(() => tarefas.id, { onDelete: 'cascade' }),
    etapa: text('etapa').notNull(),
    arquivo: text('arquivo').notNull(),
    status: text('status').notNull(),
    atualizadaEm: text('atualizada_em').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tarefaId, t.etapa] })],
);

/** Conversa do agente de cada tarefa (uma por tarefa). O histórico do Claude Code fica com ele; aqui fica o que o app mostra. */
export const sessoes = sqliteTable(
  'sessoes',
  {
    id: text('id').primaryKey(),
    tarefaId: text('tarefa_id')
      .notNull()
      .references(() => tarefas.id, { onDelete: 'cascade' }),
    projetoId: text('projeto_id')
      .notNull()
      .references(() => projetos.id, { onDelete: 'cascade' }),
    provedor: text('provedor').notNull(),
    /** ID da sessão no provedor (no Claude Code, o `session_id` usado no `resume`). */
    sessaoExterna: text('sessao_externa').notNull(),
    estado: text('estado').notNull(),
    /** JSON: `RegraPermissao[]` ("permitir sempre nesta tarefa"). */
    regrasPermissao: text('regras_permissao').notNull().default('[]'),
    /** `ModoPermissao` (como o Shift+Tab do Claude Code). */
    modo: text('modo').notNull().default('aceitar-edicoes'),
    /** Conta em que a conversa roda; as da v0.5 ficam com o login padrão. */
    contaId: text('conta_id').notNull().default('00000000-0000-4000-8000-00000000c1a0'),
    custoUsd: real('custo_usd').notNull().default(0),
    tokensEntrada: integer('tokens_entrada').notNull().default(0),
    tokensSaida: integer('tokens_saida').notNull().default(0),
    criadaEm: text('criada_em').notNull(),
    atualizadaEm: text('atualizada_em').notNull(),
  },
  (t) => [uniqueIndex('sessoes_tarefa').on(t.tarefaId), index('sessoes_estado').on(t.estado)],
);

/** Mensagens da conversa, na ordem em que aconteceram. */
export const mensagens = sqliteTable(
  'mensagens',
  {
    id: text('id').primaryKey(),
    sessaoId: text('sessao_id')
      .notNull()
      .references(() => sessoes.id, { onDelete: 'cascade' }),
    ordem: integer('ordem').notNull(),
    papel: text('papel').notNull(),
    /** JSON: `ConteudoMensagem`. */
    conteudo: text('conteudo').notNull(),
    em: text('em').notNull(),
  },
  (t) => [uniqueIndex('mensagens_ordem').on(t.sessaoId, t.ordem)],
);

/** Perguntas e pedidos de permissão do agente. */
export const perguntas = sqliteTable(
  'perguntas',
  {
    id: text('id').primaryKey(),
    sessaoId: text('sessao_id')
      .notNull()
      .references(() => sessoes.id, { onDelete: 'cascade' }),
    tarefaId: text('tarefa_id').notNull(),
    /** JSON: `ConteudoPergunta`. */
    conteudo: text('conteudo').notNull(),
    estado: text('estado').notNull(),
    /** JSON: `RespostaPergunta`. */
    resposta: text('resposta'),
    criadaEm: text('criada_em').notNull(),
    respondidaEm: text('respondida_em'),
  },
  (t) => [index('perguntas_sessao').on(t.sessaoId, t.estado)],
);

/**
 * Resumos do grafo escritos por IA. `noId` é o id do nó, ou `_visao-geral` para a visão geral do
 * projeto. `hash` é o do nó quando o resumo foi escrito: se o nó mudar, o resumo fica desatualizado.
 */
export const resumosNos = sqliteTable(
  'resumos_nos',
  {
    projetoId: text('projeto_id')
      .notNull()
      .references(() => projetos.id, { onDelete: 'cascade' }),
    noId: text('no_id').notNull(),
    hash: text('hash').notNull(),
    texto: text('texto').notNull(),
    modelo: text('modelo').notNull(),
    contaId: text('conta_id'),
    custoUsd: real('custo_usd').notNull().default(0),
    em: text('em').notNull(),
  },
  (t) => [primaryKey({ columns: [t.projetoId, t.noId] })],
);
