import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';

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

export const projetos = sqliteTable(
  'projetos',
  {
    id: text('id').primaryKey(),
    /** Pasta real. Única entre projetos e workspaces; um repositório de workspace pode repetir a de um projeto antigo. */
    caminho: text('caminho').notNull(),
    nome: text('nome').notNull(),
    /** JSON com a stack detectada (`Record<string, string>`). */
    stack: text('stack').notNull().default('{}'),
    criadoEm: text('criado_em').notNull(),
    ultimaAbertura: text('ultima_abertura').notNull(),
    /** Conta do projeto; `null` usa a padrão geral. */
    contaId: text('conta_id').references(() => contas.id, { onDelete: 'set null' }),
    /** Resume com IA, sozinho, os nós que mudarem (liga depois do primeiro "Resumir com IA"). */
    resumosAutomaticos: integer('resumos_automaticos', { mode: 'boolean' })
      .notNull()
      .default(false),
    /** JSON: servidores MCP ligados por padrão nas tarefas (`string[]`); `null` liga todos (v0.6). */
    mcpsPadrao: text('mcps_padrao'),
    /** JSON: servidores MCP vistos nas conversas do projeto (`string[]`), para os seletores (v0.6). */
    mcpsVistos: text('mcps_vistos').notNull().default('[]'),
    /** Branch e worktree por tarefa (v0.9); `null` = automático (ligado quando a pasta é um repositório git). */
    usarWorktree: integer('usar_worktree', { mode: 'boolean' }),
    /** Como o status aparece na issue de origem: `label`, `comentario` ou `nenhum` (v0.9). */
    statusNaIssue: text('status_na_issue').notNull().default('label'),
    /** Padrões de git do projeto (JSON de `PadroesGit`); `null` = os do Bayeux. */
    padroesGit: text('padroes_git'),
    /** Verificação determinística (JSON de `ConfigVerificacao`); `null` = nunca confirmada, não roda (v0.10). */
    verificacao: text('verificacao'),
    verificacaoConfirmadaEm: text('verificacao_confirmada_em'),
    /** `projeto` (um repositório só), `workspace` ou `repositorio` de um workspace (v0.12, D-022). */
    tipo: text('tipo', { enum: ['projeto', 'workspace', 'repositorio'] })
      .notNull()
      .default('projeto'),
    /** Só em `repositorio`: o workspace dono; sai junto com ele. */
    workspaceId: text('workspace_id').references((): AnySQLiteColumn => projetos.id, {
      onDelete: 'cascade',
    }),
    /** Só em `repositorio`: o `id` dele no `bayeux-workspace.json`. */
    repoId: text('repo_id'),
    /** Só em `repositorio`: `infra`, `backend`, `frontend` ou `outro`. */
    papel: text('papel'),
    /** Só em `repositorio`: desempate dentro do mesmo papel. */
    ordem: integer('ordem'),
    /** Projeto aberto sozinho que é repositório de um workspace: sessões veem os vizinhos só para leitura. */
    vizinhosLeitura: integer('vizinhos_leitura', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    uniqueIndex('projetos_caminho_unique')
      .on(t.caminho)
      .where(sql`${t.tipo} <> 'repositorio'`),
    uniqueIndex('projetos_repositorio_unico').on(t.workspaceId, t.repoId),
  ],
);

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
    /** Modelo escolhido pelo usuário; `null` segue a complexidade (v0.6). */
    modelo: text('modelo'),
    /** Esforço escolhido pelo usuário; `null` segue a complexidade (v0.6). */
    esforco: text('esforco'),
    /** JSON: servidores MCP ligados nesta tarefa (`string[]`); `null` usa o padrão do projeto (v0.6). */
    mcps: text('mcps'),
    /** JSON: `OrigemTarefa` (issue do GitHub, v0.9); `null` nas criadas no formulário. */
    origem: text('origem'),
    /** Equipe da tarefa (v0.10): id da equipe do projeto, `agente-unico` ou `null` (a do projeto, senão a padrão). */
    equipe: text('equipe'),
    /** Urgente não é pausada perto do limite (v0.10). */
    urgente: integer('urgente', { mode: 'boolean' }).notNull().default(false),
    /** JSON: ids dos repositórios do workspace, na ordem de execução (v0.12); `[]` num projeto de um repositório. */
    repositorios: text('repositorios').notNull().default('[]'),
    /** JSON: `CamposTarefa` (v0.13). */
    campos: text('campos').notNull().default('{}'),
    /** JSON: `CampoLidoDoBoard[]`, campos do board sem correspondência (v0.13). */
    camposDoBoard: text('campos_do_board').notNull().default('[]'),
    /** Aviso da última leitura do board (v0.13). */
    avisoBoard: text('aviso_board'),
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
    /** Quantas vezes o agente entrou na etapa: 1 = feita de primeira (v0.6). */
    tentativas: integer('tentativas').notNull().default(0),
    /** Último julgamento de revisão ou testes (`aprovado`, `reprovado`) e o motivo (v0.10). */
    resultado: text('resultado'),
    motivo: text('motivo'),
    /** Etapas próprias da equipe (ajuste da v0.10): nome, tipo e posição; `null` nas embutidas = os padrões. */
    nome: text('nome'),
    tipo: text('tipo'),
    ordem: integer('ordem'),
    atualizadaEm: text('atualizada_em').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tarefaId, t.etapa] })],
);

