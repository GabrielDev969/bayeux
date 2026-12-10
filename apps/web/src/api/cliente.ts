import {
  Configuracoes,
  ErroApi,
  EstadoIndexacao,
  Grafo,
  ListaProjetos,
  NoDetalhe,
  ProjetoDetalhe,
  ResultadoBusca,
  Saude,
  type ConfiguracoesPatch,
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
    return schema.parse(await resposta.json());
  }
}
