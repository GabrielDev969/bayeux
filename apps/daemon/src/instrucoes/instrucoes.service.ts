import { Inject, Injectable } from '@nestjs/common';
import {
  TipoNo,
  type Comparacao,
  type DadosProjetoMd,
  type FormularioProjeto,
  type ListaInstrucoes,
  type RelatorioGeracao,
  type ResultadoSalvar,
  type ConteudoArquivo,
  type PreviaSemArquivos,
} from '@bayeux/core';
import { count, eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../banco/banco';
import { estadoGrafo, nos, projetos } from '../banco/schema';
import { buscarProjeto, type LinhaProjeto } from '../comum/projeto';
import { EventosService } from '../eventos/eventos.service';
import { coletarContexto } from './contexto';
import { GeradorInstrucoes, type AgenteDaSessao } from './gerador';
import { COMANDO_FILTRO, COMANDO_HOOK, SCRIPT_FILTRO_CONTEUDO, SCRIPT_HOOK_CONTEUDO } from './claude-code';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DadosModelos } from './modelos';


/** Aspas simples de shell (o caminho vem do diretório base, mas pode ter espaços). */
function aspasShell(texto: string): string {
  return `'${texto.replace(/'/g, `'\\''`)}'`;
}

/** Troca os comandos dos hooks do Bayeux (que apontam para o .claude/hooks do projeto) por outros. */
function trocarComandosDosHooks(settings: Record<string, unknown>, trocas: Map<string, string>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(settings), (chave, valor: unknown) =>
    chave === 'command' && typeof valor === 'string' && trocas.has(valor) ? trocas.get(valor) : valor,
  ) as Record<string, unknown>;
}

/** Instruções para IA de cada projeto. As operações de um mesmo projeto rodam uma de cada vez. */
@Injectable()
export class InstrucoesService {
  private readonly filas = new Map<string, Promise<unknown>>();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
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

  /**
   * Muda fontes do projeto por fora da tela de instruções (ex.: itens da biblioteca, v0.7) na fila do projeto
   * e regenera os adaptadores se o projeto já foi gerado (como ao salvar uma fonte). `null` se nunca foi gerado.
   */
  aplicarFontes(id: string, alterar: (raiz: string) => Promise<string[]>): Promise<RelatorioGeracao | null> {
    return this.emFila(id, async () => {
      const gerador = this.gerador(id);
      const caminhos = await alterar(this.projeto(id).caminho);
      const relatorio = (await gerador.foiGerado()) ? await gerador.gerar() : null;
      return this.avisar(id, relatorio, caminhos);
    });
  }

  mudarGerarArquivos(id: string, ligado: boolean): Promise<RelatorioGeracao> {
    return this.emFila(id, async () => this.avisar(id, await this.gerador(id).mudarGerarArquivos(ligado)));
  }

  previaSemArquivos(id: string): Promise<PreviaSemArquivos> {
    return this.gerador(id).previaSemArquivos();
  }

  /**
   * Agentes e skills para as sessões do app quando o projeto não tem arquivos gerados: os agentes vão
   * pela opção `agents` e as skills por um plugin local em `<base>/projetos/<id>/plugin` (fora do
   * repositório). `null` quando o projeto tem os arquivos (o Claude Code os lê do projeto).
   */
  async paraSessao(
    id: string,
  ): Promise<{ agentes: Record<string, AgenteDaSessao>; plugin: string; settings: Record<string, unknown> } | null> {
    const gerador = this.gerador(id);
    if (await gerador.gerarArquivos()) return null;
    const { agentes, skills, settings } = await gerador.artefatosDaSessao();
    const plugin = join(this.opcoes.dirBase, 'projetos', id, 'plugin');
    await rm(plugin, { recursive: true, force: true });
    await mkdir(join(plugin, '.claude-plugin'), { recursive: true, mode: 0o700 });
    await writeFile(
      join(plugin, '.claude-plugin', 'plugin.json'),
      `${JSON.stringify({ name: 'bayeux-projeto', version: '0.0.0', description: 'Skills do projeto, passadas pelo Bayeux às sessões do app.' }, null, 2)}\n`,
    );
    for (const [relativo, conteudo] of skills) {
      const destino = join(plugin, ...relativo.split('/'));
      await mkdir(dirname(destino), { recursive: true });
      await writeFile(destino, conteudo);
    }
    // Os hooks do Bayeux rodam os scripts de dentro da pasta do plugin (o projeto não tem o .claude/hooks).
    const script = join(plugin, 'hooks', 'bayeux-arquivo-alterado.mjs');
    const filtro = join(plugin, 'hooks', 'bayeux-filtrar-saida.mjs');
    await mkdir(dirname(script), { recursive: true });
    await writeFile(script, SCRIPT_HOOK_CONTEUDO, { mode: 0o700 });
    await writeFile(filtro, SCRIPT_FILTRO_CONTEUDO, { mode: 0o700 });
    const trocas = new Map([
      [COMANDO_HOOK, `node ${aspasShell(script)}`],
      [COMANDO_FILTRO, `node ${aspasShell(filtro)}`],
    ]);
    return { agentes, plugin, settings: trocarComandosDosHooks(settings, trocas) };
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

  private projeto(id: string): LinhaProjeto {
    return buscarProjeto(this.banco, id);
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