/**
 * Conversas dos agentes de cada tarefa: uma só no modo agente único; com equipe (v0.10), uma por etapa e rodada.
 * O histórico do Claude Code fica com ele; aqui fica o que o app mostra.
 */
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
    /** Modelo e esforço fixados no início da conversa (v0.6); `null` nas conversas anteriores (padrão do Claude Code). */
    modelo: text('modelo'),
    esforco: text('esforco'),
    /** JSON: último acumulado de uso do Claude Code (`UsoAcumulado`), para contar só a diferença ao retomar. */
    usoSdk: text('uso_sdk').notNull().default('{}'),
    /** Contexto ocupado na última resposta e o tamanho da janela de contexto (anel interno do chat). */
    contextoTokens: integer('contexto_tokens').notNull().default(0),
    contextoJanela: integer('contexto_janela').notNull().default(0),
    /** Etapa e agente da equipe (v0.10); `null` no modo agente único. */
    etapa: text('etapa'),
    agente: text('agente'),
    /** Passo `agente` do processo de entrega (v0.14) que esta conversa roda; `null` nas outras. */
    passo: text('passo'),
    rodada: integer('rodada').notNull().default(1),
    degrau: integer('degrau').notNull().default(0),
    /** Julgamento que o agente desta rodada deu em `concluir_etapa` (revisão, testes). */
    resultado: text('resultado'),
    motivo: text('motivo'),
    /** JSON: repositórios que o julgamento reprovou numa tarefa com vários (v0.12); `null` = todos. */
    repositorios: text('repositorios'),
    criadaEm: text('criada_em').notNull(),
    atualizadaEm: text('atualizada_em').notNull(),
  },
  (t) => [index('sessoes_tarefa').on(t.tarefaId, t.criadaEm), index('sessoes_estado').on(t.estado)],
);

