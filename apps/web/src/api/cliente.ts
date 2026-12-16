import {
  ConversaBay,
  type AnexoBay,
  EstadoFala,
  EstadoVoz,
  ResumoConversaBay,
  Transcricao,
  Comparacao,
  PreviaAssumir,
  ConteudoArquivo,
  DadosProjetoMd,
  ListaInstrucoes,
  RelatorioGeracao,
  ResultadoSalvar,
  Configuracoes,
  ErroApi,
  EstadoIndexacao,
  Grafo,
  ListaProjetos,
  RepositorioDoWorkspace,
  RepositorioGithub,
  type AdicionarRepositorio,
  type MudarRepositorio,
  NoDetalhe,
  ProjetoDetalhe,
  ResultadoBusca,
  Saude,
  ArvoreLocal,
  ArvoreLocalWorkspace,
  NoResumoWorkspace,
  AnaliseImportacao,
  OrigensImportacao,
  ResultadoImportacao,
  ResultadoTirarGlobais,
  type AnalisarImportacao,
  type AplicarImportacao,
  type MudarProjeto,
  ListaTarefas,
  ConversaPedido,
  DiffPedido,
  VersaoPedido,
  PromptGerado,
  TarefaDetalhe,
  ListaSessoes,
  SessaoDetalhe,
  DiffArquivo,
  ImagemProva,
  type EstadoSessao,
  type ModoPermissao,
  type RespostaPergunta,
  type SessaoResumo,
  type ConfiguracoesPatch,
  type CriarTarefa,
  type FormularioTarefa,
  type StatusTarefa,
  type Tarefa,
  type FormularioProjeto,
  type NoResumo,
  type Projeto,
  type TipoNo,
  Conta,
  ListaContas,
  Projeto as EsquemaProjeto,
  IniciarResposta,
  Orquestracao,
  ResumoOrquestracao,
  Quadro,
  Sessao,
  AgentesDoProjeto,
  ConversaAssistente,
  EquipeDoProjeto,
  ResultadoValidacaoEquipe,
  type Equipe,
  type ModeloEquipe,
  type NovaConversaAssistente,
  VerificacaoDoProjeto,
  type ConfigVerificacao,
  type MudarEquipeTarefa,
  TerminalAberto,
  PreviaSemArquivos,
  EstadoResumos,
  type AtualizarConta,
  type CriarConta,
  RespostaLimites,
  LimitesConta,
  RespostaUso,
  EstimativaTarefa,
  ConjuntosMcp,
  type GerarItemBiblioteca,
  ItemGerado,
  McpsProjeto,
  type AgrupamentoUso,
  type MudarEconomiaTarefa,
  ListaBiblioteca,
  ItemBibliotecaDetalhe,
  VersoesItem,
  PerfilStack,
  BibliotecaDoProjeto,
  DiffBiblioteca,
  ListaDocs,
  PacoteDocs,
  PacoteDocsDetalhe,
  CriacaoDocs,
  PreviaImportacao,
  DocsDoProjeto,
  ComandoMcpDocs,
  type ArquivoItem,
  type CriarPacoteDocs,
  type CriarItem,
  type CriarPerfil,
  type NovaVersaoItem,
  type TipoItem,
  ConexaoGithub,
  ConfigNotificacoes,
  GitDaTarefa,
  PreviaDaTarefa,
  ListaQuadros,
  QuadroBoard,
  Coluna,
  PropostaBoard,
  ResultadoLeituraBoard,
  type ConfigurarBoard,
  type CriarColuna,
  type EditarColuna,
  type TirarColuna,
  type EditarCamposTarefa,
  type EnviarAoGithub,
  PreviaEnvio,
  ResultadoEnvio,
  ResultadoSincronizacaoBoard,
  IssueNova,
  type PreviaPublicacao,
  PrDetalhe,
  type ResponderComentarioPr,
  type CorrigirPeloPr,
  GitDoProjeto,
  GitTarefa,
  ListaPreviaIssues,
  ResultadoTesteNotificacao,
  type CanalNotificacao,
  type ConfigGitProjetoPatch,
  type FiltroIssues,
  FiltrosDoBoard,
  type ImportarIssues,
  type SalvarNotificacoes,
  AndamentoProcesso,
  ProcessoDoProjeto,
  PropostaProcesso,
  type Processo,
} from '@bayeux/core';
import { z } from 'zod';

const rotaPacote = (id: string, versao: string) =>
  `/biblioteca/docs/${encodeURIComponent(id)}/${encodeURIComponent(versao)}`;
const rotaCriacao = (id: string) => `/biblioteca/docs/criacoes/${encodeURIComponent(id)}`;
const rotaDocsProjeto = (projetoId: string) => `/projetos/${encodeURIComponent(projetoId)}/docs`;

const rotaProjeto = (projetoId: string) => `/projetos/${encodeURIComponent(projetoId)}`;

const rotaItem = (tipo: TipoItem, id: string) =>
  `/biblioteca/itens/${tipo}/${encodeURIComponent(id)}`;

/** `?a=1&b=2` só com os valores definidos. */
function consulta(params: Record<string, string | undefined>): string {
  const busca = new URLSearchParams();
  for (const [chave, valor] of Object.entries(params))
    if (valor !== undefined) busca.set(chave, valor);
  const texto = busca.toString();
  return texto === '' ? '' : `?${texto}`;
}

export class ErroDaemon extends Error {
  constructor(
    mensagem: string,
    readonly statusCode: number,
  ) {
    super(mensagem);
  }
}

/** Cliente tipado da API REST do daemon. Valida cada resposta com os schemas de `@bayeux/core`. */
export class ClienteDaemon {
  constructor(
    readonly url: string,
    readonly token: string,
  ) {}

  saude(): Promise<Saude> {
    return this.req('GET', '/saude', Saude);
  }

  listarProjetos(): Promise<Projeto[]> {
    return this.req('GET', '/projetos', ListaProjetos);
  }

  obterProjeto(id: string): Promise<ProjetoDetalhe> {
    return this.req('GET', `/projetos/${encodeURIComponent(id)}`, ProjetoDetalhe);
  }

  /** Repositório de workspace aberto sozinho: vizinhos só para leitura nas sessões (v0.12). */
  mudarProjeto(id: string, mudanca: MudarProjeto): Promise<ProjetoDetalhe> {
    return this.req('PATCH', `/projetos/${encodeURIComponent(id)}`, ProjetoDetalhe, mudanca);
  }

  /** `~/.claude/skills` e `~/.claude/agents` em caminho absoluto (a sugestão da tela de importação). */
  origensImportacao(): Promise<OrigensImportacao> {
    return this.req('GET', '/importacao/origens', OrigensImportacao);
  }

  analisarImportacao(pedido: AnalisarImportacao): Promise<AnaliseImportacao> {
    return this.req('POST', '/importacao/analisar', AnaliseImportacao, pedido);
  }

  aplicarImportacao(pedido: AplicarImportacao): Promise<ResultadoImportacao> {
    return this.req('POST', '/importacao/aplicar', ResultadoImportacao, pedido);
  }

  /** Move as cópias globais (`~/.claude`) para a lixeira do Bayeux. */
  tirarGlobais(caminhos: string[]): Promise<ResultadoTirarGlobais> {
    return this.req('POST', '/importacao/tirar-globais', ResultadoTirarGlobais, { caminhos });
  }

  abrirProjeto(caminho: string): Promise<ProjetoDetalhe> {
    return this.req('POST', '/projetos/abrir', ProjetoDetalhe, { caminho });
  }

  criarProjeto(caminho: string, nome: string): Promise<ProjetoDetalhe> {
    return this.req('POST', '/projetos/criar', ProjetoDetalhe, { caminho, nome });
  }

