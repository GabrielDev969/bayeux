import {
  Comparacao,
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
  NoDetalhe,
  ProjetoDetalhe,
  ResultadoBusca,
  Saude,
  ArvoreLocal,
  ListaTarefas,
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
} from '@bayeux/core';
import type { z } from 'zod';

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

  abrirProjeto(caminho: string): Promise<ProjetoDetalhe> {
    return this.req('POST', '/projetos/abrir', ProjetoDetalhe, { caminho });
  }

  criarProjeto(caminho: string, nome: string): Promise<ProjetoDetalhe> {
    return this.req('POST', '/projetos/criar', ProjetoDetalhe, { caminho, nome });
  }

  async removerProjeto(id: string): Promise<void> {
    await this.req('DELETE', `/projetos/${encodeURIComponent(id)}`, null);
  }

  indexarGrafo(projetoId: string, completo = false): Promise<EstadoIndexacao> {
    return this.req('POST', `/projetos/${encodeURIComponent(projetoId)}/grafo/indexar`, EstadoIndexacao, { completo });
  }

  obterGrafo(projetoId: string, tipos?: TipoNo[]): Promise<Grafo> {
    const filtro = tipos && tipos.length > 0 ? `?tipos=${tipos.join(',')}` : '';
    return this.req('GET', `/projetos/${encodeURIComponent(projetoId)}/grafo${filtro}`, Grafo);
  }

  obterNo(projetoId: string, noId: string): Promise<NoDetalhe> {
    return this.req('GET', `/projetos/${encodeURIComponent(projetoId)}/grafo/nos/${encodeURIComponent(noId)}`, NoDetalhe);
  }

  buscarNos(projetoId: string, termo: string): Promise<NoResumo[]> {
    return this.req('GET', `/projetos/${encodeURIComponent(projetoId)}/grafo/busca?q=${encodeURIComponent(termo)}`, ResultadoBusca);
  }

  arvoreLocal(projetoId: string): Promise<ArvoreLocal> {
    return this.req('GET', `/projetos/${encodeURIComponent(projetoId)}/grafo/arvore-local`, ArvoreLocal);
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
    return this.req('GET', this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}`), TarefaDetalhe);
  }

  mudarStatusTarefa(projetoId: string, tarefaId: string, status: StatusTarefa): Promise<TarefaDetalhe> {
    return this.req('PATCH', this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/status`), TarefaDetalhe, { status });
  }

  editarPromptTarefa(projetoId: string, tarefaId: string, prompt: string): Promise<TarefaDetalhe> {
    return this.req('PUT', this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/prompt`), TarefaDetalhe, { prompt });
  }

  private rotaSessao(projetoId: string, tarefaId: string, resto = ''): string {
    return this.rotaTarefas(projetoId, `/${encodeURIComponent(tarefaId)}/sessao${resto}`);
  }

  iniciarSessao(projetoId: string, tarefaId: string, modo?: ModoPermissao): Promise<SessaoDetalhe> {
    return this.req('POST', this.rotaSessao(projetoId, tarefaId), SessaoDetalhe, modo ? { modo } : {});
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

  diffDaEntrega(projetoId: string, tarefaId: string, perguntaId: string, arquivo: string): Promise<DiffArquivo> {
    const rota = this.rotaSessao(projetoId, tarefaId, `/entregas/${encodeURIComponent(perguntaId)}/diff?arquivo=${encodeURIComponent(arquivo)}`);
    return this.req('GET', rota, DiffArquivo) as Promise<DiffArquivo>;
  }

  provaDaEntrega(projetoId: string, tarefaId: string, perguntaId: string, arquivo: string): Promise<ImagemProva> {
    const rota = this.rotaSessao(projetoId, tarefaId, `/entregas/${encodeURIComponent(perguntaId)}/provas/${encodeURIComponent(arquivo)}`);
    return this.req('GET', rota, ImagemProva) as Promise<ImagemProva>;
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
    return this.req('POST', this.rotaInstrucoes(projetoId, '/gerar'), RelatorioGeracao, sobrescrever ? { sobrescrever } : {});
  }

  listarInstrucoes(projetoId: string): Promise<ListaInstrucoes> {
    return this.req('GET', this.rotaInstrucoes(projetoId), ListaInstrucoes);
  }

  lerArquivoInstrucao(projetoId: string, caminho: string): Promise<ConteudoArquivo> {
    return this.req('GET', this.rotaInstrucoes(projetoId, `/arquivo?caminho=${encodeURIComponent(caminho)}`), ConteudoArquivo);
  }

  salvarArquivoInstrucao(projetoId: string, caminho: string, conteudo: string): Promise<ResultadoSalvar> {
    return this.req('PUT', this.rotaInstrucoes(projetoId, '/arquivo'), ResultadoSalvar, { caminho, conteudo });
  }

  compararInstrucao(projetoId: string, caminho: string): Promise<Comparacao> {
    return this.req('GET', this.rotaInstrucoes(projetoId, `/comparar?caminho=${encodeURIComponent(caminho)}`), Comparacao);
  }

  trazerParaFonte(projetoId: string, caminho: string): Promise<RelatorioGeracao> {
    return this.req('POST', this.rotaInstrucoes(projetoId, '/trazer-para-fonte'), RelatorioGeracao, { caminho });
  }

  lerProjetoMd(projetoId: string): Promise<DadosProjetoMd> {
    return this.req('GET', this.rotaInstrucoes(projetoId, '/projeto'), DadosProjetoMd);
  }

  gravarProjetoMd(projetoId: string, form: FormularioProjeto): Promise<DadosProjetoMd> {
    return this.req('PUT', this.rotaInstrucoes(projetoId, '/projeto'), DadosProjetoMd, form);
  }

  obterConfiguracoes(): Promise<Configuracoes> {
    return this.req('GET', '/configuracoes', Configuracoes);
  }

  atualizarConfiguracoes(patch: ConfiguracoesPatch): Promise<Configuracoes> {
    return this.req('PATCH', '/configuracoes', Configuracoes, patch);
  }

  private async req<T extends z.ZodType>(metodo: string, rota: string, schema: T, corpo?: unknown): Promise<z.infer<T>>;
  private async req(metodo: string, rota: string, schema: null, corpo?: unknown): Promise<void>;
  private async req(metodo: string, rota: string, schema: z.ZodType | null, corpo?: unknown): Promise<unknown> {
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
      throw new ErroDaemon(erro.success ? erro.data.mensagem : `Erro ${resposta.status}`, resposta.status);
    }
    if (schema === null || resposta.status === 204) return undefined;
    const dados = schema.safeParse(await resposta.json().catch(() => null));
    if (!dados.success) {
      // Em dev, o daemon só reinicia ao reabrir o Electron e pode estar numa versão anterior à da tela.
      throw new ErroDaemon('O daemon respondeu num formato que esta tela não conhece. Feche e abra o app para atualizar o daemon.', 0);
    }
    return dados.data;
  }
}