/** Orquestração da equipe de cada tarefa (v0.10): etapa da vez, retornos, escalada, fila, bloqueio e pausa. */
export const orquestracoes = sqliteTable(
  'orquestracoes',
  {
    tarefaId: text('tarefa_id')
      .primaryKey()
      .references(() => tarefas.id, { onDelete: 'cascade' }),
    projetoId: text('projeto_id')
      .notNull()
      .references(() => projetos.id, { onDelete: 'cascade' }),
    /** JSON: `Equipe` resolvida no início (mudar o YAML vale para a próxima orquestração). */
    equipe: text('equipe').notNull(),
    estado: text('estado').notNull(),
    etapa: text('etapa'),
    agente: text('agente'),
    rodada: integer('rodada').notNull().default(0),
    retornos: integer('retornos').notNull().default(0),
    /** JSON: reprovações e falhas por etapa (`Record<etapa, number>`). */
    falhas: text('falhas').notNull().default('{}'),
    /** Motivo do último retorno, entregue ao próximo agente da etapa. */
    motivoRetorno: text('motivo_retorno'),
    /** JSON: repositórios do retorno em curso (v0.12); só as cópias da escrita deles rodam. `null` = todos. */
    repositoriosRetorno: text('repositorios_retorno'),
    /** JSON: `{ tarefaId, codigo, area }` de quem bloqueia. */
    bloqueadaPor: text('bloqueada_por'),
    /** Quando entrou na fila (ordem FIFO). */
    filaDesde: text('fila_desde'),
    retomarEm: text('retomar_em'),
    aviso: text('aviso'),
    /** Conversa do agente da vez (um retorno pode retomar uma conversa anterior da mesma etapa). */
    sessaoId: text('sessao_id'),
    /** Os testes passaram na verificação depois da última execução: pula o testador por IA. */
    testesVerificados: integer('testes_verificados', { mode: 'boolean' }).notNull().default(false),
    /** JSON: manifestos e lockfiles que o agente alterou; a verificação espera o usuário liberar (D-018). */
    verificacaoPendente: text('verificacao_pendente'),
    /** Modo de permissão escolhido ao iniciar, usado em todas as etapas. */
    modo: text('modo').notNull().default('aceitar-edicoes'),
    contaId: text('conta_id'),
    criadaEm: text('criada_em').notNull(),
    atualizadaEm: text('atualizada_em').notNull(),
  },
  (t) => [index('orquestracoes_estado').on(t.estado)],
);

/** Perguntas pontuais entre agentes (`enviar_mensagem`), registradas no quadro (v0.10). */
export const mensagensQuadro = sqliteTable(
  'mensagens_quadro',
  {
    id: text('id').primaryKey(),
    projetoId: text('projeto_id')
      .notNull()
      .references(() => projetos.id, { onDelete: 'cascade' }),
    tarefaId: text('tarefa_id')
      .notNull()
      .references(() => tarefas.id, { onDelete: 'cascade' }),
    de: text('de').notNull(),
    para: text('para').notNull(),
    texto: text('texto').notNull(),
    resposta: text('resposta'),
    custoUsd: real('custo_usd').notNull().default(0),
    em: text('em').notNull(),
  },
  (t) => [index('mensagens_quadro_projeto').on(t.projetoId, t.em)],
);

/**
 * Conversas com o assistente do Bayeux (ajuste da v0.10): montar equipes e agentes com IA. O Bay (v0.11)
 * reaproveita a tabela com o escopo `geral`. As mensagens e as propostas ficam num JSON só.
 */
export const conversasAssistente = sqliteTable(
  'conversas_assistente',
  {
    id: text('id').primaryKey(),
    /** `equipe` | `agente` (v0.10); `geral` (Bay, v0.11). */
    escopo: text('escopo').notNull(),
    projetoId: text('projeto_id').references(() => projetos.id, { onDelete: 'cascade' }),
    /** Id da equipe ou do agente em edição; `null` = criando um novo. */
    alvo: text('alvo'),
    /** Onde as propostas são aplicadas: `projeto` ou `biblioteca`. */
    destino: text('destino').notNull().default('projeto'),
    contaId: text('conta_id'),
    mensagens: text('mensagens').notNull().default('[]'),
    custoUsd: real('custo_usd').notNull().default(0),
    criadaEm: text('criada_em').notNull(),
    atualizadaEm: text('atualizada_em').notNull(),
  },
  (t) => [index('conversas_assistente_projeto').on(t.projetoId, t.atualizadaEm)],
);