  criarWorkspace(pasta: string, nome: string): Promise<ProjetoDetalhe> {
    return this.req('POST', '/workspaces', ProjetoDetalhe, { pasta, nome });
  }

  /** Pasta local: devolve o repositório (201). Link: o clone segue em segundo plano (evento `workspace.clone`). */
  async adicionarRepositorio(
    workspaceId: string,
    corpo: AdicionarRepositorio,
  ): Promise<RepositorioDoWorkspace | { repoId: string }> {
    const rota = `/workspaces/${encodeURIComponent(workspaceId)}/repositorios`;
    if ('caminho' in corpo) return this.req('POST', rota, RepositorioDoWorkspace, corpo);
    return this.req('POST', rota, z.object({ repoId: z.string() }), corpo);
  }

  mudarRepositorio(
    workspaceId: string,
    repoId: string,
    mudanca: MudarRepositorio,
  ): Promise<RepositorioDoWorkspace> {
    return this.req(
      'PATCH',
      `/workspaces/${encodeURIComponent(workspaceId)}/repositorios/${encodeURIComponent(repoId)}`,
      RepositorioDoWorkspace,
      mudanca,
    );
  }

  async removerRepositorio(workspaceId: string, repoId: string): Promise<void> {
    await this.req(
      'DELETE',
      `/workspaces/${encodeURIComponent(workspaceId)}/repositorios/${encodeURIComponent(repoId)}`,
      null,
    );
  }

  listarReposGithub(): Promise<RepositorioGithub[]> {
    return this.req('GET', '/github/repositorios', z.array(RepositorioGithub));
  }

  async removerProjeto(id: string): Promise<void> {
    await this.req('DELETE', `/projetos/${encodeURIComponent(id)}`, null);
  }

