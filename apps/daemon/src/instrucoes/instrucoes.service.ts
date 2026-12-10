import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  TipoNo,
  type Comparacao,
  type DadosProjetoMd,
  type FormularioProjeto,
  type ListaInstrucoes,
  type RelatorioGeracao,
  type ResultadoSalvar,
  type ConteudoArquivo,
} from '@bayeux/core';
import { count, eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../banco/banco';
import { estadoGrafo, nos, projetos } from '../banco/schema';
import { EventosService } from '../eventos/eventos.service';
import { coletarContexto } from './contexto';
import { GeradorInstrucoes } from './gerador';
import type { DadosModelos } from './modelos';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Instruções para IA de cada projeto. As operações de um mesmo projeto rodam uma de cada vez. */
@Injectable()
export class InstrucoesService {
  private readonly filas = new Map<string, Promise<unknown>>();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly eventos: EventosService,
  ) {}

  listar(id: string): Promise<ListaInstrucoes> {
    return this.gerador(id).listar();
  }

  ler(id: string, caminho: string): Promise<ConteudoArquivo> {
    return this.gerador(id).ler(caminho);
  }

  comparar(id: string, caminho: string): Promise<Comparacao> {
    return this.gerador(id).comparar(caminho);
  }

  gerar(id: string, sobrescrever?: string[]): Promise<RelatorioGeracao> {
    return this.emFila(id, async () => this.avisar(id, await this.gerador(id).gerar({ sobrescrever })));
  }

  salvar(id: string, caminho: string, conteudo: string): Promise<ResultadoSalvar> {
    return this.emFila(id, async () => {
      const gerador = this.gerador(id);
      const relatorio = await gerador.salvar(caminho, conteudo);
      this.avisar(id, relatorio, [caminho]);
      return { arquivo: await gerador.ler(caminho), relatorio };
    });
  }

  trazerParaFonte(id: string, caminho: string): Promise<RelatorioGeracao> {
    return this.emFila(id, async () => this.avisar(id, await this.gerador(id).trazerParaFonte(caminho)));
  }

  async lerProjetoMd(id: string): Promise<DadosProjetoMd> {
    const projeto = this.projeto(id);
    return { ...(await this.gerador(id).lerFormulario()), stack: (await coletarContexto(projeto.caminho)).stack };
  }

  gravarProjetoMd(id: string, form: FormularioProjeto): Promise<DadosProjetoMd> {
    return this.emFila(id, async () => {
      await this.gerador(id).gravarFormulario(form);
      this.eventos.emitir({ tipo: 'instrucoes.atualizadas', projetoId: id, caminhos: ['.bayeux/projeto.md'] });
      return this.lerProjetoMd(id);
    });
  }

  private avisar<T extends RelatorioGeracao | null>(id: string, relatorio: T, extras: string[] = []): T {
    const caminhos = [
      ...extras,
      ...(relatorio ? [...relatorio.criados, ...relatorio.atualizados, ...relatorio.removidos, ...relatorio.importados.map((i) => i.para)] : []),
    ];
    this.eventos.emitir({ tipo: 'instrucoes.atualizadas', projetoId: id, caminhos: [...new Set(caminhos)] });
    return relatorio;
  }

  private emFila<T>(id: string, tarefa: () => Promise<T>): Promise<T> {
    this.projeto(id);
    const anterior = this.filas.get(id) ?? Promise.resolve();
    const atual = anterior.catch(() => undefined).then(tarefa);
    this.filas.set(id, atual);
    void atual.finally(() => {
      if (this.filas.get(id) === atual) this.filas.delete(id);
    }).catch(() => undefined);
    return atual;
  }

  private projeto(id: string): typeof projetos.$inferSelect {
    const linha = UUID.test(id) ? this.banco.select().from(projetos).where(eq(projetos.id, id)).get() : undefined;
    if (!linha) throw new NotFoundException({ mensagem: 'Projeto não encontrado.' });
    return linha;
  }

  private gerador(id: string): GeradorInstrucoes {
    const projeto = this.projeto(id);
    return new GeradorInstrucoes(projeto.caminho, () => this.dados(projeto));
  }

  private async dados(projeto: typeof projetos.$inferSelect): Promise<DadosModelos> {
    const contexto = await coletarContexto(projeto.caminho);
    const estado = this.banco.select({ status: estadoGrafo.status }).from(estadoGrafo).where(eq(estadoGrafo.projetoId, projeto.id)).get();
    let nosPorTipo: DadosModelos['nosPorTipo'] = null;
    if (estado && estado.status !== 'nunca') {
      nosPorTipo = {};
      const linhas = this.banco
        .select({ tipo: nos.tipo, total: count() })
        .from(nos)
        .where(eq(nos.projetoId, projeto.id))
        .groupBy(nos.tipo)
        .all();
      for (const l of linhas) {
        const tipo = TipoNo.safeParse(l.tipo);
        if (tipo.success) nosPorTipo[tipo.data] = l.total;
      }
    }
    return { nome: projeto.nome, stack: contexto.stack, comandos: contexto.comandos, nosPorTipo };
  }
}