/** Conversas do Bay, o assistente geral (v0.11): mensagens e ações (JSON), custo e conta. */
export const conversasBay = sqliteTable(
  'conversas_bay',
  {
    id: text('id').primaryKey(),
    contaId: text('conta_id'),
    /** JSON: `{ mensagens: MensagemBay[], acoes: AcaoBay[] }`. */
    corpo: text('corpo').notNull(),
    custoUsd: real('custo_usd').notNull().default(0),
    criadaEm: text('criada_em').notNull(),
    atualizadaEm: text('atualizada_em').notNull(),
  },
  (t) => [index('conversas_bay_atualizada').on(t.atualizadaEm)],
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

/**
 * Registro local de uso (v0.6): tokens, modelo, esforço e custo de cada vez do agente, por etapa e modelo.
 * Sem chave estrangeira em conta e projeto: o histórico fica mesmo depois de removê-los.
 */
export const registrosUso = sqliteTable(
  'registros_uso',
  {
    id: text('id').primaryKey(),
    contaId: text('conta_id').notNull(),
    projetoId: text('projeto_id'),
    tarefaId: text('tarefa_id'),
    sessaoId: text('sessao_id'),
    /** `estudo`, `execucao`, `revisao`, `testes`, `conversa`, `resumo-grafo` ou `verificacao-limites`. */
    etapa: text('etapa').notNull(),
    /** Tipo e complexidade da tarefa no momento (para agrupar mesmo se a tarefa mudar ou sair). */
    tipoTarefa: text('tipo_tarefa'),
    complexidade: text('complexidade'),
    modelo: text('modelo').notNull(),
    esforco: text('esforco'),
    /** Agente da equipe que gastou (v0.10); `null` no agente único e fora de tarefas. */
    agente: text('agente'),
    tokensEntrada: integer('tokens_entrada').notNull().default(0),
    tokensSaida: integer('tokens_saida').notNull().default(0),
    tokensCacheLido: integer('tokens_cache_lido').notNull().default(0),
    tokensCacheCriado: integer('tokens_cache_criado').notNull().default(0),
    custoUsd: real('custo_usd').notNull().default(0),
    /** O provedor não informou o preço ou o uso: valor estimado. */
    estimado: integer('estimado', { mode: 'boolean' }).notNull().default(false),
    /** Como a vez terminou: `sucesso`, `erro` ou `interrompida`. */
    resultado: text('resultado'),
    criadoEm: text('criado_em').notNull(),
  },
  (t) => [
    index('registros_uso_conta').on(t.contaId, t.criadoEm),
    index('registros_uso_projeto').on(t.projetoId, t.criadoEm),
  ],
);

/** Amostras dos limites de cada conta (5 horas, semanal, por modelo, gasto extra), só acrescentadas (v0.6). */
export const amostrasLimites = sqliteTable(
  'amostras_limites',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    contaId: text('conta_id').notNull(),
    /** `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`, `overage`... como o provedor informa. */
    janela: text('janela').notNull(),
    /** Fração usada, de 0 a 1. */
    utilizacao: real('utilizacao').notNull(),
    renovaEm: text('renova_em'),
    status: text('status').notNull(),
    /** `sessao` (evento de uma conversa) ou `verificacao` ("Atualizar agora"). */
    origem: text('origem').notNull(),
    vistoEm: text('visto_em').notNull(),
  },
  (t) => [index('amostras_limites_conta').on(t.contaId, t.janela, t.vistoEm)],
);

/** Avisos de 80% e 95% já dados, para não repetir no mesmo ciclo da janela (v0.6). */
export const alertasLimites = sqliteTable(
  'alertas_limites',
  {
    contaId: text('conta_id').notNull(),
    janela: text('janela').notNull(),
    /** Renovação do ciclo em que o aviso saiu (`''` quando o provedor não informou). */
    renovaEm: text('renova_em').notNull(),
    limiar: integer('limiar').notNull(),
    criadoEm: text('criado_em').notNull(),
  },
  (t) => [primaryKey({ columns: [t.contaId, t.janela, t.renovaEm, t.limiar] })],
);