  estadoResumos(projetoId: string): Promise<EstadoResumos> {
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/grafo/resumos`,
      EstadoResumos,
    );
  }

  resumirGrafo(projetoId: string): Promise<EstadoResumos> {
    return this.req(
      'POST',
      `/projetos/${encodeURIComponent(projetoId)}/grafo/resumos`,
      EstadoResumos,
    );
  }

  cancelarResumos(projetoId: string): Promise<EstadoResumos> {
    return this.req(
      'POST',
      `/projetos/${encodeURIComponent(projetoId)}/grafo/resumos/cancelar`,
      EstadoResumos,
    );
  }

  mudarResumosAutomaticos(projetoId: string, ligado: boolean): Promise<EstadoResumos> {
    return this.req(
      'PUT',
      `/projetos/${encodeURIComponent(projetoId)}/grafo/resumos/automaticos`,
      EstadoResumos,
      { ligado },
    );
  }

  indexarGrafo(projetoId: string, completo = false): Promise<EstadoIndexacao> {
    return this.req(
      'POST',
      `/projetos/${encodeURIComponent(projetoId)}/grafo/indexar`,
      EstadoIndexacao,
      { completo },
    );
  }

  obterGrafo(projetoId: string, tipos?: TipoNo[]): Promise<Grafo> {
    const filtro = tipos && tipos.length > 0 ? `?tipos=${tipos.join(',')}` : '';
    return this.req('GET', `/projetos/${encodeURIComponent(projetoId)}/grafo${filtro}`, Grafo);
  }

  obterNo(projetoId: string, noId: string): Promise<NoDetalhe> {
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/grafo/nos/${encodeURIComponent(noId)}`,
      NoDetalhe,
    );
  }

  /** No workspace, cada nó vem com o repositório dele (`projetoId`, `repoId`). */
  buscarNos(
    projetoId: string,
    termo: string,
  ): Promise<(NoResumo & Partial<Pick<NoResumoWorkspace, 'projetoId' | 'repoId'>>)[]> {
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/grafo/busca?q=${encodeURIComponent(termo)}`,
      z.union([z.array(NoResumoWorkspace), ResultadoBusca]),
    );
  }

  /** Árvore do "Onde": a do projeto, ou a de cada repositório num workspace (v0.12). */
  arvoreLocal(projetoId: string): Promise<ArvoreLocal | ArvoreLocalWorkspace> {
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/grafo/arvore-local`,
      z.union([ArvoreLocal, ArvoreLocalWorkspace]),
    );
  }

  private rotaTarefas(projetoId: string, resto = ''): string {
    return `/projetos/${encodeURIComponent(projetoId)}/tarefas${resto}`;
  }

  gerarPrompt(projetoId: string, form: FormularioTarefa): Promise<PromptGerado> {
    return this.req('POST', this.rotaTarefas(projetoId, '/prompt'), PromptGerado, form);
  }

  criarTarefa(projetoId: string, corpo: CriarTarefa): Promise<TarefaDetalhe> {
    return this.req('POST', this.rotaTarefas(projetoId), TarefaDetalhe, corpo);
  }

  listarTarefas(projetoId: string): Promise<Tarefa[]> {
    return this.req('GET', this.rotaTarefas(projetoId), ListaTarefas);
  }

  obterTarefa(projetoId: string, tarefaId: string): Promise<TarefaDetalhe> {
    return this.req(
      'GET',
      this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}`),
      TarefaDetalhe,
    );
  }

  mudarStatusTarefa(
    projetoId: string,
    tarefaId: string,
    status: StatusTarefa,
  ): Promise<TarefaDetalhe> {
    return this.req(
      'PATCH',
      this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/status`),
      TarefaDetalhe,
      { status },
    );
  }

  editarPromptTarefa(projetoId: string, tarefaId: string, prompt: string): Promise<TarefaDetalhe> {
    return this.req(
      'PUT',
      this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/prompt`),
      TarefaDetalhe,
      { prompt },
    );
  }

  private rotaPedido(projetoId: string, tarefaId: string, resto = ''): string {
    return this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/pedido${resto}`);
  }

  conversaDoPedido(projetoId: string, tarefaId: string): Promise<ConversaPedido> {
    return this.req('GET', this.rotaPedido(projetoId, tarefaId, '/conversa'), ConversaPedido);
  }

  conversarSobreOPedido(
    projetoId: string,
    tarefaId: string,
    texto: string,
  ): Promise<ConversaPedido> {
    return this.req('POST', this.rotaPedido(projetoId, tarefaId, '/conversa'), ConversaPedido, {
      texto,
    });
  }

  aceitarPropostaDoPedido(projetoId: string, tarefaId: string): Promise<ConversaPedido> {
    return this.req(
      'POST',
      this.rotaPedido(projetoId, tarefaId, '/conversa/aceitar'),
      ConversaPedido,
    );
  }

  pedidoEstaBom(projetoId: string, tarefaId: string): Promise<ConversaPedido> {
    return this.req('POST', this.rotaPedido(projetoId, tarefaId, '/conversa/bom'), ConversaPedido);
  }

  desfazerPedido(projetoId: string, tarefaId: string): Promise<TarefaDetalhe> {
    return this.req('POST', this.rotaPedido(projetoId, tarefaId, '/desfazer'), TarefaDetalhe);
  }

  versoesDoPedido(projetoId: string, tarefaId: string): Promise<VersaoPedido[]> {
    return this.req('GET', this.rotaPedido(projetoId, tarefaId, '/versoes'), z.array(VersaoPedido));
  }

  diffDoPedido(projetoId: string, tarefaId: string, de: string, para: string): Promise<DiffPedido> {
    return this.req(
      'GET',
      this.rotaPedido(
        projetoId,
        tarefaId,
        `/versoes/diff?de=${encodeURIComponent(de)}&para=${encodeURIComponent(para)}`,
      ),
      DiffPedido,
    );
  }

  private rotaSessao(projetoId: string, tarefaId: string, resto = ''): string {
    return this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/sessao${resto}`);
  }

  iniciarSessao(
    projetoId: string,
    tarefaId: string,
    modo?: ModoPermissao,
    contaId?: string,
  ): Promise<SessaoDetalhe> {
    return this.req('POST', this.rotaSessao(projetoId, tarefaId), SessaoDetalhe, {
      ...(modo ? { modo } : {}),
      ...(contaId ? { contaId } : {}),
    });
  }

  /** Inicia a tarefa (v0.10): com equipe, entra na fila do orquestrador; com agente único, conversa na hora. */
  iniciarTarefa(
    projetoId: string,
    tarefaId: string,
    opcoes: { modo?: ModoPermissao; contaId?: string; equipe?: string } = {},
  ): Promise<IniciarResposta> {
    return this.req(
      'POST',
      this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/iniciar`),
      IniciarResposta,
      {
        ...(opcoes.modo ? { modo: opcoes.modo } : {}),
        ...(opcoes.contaId ? { contaId: opcoes.contaId } : {}),
        ...(opcoes.equipe ? { equipe: opcoes.equipe } : {}),
      },
    );
  }

  /** `null` quando a tarefa não está com uma equipe. */
  async obterOrquestracao(projetoId: string, tarefaId: string): Promise<Orquestracao | null> {
    try {
      return await this.req(
        'GET',
        this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/orquestracao`),
        Orquestracao,
      );
    } catch (erro) {
      if (erro instanceof ErroDaemon && erro.statusCode === 404) return null;
      throw erro;
    }
  }

  listarOrquestracoes(projetoId: string): Promise<ResumoOrquestracao[]> {
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/orquestracoes`,
      z.array(ResumoOrquestracao),
    );
  }

  continuarEquipe(projetoId: string, tarefaId: string): Promise<Orquestracao> {
    return this.req(
      'POST',
      this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/orquestracao/continuar`),
      Orquestracao,
    );
  }

  liberarVerificacao(projetoId: string, tarefaId: string): Promise<Orquestracao> {
    return this.req(
      'POST',
      this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/orquestracao/verificar`),
      Orquestracao,
    );
  }

  assumirTarefa(projetoId: string, tarefaId: string): Promise<Orquestracao> {
    return this.req(
      'POST',
      this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/orquestracao/assumir`),
      Orquestracao,
    );
  }

  /** Todas as conversas da tarefa (uma por etapa e rodada, com equipe). */
  sessoesDaTarefa(projetoId: string, tarefaId: string): Promise<Sessao[]> {
    return this.req(
      'GET',
      this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/sessoes`),
      z.array(Sessao),
    );
  }

  sessaoPorId(projetoId: string, tarefaId: string, sessaoId: string): Promise<SessaoDetalhe> {
    return this.req(
      'GET',
      this.rotaTarefas(
        projetoId,
        `/${encodeURIComponent(tarefaId)}/sessoes/${encodeURIComponent(sessaoId)}`,
      ),
      SessaoDetalhe,
    );
  }

  mudarEquipeTarefa(
    projetoId: string,
    tarefaId: string,
    mudanca: MudarEquipeTarefa,
  ): Promise<TarefaDetalhe> {
    return this.req(
      'PATCH',
      this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/equipe`),
      TarefaDetalhe,
      mudanca,
    );
  }

  quadro(projetoId: string): Promise<Quadro> {
    return this.req('GET', `/projetos/${encodeURIComponent(projetoId)}/quadro`, Quadro);
  }

  equipeDoProjeto(projetoId: string): Promise<EquipeDoProjeto> {
    return this.req('GET', `/projetos/${encodeURIComponent(projetoId)}/equipe`, EquipeDoProjeto);
  }

  mudarEquipePadrao(projetoId: string, padrao: string | null): Promise<EquipeDoProjeto> {
    return this.req('PUT', `/projetos/${encodeURIComponent(projetoId)}/equipe`, EquipeDoProjeto, {
      padrao,
    });
  }

  processoDoProjeto(projetoId: string): Promise<ProcessoDoProjeto> {
    return this.req('GET', `${rotaProjeto(projetoId)}/processo`, ProcessoDoProjeto);
  }

  gravarProcesso(projetoId: string, processo: Processo): Promise<ProcessoDoProjeto> {
    return this.req('PUT', `${rotaProjeto(projetoId)}/processo`, ProcessoDoProjeto, processo);
  }

  desfazerProcesso(projetoId: string): Promise<ProcessoDoProjeto> {
    return this.req('POST', `${rotaProjeto(projetoId)}/processo/desfazer`, ProcessoDoProjeto);
  }

  /** O Bay propõe um processo (não grava: aplicar é `gravarProcesso`). */
  proporProcesso(projetoId: string, pedido?: string): Promise<PropostaProcesso> {
    return this.req(
      'POST',
      `${rotaProjeto(projetoId)}/processo/proposta`,
      PropostaProcesso,
      pedido ? { pedido } : {},
    );
  }

  /** `null` se a tarefa ainda não começou. */
  andamentoDaTarefa(projetoId: string, tarefaId: string): Promise<AndamentoProcesso | null> {
    return this.req(
      'GET',
      `${rotaProjeto(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/processo`,
      AndamentoProcesso.nullable(),
    );
  }

  /** `forcar` ("Começar assim mesmo"), `feito`, `pular` ou `continuar`. */
  acaoDoPasso(
    projetoId: string,
    tarefaId: string,
    passo: string,
    acao: 'forcar' | 'feito' | 'pular' | 'continuar',
  ): Promise<void> {
    return this.req(
      'POST',
      `${rotaProjeto(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/processo/passos/${encodeURIComponent(passo)}/${acao}`,
      null,
    );
  }

  validarEquipe(projetoId: string, yaml: string): Promise<ResultadoValidacaoEquipe> {
    return this.req(
      'POST',
      `/projetos/${encodeURIComponent(projetoId)}/equipes/validar`,
      ResultadoValidacaoEquipe,
      { yaml },
    );
  }

  criarEquipe(
    projetoId: string,
    corpo: { id: string; modelo?: ModeloEquipe; copiarDe?: string },
  ): Promise<EquipeDoProjeto> {
    return this.req(
      'POST',
      `/projetos/${encodeURIComponent(projetoId)}/equipes`,
      EquipeDoProjeto,
      corpo,
    );
  }

  salvarEquipe(
    projetoId: string,
    id: string,
    corpo: { equipe: Equipe } | { yaml: string },
  ): Promise<EquipeDoProjeto> {
    return this.req(
      'PUT',
      `/projetos/${encodeURIComponent(projetoId)}/equipes/${encodeURIComponent(id)}`,
      EquipeDoProjeto,
      corpo,
    );
  }

  apagarEquipe(projetoId: string, id: string): Promise<EquipeDoProjeto> {
    return this.req(
      'DELETE',
      `/projetos/${encodeURIComponent(projetoId)}/equipes/${encodeURIComponent(id)}`,
      EquipeDoProjeto,
    );
  }

  agentesDaEquipe(projetoId: string): Promise<AgentesDoProjeto> {
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/agentes-equipe`,
      AgentesDoProjeto,
    );
  }

  salvarAgenteEquipe(projetoId: string, id: string, texto: string): Promise<AgentesDoProjeto> {
    return this.req(
      'PUT',
      `/projetos/${encodeURIComponent(projetoId)}/agentes-equipe/${encodeURIComponent(id)}`,
      AgentesDoProjeto,
      { texto },
    );
  }

  personalizarAgente(projetoId: string, id: string): Promise<AgentesDoProjeto> {
    return this.req(
      'POST',
      `/projetos/${encodeURIComponent(projetoId)}/agentes-equipe/${encodeURIComponent(id)}/personalizar`,
      AgentesDoProjeto,
    );
  }

  /** Apaga o agente do projeto; num embutido personalizado, volta ao padrão. */
  apagarAgenteEquipe(projetoId: string, id: string): Promise<AgentesDoProjeto> {
    return this.req(
      'DELETE',
      `/projetos/${encodeURIComponent(projetoId)}/agentes-equipe/${encodeURIComponent(id)}`,
      AgentesDoProjeto,
    );
  }

  // ── Montar com IA (assistente) ────────────────────────────────────────────

  // ── Bay (v0.11) ─────────────────────────────────────────────────────────────

  novaConversaBay(): Promise<ConversaBay> {
    return this.req('POST', '/bay/conversas', ConversaBay, {});
  }

  conversasBay(): Promise<ResumoConversaBay[]> {
    return this.req('GET', '/bay/conversas', z.array(ResumoConversaBay));
  }

  conversaBay(id: string): Promise<ConversaBay> {
    return this.req('GET', `/bay/conversas/${encodeURIComponent(id)}`, ConversaBay);
  }

  falarComBay(id: string, texto: string, porVoz = false, anexo?: AnexoBay): Promise<ConversaBay> {
    return this.req('POST', `/bay/conversas/${encodeURIComponent(id)}/mensagens`, ConversaBay, {
      texto,
      porVoz,
      ...(anexo ? { anexo } : {}),
    });
  }

  decidirAcaoBay(
    id: string,
    n: number,
    decisao: 'confirmar' | 'cancelar' | 'desfazer',
  ): Promise<ConversaBay> {
    return this.req(
      'POST',
      `/bay/conversas/${encodeURIComponent(id)}/acoes/${n}/${decisao}`,
      ConversaBay,
    );
  }

  estadoVoz(): Promise<EstadoVoz> {
    return this.req('GET', '/bay/voz', EstadoVoz);
  }

  baixarModeloVoz(): Promise<EstadoVoz> {
    return this.req('POST', '/bay/voz/baixar', EstadoVoz);
  }

  estadoFala(): Promise<EstadoFala> {
    return this.req('GET', '/bay/fala', EstadoFala);
  }

  baixarFala(): Promise<EstadoFala> {
    return this.req('POST', '/bay/fala/baixar', EstadoFala);
  }

  /** O texto falado com a voz do Bay (faber, D-020): o daemon devolve um WAV. */
  async falarComVozDoBay(texto: string, sinal?: AbortSignal): Promise<Blob> {
    let resposta: Response;
    try {
      resposta = await fetch(`${this.url}/bay/fala`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ texto }),
        ...(sinal ? { signal: sinal } : {}),
      });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new ErroDaemon('Não foi possível falar com o daemon.', 0);
    }
    if (!resposta.ok) {
      const erro = ErroApi.safeParse(await resposta.json().catch(() => null));
      throw new ErroDaemon(
        erro.success ? erro.data.mensagem : `Erro ${resposta.status}`,
        resposta.status,
      );
    }
    return resposta.blob();
  }

  /** Manda o WAV 16 kHz mono gravado na tela; o daemon transcreve na máquina. */
  transcrever(wav: Blob): Promise<Transcricao> {
    return this.enviarAudio('/bay/voz/transcrever', wav, Transcricao);
  }

  descartarRascunhoBay(id: string): Promise<ConversaBay> {
    return this.req(
      'POST',
      `/bay/conversas/${encodeURIComponent(id)}/rascunho/descartar`,
      ConversaBay,
    );
  }

  private async enviarAudio<T>(
    rota: string,
    wav: Blob,
    schema: { parse: (v: unknown) => T },
  ): Promise<T> {
    let resposta: Response;
    try {
      resposta = await fetch(`${this.url}${rota}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'audio/wav' },
        body: wav,
      });
    } catch {
      throw new ErroDaemon('Não foi possível falar com o daemon.', 0);
    }
    if (!resposta.ok) {
      const erro = ErroApi.safeParse(await resposta.json().catch(() => null));
      throw new ErroDaemon(
        erro.success ? erro.data.mensagem : `Erro ${resposta.status}`,
        resposta.status,
      );
    }
    return schema.parse(await resposta.json());
  }

  novaConversaAssistente(corpo: NovaConversaAssistente): Promise<ConversaAssistente> {
    return this.req('POST', '/assistente/conversas', ConversaAssistente, corpo);
  }

  conversaAssistente(id: string): Promise<ConversaAssistente> {
    return this.req('GET', `/assistente/conversas/${encodeURIComponent(id)}`, ConversaAssistente);
  }

  falarComAssistente(id: string, texto: string, rascunho?: string): Promise<ConversaAssistente> {
    return this.req(
      'POST',
      `/assistente/conversas/${encodeURIComponent(id)}/mensagens`,
      ConversaAssistente,
      {
        texto,
        ...(rascunho !== undefined ? { rascunho } : {}),
      },
    );
  }

  aplicarProposta(id: string, n: number): Promise<ConversaAssistente> {
    return this.req(
      'POST',
      `/assistente/conversas/${encodeURIComponent(id)}/propostas/${n}/aplicar`,
      ConversaAssistente,
    );
  }

  desfazerProposta(id: string, n: number): Promise<ConversaAssistente> {
    return this.req(
      'POST',
      `/assistente/conversas/${encodeURIComponent(id)}/propostas/${n}/desfazer`,
      ConversaAssistente,
    );
  }

  verificacaoDoProjeto(projetoId: string): Promise<VerificacaoDoProjeto> {
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/verificacao`,
      VerificacaoDoProjeto,
    );
  }

  confirmarVerificacao(
    projetoId: string,
    config: ConfigVerificacao,
  ): Promise<VerificacaoDoProjeto> {
    return this.req(
      'PUT',
      `/projetos/${encodeURIComponent(projetoId)}/verificacao`,
      VerificacaoDoProjeto,
      config,
    );
  }

  mudarModo(projetoId: string, tarefaId: string, modo: ModoPermissao): Promise<SessaoDetalhe> {
    return this.req('POST', this.rotaSessao(projetoId, tarefaId, '/modo'), SessaoDetalhe, { modo });
  }

  /** `null` quando a tarefa ainda não tem conversa com o agente. */
  async obterSessao(projetoId: string, tarefaId: string): Promise<SessaoDetalhe | null> {
    try {
      return await this.req('GET', this.rotaSessao(projetoId, tarefaId), SessaoDetalhe);
    } catch (erro) {
      if (erro instanceof ErroDaemon && erro.statusCode === 404) return null;
      throw erro;
    }
  }

  enviarMensagem(projetoId: string, tarefaId: string, texto: string): Promise<SessaoDetalhe> {
    return this.req('POST', this.rotaSessao(projetoId, tarefaId, '/mensagens'), SessaoDetalhe, {
      texto,
    });
  }

  responderPergunta(
    projetoId: string,
    tarefaId: string,
    perguntaId: string,
    resposta: RespostaPergunta,
  ): Promise<SessaoDetalhe> {
    return this.req(
      'POST',
      this.rotaSessao(projetoId, tarefaId, `/perguntas/${encodeURIComponent(perguntaId)}`),
      SessaoDetalhe,
      resposta,
    );
  }

  diffDaEntrega(
    projetoId: string,
    tarefaId: string,
    perguntaId: string,
    arquivo: string,
  ): Promise<DiffArquivo> {
    const rota = this.rotaSessao(
      projetoId,
      tarefaId,
      `/entregas/${encodeURIComponent(perguntaId)}/diff?arquivo=${encodeURIComponent(arquivo)}`,
    );
    return this.req('GET', rota, DiffArquivo) as Promise<DiffArquivo>;
  }

  provaDaEntrega(
    projetoId: string,
    tarefaId: string,
    perguntaId: string,
    arquivo: string,
  ): Promise<ImagemProva> {
    const rota = this.rotaSessao(
      projetoId,
      tarefaId,
      `/entregas/${encodeURIComponent(perguntaId)}/provas/${encodeURIComponent(arquivo)}`,
    );
    return this.req('GET', rota, ImagemProva) as Promise<ImagemProva>;
  }

  /** Interrompe se estiver rodando, compacta a conversa e grava o resumo na pasta da tarefa. */
  pausarSessao(projetoId: string, tarefaId: string): Promise<SessaoDetalhe> {
    return this.req('POST', this.rotaSessao(projetoId, tarefaId, '/pausar'), SessaoDetalhe);
  }

  pararFundo(projetoId: string, tarefaId: string, fundoId: string): Promise<SessaoDetalhe> {
    return this.req(
      'POST',
      this.rotaSessao(projetoId, tarefaId, `/fundo/${encodeURIComponent(fundoId)}/parar`),
      SessaoDetalhe,
    );
  }

  interromperSessao(projetoId: string, tarefaId: string): Promise<SessaoDetalhe> {
    return this.req('POST', this.rotaSessao(projetoId, tarefaId, '/interromper'), SessaoDetalhe);
  }

  listarSessoes(
    filtro: { estados?: EstadoSessao[]; projetoId?: string } = {},
  ): Promise<SessaoResumo[]> {
    const params = new URLSearchParams();
    if (filtro.estados?.length) params.set('estado', filtro.estados.join(','));
    if (filtro.projetoId) params.set('projetoId', filtro.projetoId);
    const consulta = params.toString();
    return this.req('GET', `/sessoes${consulta ? `?${consulta}` : ''}`, ListaSessoes);
  }

  private rotaInstrucoes(projetoId: string, resto = ''): string {
    return `/projetos/${encodeURIComponent(projetoId)}/instrucoes${resto}`;
  }

  gerarInstrucoes(projetoId: string, sobrescrever?: string[]): Promise<RelatorioGeracao> {
    return this.req(
      'POST',
      this.rotaInstrucoes(projetoId, '/gerar'),
      RelatorioGeracao,
      sobrescrever ? { sobrescrever } : {},
    );
  }

  mudarGerarArquivos(projetoId: string, gerarArquivos: boolean): Promise<RelatorioGeracao> {
    return this.req('PUT', this.rotaInstrucoes(projetoId, '/gerar-arquivos'), RelatorioGeracao, {
      gerarArquivos,
    });
  }

  previaSemArquivos(projetoId: string): Promise<PreviaSemArquivos> {
    return this.req('GET', this.rotaInstrucoes(projetoId, '/sem-arquivos'), PreviaSemArquivos);
  }

  listarInstrucoes(projetoId: string): Promise<ListaInstrucoes> {
    return this.req('GET', this.rotaInstrucoes(projetoId), ListaInstrucoes);
  }

  lerArquivoInstrucao(projetoId: string, caminho: string): Promise<ConteudoArquivo> {
    return this.req(
      'GET',
      this.rotaInstrucoes(projetoId, `/arquivo?caminho=${encodeURIComponent(caminho)}`),
      ConteudoArquivo,
    );
  }

  salvarArquivoInstrucao(
    projetoId: string,
    caminho: string,
    conteudo: string,
  ): Promise<ResultadoSalvar> {
    return this.req('PUT', this.rotaInstrucoes(projetoId, '/arquivo'), ResultadoSalvar, {
      caminho,
      conteudo,
    });
  }

  compararInstrucao(projetoId: string, caminho: string): Promise<Comparacao> {
    return this.req(
      'GET',
      this.rotaInstrucoes(projetoId, `/comparar?caminho=${encodeURIComponent(caminho)}`),
      Comparacao,
    );
  }

  trazerParaFonte(projetoId: string, caminho: string): Promise<RelatorioGeracao> {
    return this.req(
      'POST',
      this.rotaInstrucoes(projetoId, '/trazer-para-fonte'),
      RelatorioGeracao,
      { caminho },
    );
  }

  /** O que `assumirArquivo` faria, sem gravar nada (para o diff de confirmação). */
  previaAssumir(projetoId: string, caminho: string): Promise<PreviaAssumir> {
    return this.req(
      'GET',
      this.rotaInstrucoes(projetoId, `/assumir/previa?caminho=${encodeURIComponent(caminho)}`),
      PreviaAssumir,
    );
  }

  /** "Deixar o Bayeux cuidar deste arquivo" (D-023): importa o arquivo de fora para a fonte e passa a gerá-lo. */
  assumirArquivo(projetoId: string, caminho: string): Promise<RelatorioGeracao> {
    return this.req('POST', this.rotaInstrucoes(projetoId, '/assumir'), RelatorioGeracao, {
      caminho,
    });
  }

  lerProjetoMd(projetoId: string): Promise<DadosProjetoMd> {
    return this.req('GET', this.rotaInstrucoes(projetoId, '/projeto'), DadosProjetoMd);
  }

  gravarProjetoMd(projetoId: string, form: FormularioProjeto): Promise<DadosProjetoMd> {
    return this.req('PUT', this.rotaInstrucoes(projetoId, '/projeto'), DadosProjetoMd, form);
  }

  // ── Limites e uso (v0.6) ────────────────────────────────────────────────────

  obterLimites(): Promise<RespostaLimites> {
    return this.req('GET', '/limites', RespostaLimites);
  }

  /** Chamada mínima para ler os limites agora (gasta um pouco da conta). */
  atualizarLimites(contaId: string): Promise<LimitesConta> {
    return this.req(
      'POST',
      `/contas/${encodeURIComponent(contaId)}/limites/atualizar`,
      LimitesConta,
    );
  }

  obterUso(consulta: {
    contaId?: string;
    dias: number;
    agrupar: AgrupamentoUso;
  }): Promise<RespostaUso> {
    const params = new URLSearchParams({ dias: String(consulta.dias), agrupar: consulta.agrupar });
    if (consulta.contaId) params.set('contaId', consulta.contaId);
    return this.req('GET', `/uso?${params.toString()}`, RespostaUso);
  }

  estimativaTarefa(projetoId: string, tarefaId: string): Promise<EstimativaTarefa> {
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/estimativa`,
      EstimativaTarefa,
    );
  }

  mudarEconomia(
    projetoId: string,
    tarefaId: string,
    dados: MudarEconomiaTarefa,
  ): Promise<TarefaDetalhe> {
    return this.req(
      'PATCH',
      `/projetos/${encodeURIComponent(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/economia`,
      TarefaDetalhe,
      dados,
    );
  }

  obterMcps(projetoId: string): Promise<McpsProjeto> {
    return this.req('GET', `/projetos/${encodeURIComponent(projetoId)}/mcps`, McpsProjeto);
  }

  gerarItem(pedido: GerarItemBiblioteca): Promise<ItemGerado> {
    return this.req('POST', '/biblioteca/gerar', ItemGerado, pedido);
  }

  conjuntosMcp(): Promise<ConjuntosMcp> {
    return this.req('GET', '/mcps/conjuntos', ConjuntosMcp);
  }

  salvarConjuntosMcp(conjuntos: ConjuntosMcp): Promise<ConjuntosMcp> {
    return this.req('PUT', '/mcps/conjuntos', ConjuntosMcp, conjuntos);
  }

  mudarMcpsPadrao(projetoId: string, padrao: string[] | null): Promise<McpsProjeto> {
    return this.req('PUT', `/projetos/${encodeURIComponent(projetoId)}/mcps`, McpsProjeto, {
      padrao,
    });
  }

  // ── Contas ──────────────────────────────────────────────────────────────────

  listarContas(): Promise<ListaContas> {
    return this.req('GET', '/contas', ListaContas);
  }

  criarConta(dados: CriarConta): Promise<Conta> {
    return this.req('POST', '/contas', Conta, dados);
  }

  atualizarConta(id: string, dados: AtualizarConta): Promise<Conta> {
    return this.req('PATCH', `/contas/${encodeURIComponent(id)}`, Conta, dados);
  }

  trocarChaveConta(id: string, chave: string): Promise<Conta> {
    return this.req('PUT', `/contas/${encodeURIComponent(id)}/chave`, Conta, { chave });
  }

  verificarConta(id: string): Promise<Conta> {
    return this.req('POST', `/contas/${encodeURIComponent(id)}/verificar`, Conta);
  }

  /** Abre o terminal do login oficial; a tela conecta em `/terminal/<terminalId>`. */
  loginConta(id: string): Promise<TerminalAberto> {
    return this.req('POST', `/contas/${encodeURIComponent(id)}/login`, TerminalAberto);
  }

  async removerConta(id: string): Promise<void> {
    await this.req('DELETE', `/contas/${encodeURIComponent(id)}`, null);
  }

  mudarContaProjeto(projetoId: string, contaId: string | null): Promise<Projeto> {
    return this.req('PATCH', `/projetos/${encodeURIComponent(projetoId)}/conta`, EsquemaProjeto, {
      contaId,
    });
  }

  mudarContaTarefa(
    projetoId: string,
    tarefaId: string,
    contaId: string | null,
  ): Promise<TarefaDetalhe> {
    return this.req(
      'PATCH',
      this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/conta`),
      TarefaDetalhe,
      { contaId },
    );
  }

  obterConfiguracoes(): Promise<Configuracoes> {
    return this.req('GET', '/configuracoes', Configuracoes);
  }

  atualizarConfiguracoes(patch: ConfiguracoesPatch): Promise<Configuracoes> {
    return this.req('PATCH', '/configuracoes', Configuracoes, patch);
  }

  // ── biblioteca global (v0.7) ───────────────────────────────────────────────

  listarBiblioteca(contaId?: string): Promise<ListaBiblioteca> {
    return this.req('GET', `/biblioteca${consulta({ contaId })}`, ListaBiblioteca);
  }

  obterItemBiblioteca(
    tipo: TipoItem,
    id: string,
    contaId?: string,
    perfil?: string | null,
  ): Promise<ItemBibliotecaDetalhe> {
    return this.req(
      'GET',
      `${rotaItem(tipo, id)}${consulta({ contaId, perfil: perfil ?? undefined })}`,
      ItemBibliotecaDetalhe,
    );
  }

  criarItemBiblioteca(corpo: CriarItem): Promise<ItemBibliotecaDetalhe> {
    return this.req('POST', '/biblioteca/itens', ItemBibliotecaDetalhe, corpo);
  }

  novaVersaoItem(
    tipo: TipoItem,
    id: string,
    corpo: NovaVersaoItem,
  ): Promise<ItemBibliotecaDetalhe> {
    return this.req('PUT', rotaItem(tipo, id), ItemBibliotecaDetalhe, corpo);
  }

  removerItemBiblioteca(
    tipo: TipoItem,
    id: string,
    contaId?: string,
    perfil?: string | null,
  ): Promise<void> {
    return this.req(
      'DELETE',
      `${rotaItem(tipo, id)}${consulta({ contaId, perfil: perfil ?? undefined })}`,
      null,
    );
  }

  versoesItem(
    tipo: TipoItem,
    id: string,
    contaId?: string,
    perfil?: string | null,
  ): Promise<VersoesItem> {
    return this.req(
      'GET',
      `${rotaItem(tipo, id)}/versoes${consulta({ contaId, perfil: perfil ?? undefined })}`,
      VersoesItem,
    );
  }

  copiarItemBiblioteca(
    tipo: TipoItem,
    id: string,
    contaId: string,
    paraContaId: string,
    perfil?: string | null,
  ): Promise<ItemBibliotecaDetalhe> {
    return this.req('POST', `${rotaItem(tipo, id)}/copiar`, ItemBibliotecaDetalhe, {
      contaId,
      paraContaId,
      ...(perfil ? { perfil } : {}),
    });
  }

  criarPerfilStack(corpo: CriarPerfil): Promise<PerfilStack> {
    return this.req('POST', '/biblioteca/perfis', PerfilStack, corpo);
  }

  bibliotecaDoProjeto(projetoId: string): Promise<BibliotecaDoProjeto> {
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/biblioteca`,
      BibliotecaDoProjeto,
    );
  }

  adicionarDaBiblioteca(
    projetoId: string,
    tipo: TipoItem,
    id: string,
  ): Promise<BibliotecaDoProjeto> {
    return this.req(
      'POST',
      `/projetos/${encodeURIComponent(projetoId)}/biblioteca`,
      BibliotecaDoProjeto,
      { tipo, id },
    );
  }

  diffDaBiblioteca(projetoId: string, tipo: TipoItem, id: string): Promise<DiffBiblioteca> {
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/biblioteca/${tipo}/${encodeURIComponent(id)}/diff`,
      DiffBiblioteca,
    );
  }

  atualizarDaBiblioteca(
    projetoId: string,
    tipo: TipoItem,
    id: string,
  ): Promise<BibliotecaDoProjeto> {
    return this.req(
      'POST',
      `/projetos/${encodeURIComponent(projetoId)}/biblioteca/${tipo}/${encodeURIComponent(id)}/atualizar`,
      BibliotecaDoProjeto,
    );
  }

  removerDaBiblioteca(projetoId: string, tipo: TipoItem, id: string): Promise<BibliotecaDoProjeto> {
    return this.req(
      'DELETE',
      `/projetos/${encodeURIComponent(projetoId)}/biblioteca/${tipo}/${encodeURIComponent(id)}`,
      BibliotecaDoProjeto,
    );
  }

  // ── documentação versionada (v0.8) ─────────────────────────────────────────

  listarDocs(): Promise<ListaDocs> {
    return this.req('GET', '/biblioteca/docs', ListaDocs);
  }

  obterPacote(id: string, versao: string): Promise<PacoteDocsDetalhe> {
    return this.req('GET', rotaPacote(id, versao), PacoteDocsDetalhe);
  }

  async removerPacote(id: string, versao: string): Promise<void> {
    await this.req('DELETE', rotaPacote(id, versao), null);
  }

  marcarVerificado(id: string, versao: string, verificado: boolean): Promise<PacoteDocs> {
    return this.req('POST', `${rotaPacote(id, versao)}/verificado`, PacoteDocs, { verificado });
  }

  // ── Git e GitHub (v0.9) ──────────────────────────────────────────────────

  conexaoGithub(): Promise<ConexaoGithub> {
    return this.req('GET', '/github', ConexaoGithub);
  }

  salvarClientIdGithub(clientId: string | null): Promise<ConexaoGithub> {
    return this.req('PUT', '/github/config', ConexaoGithub, { clientId });
  }

  iniciarLoginGithub(): Promise<ConexaoGithub> {
    return this.req('POST', '/github/login', ConexaoGithub);
  }

  cancelarLoginGithub(): Promise<ConexaoGithub> {
    return this.req('DELETE', '/github/login', ConexaoGithub);
  }

  conectarTokenGithub(token: string): Promise<ConexaoGithub> {
    return this.req('POST', '/github/token', ConexaoGithub, { token });
  }

  desconectarGithub(): Promise<ConexaoGithub> {
    return this.req('DELETE', '/github', ConexaoGithub);
  }

  gitDoProjeto(projetoId: string): Promise<GitDoProjeto> {
    return this.req('GET', `/projetos/${encodeURIComponent(projetoId)}/git`, GitDoProjeto);
  }

  // ── Boards e colunas (v0.13) ──
  quadros(projetoId: string): Promise<ListaQuadros> {
    return this.req('GET', `${rotaProjeto(projetoId)}/quadros`, ListaQuadros);
  }

  ligarBoard(projetoId: string, link: string): Promise<ResultadoLeituraBoard> {
    return this.req('POST', `${rotaProjeto(projetoId)}/board`, ResultadoLeituraBoard, { link });
  }

  propostaBoard(projetoId: string, quadroId: string): Promise<PropostaBoard> {
    return this.req(
      'GET',
      `${rotaProjeto(projetoId)}/board/${encodeURIComponent(quadroId)}/proposta`,
      PropostaBoard,
    );
  }

  configurarBoard(
    projetoId: string,
    quadroId: string,
    config: ConfigurarBoard,
  ): Promise<QuadroBoard> {
    return this.req(
      'PUT',
      `${rotaProjeto(projetoId)}/board/${encodeURIComponent(quadroId)}/configuracao`,
      QuadroBoard,
      config,
    );
  }

  lerBoard(projetoId: string, quadroId: string): Promise<ResultadoLeituraBoard> {
    return this.req(
      'POST',
      `${rotaProjeto(projetoId)}/board/${encodeURIComponent(quadroId)}/ler`,
      ResultadoLeituraBoard,
      {},
    );
  }

  async tirarBoard(projetoId: string, quadroId: string): Promise<void> {
    await this.req(
      'DELETE',
      `${rotaProjeto(projetoId)}/board/${encodeURIComponent(quadroId)}`,
      null,
    );
  }

  criarColuna(projetoId: string, quadroId: string, coluna: CriarColuna): Promise<Coluna> {
    return this.req(
      'POST',
      `${rotaProjeto(projetoId)}/quadros/${encodeURIComponent(quadroId)}/colunas`,
      Coluna,
      coluna,
    );
  }

  editarColuna(projetoId: string, colunaId: string, mudanca: EditarColuna): Promise<Coluna> {
    return this.req(
      'PATCH',
      `${rotaProjeto(projetoId)}/colunas/${encodeURIComponent(colunaId)}`,
      Coluna,
      mudanca,
    );
  }

  tirarColuna(projetoId: string, colunaId: string, corpo: TirarColuna = {}): Promise<QuadroBoard> {
    return this.req(
      'DELETE',
      `${rotaProjeto(projetoId)}/colunas/${encodeURIComponent(colunaId)}`,
      QuadroBoard,
      corpo,
    );
  }

  /** O usuário move a tarefa para uma coluna (arrastar ou "Mover para"); com board, move a issue lá também. */
  moverTarefaDeColuna(
    projetoId: string,
    tarefaId: string,
    quadroId: string,
    colunaId: string,
  ): Promise<TarefaDetalhe> {
    return this.req(
      'PATCH',
      `${rotaProjeto(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/coluna`,
      TarefaDetalhe,
      { quadroId, colunaId },
    );
  }

  /** Só os campos enviados mudam. */
  editarCamposTarefa(
    projetoId: string,
    tarefaId: string,
    campos: EditarCamposTarefa,
  ): Promise<TarefaDetalhe> {
    return this.req(
      'PATCH',
      `${rotaProjeto(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/campos`,
      TarefaDetalhe,
      campos,
    );
  }

  previaEnvio(projetoId: string, tarefaId: string, quadroId?: string): Promise<PreviaEnvio> {
    const q = quadroId ? `?quadroId=${encodeURIComponent(quadroId)}` : '';
    return this.req(
      'GET',
      `${rotaProjeto(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/github${q}`,
      PreviaEnvio,
    );
  }

  enviarAoGithub(
    projetoId: string,
    tarefaId: string,
    envio: EnviarAoGithub,
  ): Promise<ResultadoEnvio> {
    return this.req(
      'POST',
      `${rotaProjeto(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/github`,
      ResultadoEnvio,
      envio,
    );
  }

  /** Issues do usuário avisadas no board e ainda não importadas (v0.14). */
  issuesNovas(projetoId: string, quadroId: string): Promise<IssueNova[]> {
    return this.req('GET', `${rotaProjeto(projetoId)}/board/${encodeURIComponent(quadroId)}/issues-novas`, IssueNova.array());
  }

  async dispensarIssueNova(projetoId: string, quadroId: string, issue: { repo: string; numero: number }): Promise<void> {
    await this.req('POST', `${rotaProjeto(projetoId)}/board/${encodeURIComponent(quadroId)}/issues-novas/dispensar`, null, issue);
  }

  importarIssuesNovas(projetoId: string, quadroId: string): Promise<TarefaDetalhe[]> {
    return this.req(
      'POST',
      `${rotaProjeto(projetoId)}/board/${encodeURIComponent(quadroId)}/issues-novas/importar`,
      TarefaDetalhe.array(),
      { todas: true },
    );
  }

  async configurarIssuesNovas(projetoId: string, quadroId: string, importarNovasSozinho: boolean): Promise<void> {
    await this.req('PUT', `${rotaProjeto(projetoId)}/board/${encodeURIComponent(quadroId)}/issues-novas/configuracao`, null, { importarNovasSozinho });
  }

  /** Traz agora o que mudou no board (a tela chama ao focar a janela). */
  sincronizarBoard(projetoId: string): Promise<ResultadoSincronizacaoBoard> {
    return this.req(
      'POST',
      `${rotaProjeto(projetoId)}/board/sincronizar`,
      ResultadoSincronizacaoBoard,
      {},
    );
  }

  configurarGitProjeto(projetoId: string, mudanca: ConfigGitProjetoPatch): Promise<GitDoProjeto> {
    return this.req(
      'PATCH',
      `/projetos/${encodeURIComponent(projetoId)}/git`,
      GitDoProjeto,
      mudanca,
    );
  }

  /** Git da tarefa; numa tarefa de workspace, `git` é `null` e cada repositório vem em `repositorios`. */
  gitDaTarefa(projetoId: string, tarefaId: string): Promise<GitDaTarefa> {
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/git`,
      GitDaTarefa,
    );
  }

  /** `repoId`: o PR de um repositório da tarefa de workspace (v0.12). */
  prDaTarefa(projetoId: string, tarefaId: string, repoId?: string): Promise<PrDetalhe> {
    const filtro = repoId ? `?repo=${encodeURIComponent(repoId)}` : '';
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/git/pr${filtro}`,
      PrDetalhe,
    );
  }

  async responderNoPr(
    projetoId: string,
    tarefaId: string,
    pedido: ResponderComentarioPr,
  ): Promise<void> {
    await this.req(
      'POST',
      `/projetos/${encodeURIComponent(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/git/pr/responder`,
      null,
      pedido,
    );
  }

  corrigirPeloPr(
    projetoId: string,
    tarefaId: string,
    pedido: CorrigirPeloPr,
  ): Promise<SessaoDetalhe> {
    return this.req(
      'POST',
      this.rotaSessao(projetoId, tarefaId, '/corrigir-pr'),
      SessaoDetalhe,
      pedido,
    );
  }

  async previaPublicacao(projetoId: string, tarefaId: string): Promise<PreviaPublicacao | null> {
    return (
      await this.req(
        'GET',
        `/projetos/${encodeURIComponent(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/git/previa`,
        PreviaDaTarefa,
      )
    ).previa;
  }

  /** Prévia com a de cada repositório (`repositorios`) numa tarefa de workspace. */
  previasDaTarefa(projetoId: string, tarefaId: string): Promise<PreviaDaTarefa> {
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/git/previa`,
      PreviaDaTarefa,
    );
  }

  publicarTarefa(projetoId: string, tarefaId: string): Promise<GitTarefa> {
    return this.req(
      'POST',
      `/projetos/${encodeURIComponent(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/git/publicar`,
      GitTarefa,
    );
  }

  verificarCi(projetoId: string, tarefaId: string): Promise<GitDaTarefa> {
    return this.req(
      'POST',
      `/projetos/${encodeURIComponent(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/git/ci`,
      GitDaTarefa,
    );
  }

  removerWorktree(projetoId: string, tarefaId: string): Promise<GitTarefa> {
    return this.req(
      'DELETE',
      `/projetos/${encodeURIComponent(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/git/worktree`,
      GitTarefa,
    );
  }

  aprovarOrigem(projetoId: string, tarefaId: string): Promise<TarefaDetalhe> {
    return this.req(
      'POST',
      `/projetos/${encodeURIComponent(projetoId)}/tarefas/${encodeURIComponent(tarefaId)}/aprovar-origem`,
      TarefaDetalhe,
    );
  }

  previaIssues(projetoId: string, filtro: FiltroIssues): Promise<ListaPreviaIssues> {
    const q = consulta({
      label: filtro.label || undefined,
      milestone: filtro.milestone || undefined,
      responsavel: filtro.responsavel || undefined,
      project: filtro.project || undefined,
      status: filtro.status || undefined,
      visao: filtro.visao === undefined ? undefined : String(filtro.visao),
      consulta: filtro.consulta || undefined,
      prioridade: filtro.prioridade || undefined,
      itemType: filtro.itemType || undefined,
      tamanho: filtro.tamanho || undefined,
    });
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/github/issues/previa${q}`,
      ListaPreviaIssues,
    );
  }

  /** Listas para filtrar a importação pelo board (o ligado ao projeto ou o do `link` colado). */
  filtrosDoBoard(projetoId: string, link?: string): Promise<FiltrosDoBoard> {
    return this.req(
      'GET',
      `/projetos/${encodeURIComponent(projetoId)}/board/filtros${consulta({ link: link || undefined })}`,
      FiltrosDoBoard,
    );
  }

  importarIssues(projetoId: string, corpo: ImportarIssues): Promise<TarefaDetalhe[]> {
    return this.req(
      'POST',
      `/projetos/${encodeURIComponent(projetoId)}/github/issues/importar`,
      TarefaDetalhe.array(),
      corpo,
    );
  }

  notificacoes(): Promise<ConfigNotificacoes> {
    return this.req('GET', '/notificacoes', ConfigNotificacoes);
  }

  salvarNotificacoes(mudanca: SalvarNotificacoes): Promise<ConfigNotificacoes> {
    return this.req('PUT', '/notificacoes', ConfigNotificacoes, mudanca);
  }

  testarNotificacao(canal: CanalNotificacao): Promise<ResultadoTesteNotificacao> {
    return this.req('POST', '/notificacoes/teste', ResultadoTesteNotificacao, { canal });
  }

  decidirVerificacaoPendente(id: string, versao: string, confirmar: boolean): Promise<PacoteDocs> {
    return this.req('POST', `${rotaPacote(id, versao)}/verificacao-pendente`, PacoteDocs, {
      confirmar,
    });
  }

  comandoMcpDocs(): Promise<ComandoMcpDocs> {
    return this.req('GET', '/biblioteca/docs/mcp-comando', ComandoMcpDocs);
  }

  listarCriacoes(): Promise<CriacaoDocs[]> {
    return this.req('GET', '/biblioteca/docs/criacoes', CriacaoDocs.array());
  }

  criarPacote(corpo: CriarPacoteDocs): Promise<CriacaoDocs> {
    return this.req('POST', '/biblioteca/docs/criacoes', CriacaoDocs, corpo);
  }

  obterCriacao(id: string): Promise<CriacaoDocs> {
    return this.req('GET', rotaCriacao(id), CriacaoDocs);
  }

  salvarArquivosRascunho(id: string, arquivos: ArquivoItem[]): Promise<CriacaoDocs> {
    return this.req('PUT', `${rotaCriacao(id)}/arquivos`, CriacaoDocs, { arquivos });
  }

  ajustarRascunho(id: string, pedido: string, arquivo?: string): Promise<CriacaoDocs> {
    return this.req('POST', `${rotaCriacao(id)}/ajustar`, CriacaoDocs, {
      pedido,
      ...(arquivo ? { arquivo } : {}),
    });
  }

  salvarRascunho(
    id: string,
    opcoes: { confirmarAchados: boolean; substituir: boolean },
  ): Promise<PacoteDocs> {
    return this.req('POST', `${rotaCriacao(id)}/salvar`, PacoteDocs, opcoes);
  }

  async descartarCriacao(id: string): Promise<void> {
    await this.req('DELETE', rotaCriacao(id), null);
  }

  previaImportacao(caminho: string): Promise<PreviaImportacao> {
    return this.req('POST', '/biblioteca/docs/importar/previa', PreviaImportacao, { caminho });
  }

  importarPacote(
    caminho: string,
    opcoes: { confirmarAchados: boolean; substituir: boolean },
  ): Promise<PacoteDocs> {
    return this.req('POST', '/biblioteca/docs/importar', PacoteDocs, { caminho, ...opcoes });
  }

  docsDoProjeto(projetoId: string): Promise<DocsDoProjeto> {
    return this.req('GET', rotaDocsProjeto(projetoId), DocsDoProjeto);
  }

  adicionarDocsAoProjeto(projetoId: string, ref: string): Promise<DocsDoProjeto> {
    return this.req('POST', rotaDocsProjeto(projetoId), DocsDoProjeto, { ref });
  }

  removerDocsDoProjeto(projetoId: string, ref: string): Promise<DocsDoProjeto> {
    return this.req(
      'DELETE',
      `${rotaDocsProjeto(projetoId)}/${encodeURIComponent(ref)}`,
      DocsDoProjeto,
    );
  }

  descartarPedidoDocs(projetoId: string, lib: string): Promise<DocsDoProjeto> {
    return this.req(
      'DELETE',
      `${rotaDocsProjeto(projetoId)}/pedidos/${encodeURIComponent(lib)}`,
      DocsDoProjeto,
    );
  }

  private async req<T extends z.ZodType>(
    metodo: string,
    rota: string,
    schema: T,
    corpo?: unknown,
  ): Promise<z.infer<T>>;
  private async req(metodo: string, rota: string, schema: null, corpo?: unknown): Promise<void>;
  private async req(
    metodo: string,
    rota: string,
    schema: z.ZodType | null,
    corpo?: unknown,
  ): Promise<unknown> {
    let resposta: Response;
    try {
      resposta = await fetch(`${this.url}${rota}`, {
        method: metodo,
        headers: {
          Authorization: `Bearer ${this.token}`,
          ...(corpo === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
    } catch {
      throw new ErroDaemon('Não foi possível falar com o daemon.', 0);
    }

    if (!resposta.ok) {
      const erro = ErroApi.safeParse(await resposta.json().catch(() => null));
      throw new ErroDaemon(
        erro.success ? erro.data.mensagem : `Erro ${resposta.status}`,
        resposta.status,
      );
    }
    if (schema === null || resposta.status === 204) return undefined;
    const dados = schema.safeParse(await resposta.json().catch(() => null));
    if (!dados.success) {
      // Em dev, o daemon só reinicia ao reabrir o Electron e pode estar numa versão anterior à da tela.
      throw new ErroDaemon(
        'O daemon respondeu num formato que esta tela não conhece. Feche e abra o app para atualizar o daemon.',
        0,
      );
    }
    return dados.data;
  }
}