/**
 * Índice dos itens da biblioteca global (v0.7). A fonte da verdade é a pasta da biblioteca
 * (`bayeux.item.json` + conteúdo); a tabela é refeita a cada leitura da pasta, para listar e filtrar rápido.
 */
export const itensBiblioteca = sqliteTable(
  'itens_biblioteca',
  {
    /** Pasta da biblioteca (`<base>/biblioteca` ou `<base>/contas/<pasta>/biblioteca`). */
    raiz: text('raiz').notNull(),
    tipo: text('tipo').notNull(),
    itemId: text('item_id').notNull(),
    /** Perfil de stack; `''` é o nível global. */
    perfil: text('perfil').notNull().default(''),
    versao: text('versao').notNull(),
    papel: text('papel'),
    descricao: text('descricao').notNull().default(''),
    /** JSON (`string[]`). */
    linguagens: text('linguagens').notNull().default('[]'),
    frameworks: text('frameworks').notNull().default('[]'),
    tags: text('tags').notNull().default('[]'),
    autor: text('autor'),
    noPerfil: integer('no_perfil', { mode: 'boolean' }).notNull().default(false),
    hash: text('hash').notNull(),
    atualizadoEm: text('atualizado_em').notNull(),
  },
  (t) => [primaryKey({ columns: [t.raiz, t.perfil, t.tipo, t.itemId] })],
);

/**
 * Índice dos pacotes de documentação (v0.8). A fonte da verdade é a pasta `<base>/biblioteca/docs/`
 * (`bayeux.doc.json` + conteúdo); a tabela e a busca `docs_trechos` (FTS5, criada na migração) são
 * refeitas a partir dela.
 */
export const pacotesDocs = sqliteTable('pacotes_docs', {
  /** `id@versao`, o nome da pasta. */
  ref: text('ref').primaryKey(),
  pacoteId: text('pacote_id').notNull(),
  versao: text('versao').notNull(),
  faixa: text('faixa').notNull(),
  /** JSON (`string[]`): nomes nas dependências do projeto. */
  dependencias: text('dependencias').notNull().default('[]'),
  verificado: integer('verificado', { mode: 'boolean' }).notNull().default(false),
  autor: text('autor'),
  /** JSON (`string[]`). */
  fontes: text('fontes').notNull().default('[]'),
  sha256: text('sha256'),
  checksumOk: integer('checksum_ok', { mode: 'boolean' }).notNull().default(false),
  achados: integer('achados').notNull().default(0),
  atualizadoEm: text('atualizado_em').notNull(),
});

/** Buscas de agentes que não acharam pacote: viram a sugestão "Criar pacote" no projeto (v0.8). */
export const pedidosDocs = sqliteTable(
  'pedidos_docs',
  {
    projetoId: text('projeto_id')
      .notNull()
      .references(() => projetos.id, { onDelete: 'cascade' }),
    lib: text('lib').notNull(),
    versao: text('versao'),
    link: text('link'),
    pedidoEm: text('pedido_em').notNull(),
  },
  (t) => [primaryKey({ columns: [t.projetoId, t.lib] })],
);

/**
 * Branch, worktree, PR e CI de cada tarefa (v0.9), uma linha por repositório na tarefa de workspace (v0.12). Criada quando a primeira sessão do agente abre o
 * worktree; a branch e o PR ficam depois que o worktree é removido.
 */
export const tarefasGit = sqliteTable(
  'tarefas_git',
  {
    tarefaId: text('tarefa_id')
      .notNull()
      .references(() => tarefas.id, { onDelete: 'cascade' }),
    /** Repositório do workspace (v0.12): uma linha por repositório da tarefa; `''` num projeto de um repositório. */
    repoId: text('repo_id').notNull().default(''),
    projetoId: text('projeto_id')
      .notNull()
      .references(() => projetos.id, { onDelete: 'cascade' }),
    branch: text('branch').notNull(),
    base: text('base').notNull(),
    /** Caminho absoluto; `null` depois de removido. */
    worktree: text('worktree'),
    /** `owner/nome` no GitHub. */
    repo: text('repo'),
    prNumero: integer('pr_numero'),
    prUrl: text('pr_url'),
    prEstado: text('pr_estado'),
    sha: text('sha'),
    ciEstado: text('ci_estado'),
    /** JSON: `CheckCi[]`. */
    ciChecks: text('ci_checks').notNull().default('[]'),
    ciVerificadoEm: text('ci_verificado_em'),
    /** Voltas do polling sem nenhum check (depois de algumas, `sem-ci`). */
    ciVoltasSemCheck: integer('ci_voltas_sem_check').notNull().default(0),
    ciResumo: text('ci_resumo'),
    erroPublicacao: text('erro_publicacao'),
    /** Decisão das revisões do PR no último polling (`aprovado`, `mudancas`, `pendente`). */
    prDecisao: text('pr_decisao'),
    /** JSON: chaves das revisões e comentários já vistos (`revisao:1`, `linha:2`, `conversa:3`). */
    prVistos: text('pr_vistos').notNull().default('[]'),
    /** JSON: comentários a responder "Corrigido em <sha>" no próximo envio ao PR. */
    prAResponder: text('pr_a_responder').notNull().default('[]'),
    criadoEm: text('criado_em').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tarefaId, t.repoId] }),
    index('tarefas_git_projeto').on(t.projetoId),
    index('tarefas_git_ci').on(t.ciEstado),
  ],
);

// ── Quadros, colunas e issues (v0.13) ─────────────────────────────────────────

/** Quadro do projeto: o local ("Só no Bayeux") ou um Project do GitHub. */
export const quadros = sqliteTable('quadros', {
  id: text('id').primaryKey(),
  projetoId: text('projeto_id')
    .notNull()
    .references(() => projetos.id, { onDelete: 'cascade' }),
  tipo: text('tipo', { enum: ['local', 'github'] }).notNull(),
  nome: text('nome').notNull(),
  ordem: integer('ordem').notNull().default(0),
  project: text('project'),
  url: text('url'),
  projectNodeId: text('project_node_id'),
  campoStatusId: text('campo_status_id'),
  configurado: integer('configurado', { mode: 'boolean' }).notNull().default(false),
  /** JSON: `DestinosQuadro`. */
  destinos: text('destinos').notNull().default('{}'),
  reserva: text('reserva'),
  /** JSON: `CorrespondenciaCampos`. */
  correspondencia: text('correspondencia').notNull().default('{}'),
  /** JSON: `CampoBoard[]`. */
  campos: text('campos').notNull().default('[]'),
  /** JSON: `VisaoBoard[]`. */
  visoes: text('visoes').notNull().default('[]'),
  /** JSON: `PadraoBoard`; `null` até a primeira leitura. */
  padrao: text('padrao'),
  /** JSON: `PermissoesBoard`; `null` no quadro local. */
  permissoes: text('permissoes'),
  lidoEm: text('lido_em'),
  /** Importa sozinho as issues novas do usuário no board (v0.14); nunca inicia agente. */
  importarNovasSozinho: integer('importar_novas_sozinho', { mode: 'boolean' }).notNull().default(false),
});

export const colunas = sqliteTable('colunas', {
  id: text('id').primaryKey(),
  quadroId: text('quadro_id')
    .notNull()
    .references(() => quadros.id, { onDelete: 'cascade' }),
  nome: text('nome').notNull(),
  cor: text('cor').notNull(),
  ordem: integer('ordem').notNull(),
  papel: text('papel').notNull(),
  /** Opção do campo Status no Project; `null` no quadro local. */
  opcaoId: text('opcao_id'),
});

/** Coluna de cada tarefa em cada quadro. */
export const tarefasColunas = sqliteTable(
  'tarefas_colunas',
  {
    tarefaId: text('tarefa_id')
      .notNull()
      .references(() => tarefas.id, { onDelete: 'cascade' }),
    quadroId: text('quadro_id')
      .notNull()
      .references(() => quadros.id, { onDelete: 'cascade' }),
    colunaId: text('coluna_id').notNull(),
    mudadaEm: text('mudada_em').notNull(),
    origem: text('origem').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tarefaId, t.quadroId] })],
);

/** Issues do GitHub ligadas à tarefa (filha por repositório ou raiz). */
export const tarefasIssues = sqliteTable(
  'tarefas_issues',
  {
    tarefaId: text('tarefa_id')
      .notNull()
      .references(() => tarefas.id, { onDelete: 'cascade' }),
    projetoId: text('projeto_id').notNull(),
    repo: text('repo').notNull(),
    numero: integer('numero').notNull(),
    repoId: text('repo_id').notNull(),
    url: text('url').notNull(),
    issueId: text('issue_id').notNull(),
    itemId: text('item_id'),
    quadroId: text('quadro_id').references(() => quadros.id, { onDelete: 'set null' }),
    pontos: real('pontos'),
    papel: text('papel', { enum: ['filha', 'raiz'] }).notNull(),
    colunaId: text('coluna_id'),
    /** JSON: último valor lido de cada campo, `{ [campoId]: { valor, atualizadoEm } }`. */
    valores: text('valores').notNull().default('{}'),
    sincronizadaEm: text('sincronizada_em'),
    /** Issue pai (sub-issues), `dono/repo#numero`; `null` sem pai ou nas ligadas antes de guardar o pai. */
    pai: text('pai'),
  },
  (t) => [
    primaryKey({ columns: [t.tarefaId, t.repo, t.numero] }),
    uniqueIndex('tarefas_issues_unica').on(t.projetoId, t.repo, t.numero),
  ],
);

// ── Processo de entrega (v0.14) ───────────────────────────────────────────────

/** Cópia congelada do processo e andamento de cada tarefa. */
export const tarefasProcesso = sqliteTable('tarefas_processo', {
  tarefaId: text('tarefa_id')
    .primaryKey()
    .references(() => tarefas.id, { onDelete: 'cascade' }),
  projetoId: text('projeto_id').notNull(),
  /** JSON: `Processo` congelado quando a tarefa começou. */
  processo: text('processo').notNull(),
  padrao: integer('padrao', { mode: 'boolean' }).notNull(),
  passoAtual: text('passo_atual'),
  /** JSON: `AndamentoProcesso['passos']`. */
  passos: text('passos').notNull(),
  /** JSON: `{ em, assinatura }` da aprovação do usuário; `null` sem aprovação. */
  aprovacao: text('aprovacao'),
  /** JSON: `EntradaEntrega` da última entrega (gravada pela ferramenta; nunca lida da pasta da tarefa). */
  entrega: text('entrega'),
  /** A equipe entregou sem pergunta e a vez ainda não fechou o passo `equipe` (sobrevive a reiniciar). */
  entregaGravadaEm: text('entrega_gravada_em'),
  /** JSON: como o usuário iniciou a tarefa (`equipe`, `modo`, `contaId`), para o passo `equipe` que vem depois de outro. */
  inicio: text('inicio'),
  criadoEm: text('criado_em').notNull(),
  atualizadoEm: text('atualizado_em').notNull(),
});

/** Issues que o Bayeux já avisou (ou o usuário dispensou) por quadro. */
export const issuesVistas = sqliteTable(
  'issues_vistas',
  {
    quadroId: text('quadro_id')
      .notNull()
      .references(() => quadros.id, { onDelete: 'cascade' }),
    repo: text('repo').notNull(),
    numero: integer('numero').notNull(),
    estado: text('estado', { enum: ['avisada', 'dispensada'] }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.quadroId, t.repo, t.numero] })],
);
