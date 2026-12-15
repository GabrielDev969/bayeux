import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  TipoNo,
  type Comparacao,
  type DadosProjetoMd,
  type FormularioProjeto,
  type ListaInstrucoes,
  type RelatorioGeracao,
  type ResultadoSalvar,
  type ConteudoArquivo,
  type PreviaAssumir,
  type PreviaSemArquivos,
} from '@bayeux/core';
import { count, eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../banco/banco';
import { estadoGrafo, nos, projetos } from '../banco/schema';
import { buscarProjeto, dadosDe, projetoQueGrava, type LinhaProjeto } from '../comum/projeto';
import type { DadosDoProjeto } from '../projetos/dados';
import { EventosService } from '../eventos/eventos.service';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { coletarContexto, type ContextoProjeto } from './contexto';
import { GeradorInstrucoes, type AgenteDaSessao } from './gerador';
import { COMANDO_FILTRO, COMANDO_HOOK, SCRIPT_FILTRO_CONTEUDO, SCRIPT_HOOK_CONTEUDO } from './claude-code';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DadosModelos, RepositorioContexto } from './modelos';

const MAX_COMANDOS_POR_REPOSITORIO = 6;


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
export class InstrucoesService implements OnModuleInit {
  private readonly filas = new Map<string, Promise<unknown>>();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
    private readonly eventos: EventosService,
    private readonly workspaces: WorkspacesService,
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
  aplicarFontes(id: string, alterar: (raiz: string, dados: DadosDoProjeto) => Promise<string[]>): Promise<RelatorioGeracao | null> {
    return this.emFila(id, async () => {
      const gerador = this.gerador(id);
      const caminhos = await alterar(this.projeto(id).caminho, dadosDe(this.banco, this.projeto(id)));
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
   * pela opção `agents` e as skills por um plugin local em `<base>/projetos/<id>/plugins/<hash>` (fora do
   * repositório). `null` quando o projeto tem os arquivos (o Claude Code os lê do projeto).
   * Workspace (v0.12): sempre pelo plugin. A sessão roda no worktree de um repositório, abaixo da raiz, e o
   * Claude Code não carrega o `.claude/` da raiz (settings, agentes, skills) de lá.
   */
  async paraSessao(
    id: string,
  ): Promise<{ agentes: Record<string, AgenteDaSessao>; plugin: string; settings: Record<string, unknown> } | null> {
    const gerador = this.gerador(id);
    if (this.projeto(id).tipo !== 'workspace' && (await gerador.gerarArquivos())) return null;
    const { agentes, skills, settings } = await gerador.artefatosDaSessao();
    // Os hooks do Bayeux rodam os scripts de dentro da pasta do plugin (o projeto não tem o .claude/hooks).
    const arquivos = new Map<string, Buffer | string>([
      [
        '.claude-plugin/plugin.json',
        `${JSON.stringify({ name: 'bayeux-projeto', version: '0.0.0', description: 'Skills do projeto, passadas pelo Bayeux às sessões do app.' }, null, 2)}\n`,
      ],
      ...skills,
      ['hooks/bayeux-arquivo-alterado.mjs', SCRIPT_HOOK_CONTEUDO],
      ['hooks/bayeux-filtrar-saida.mjs', SCRIPT_FILTRO_CONTEUDO],
    ]);
    const plugin = await this.gravarPlugin(join(this.opcoes.dirBase, 'projetos', id, 'plugins'), arquivos);
    const script = join(plugin, 'hooks', 'bayeux-arquivo-alterado.mjs');
    const filtro = join(plugin, 'hooks', 'bayeux-filtrar-saida.mjs');
    const trocas = new Map([
      [COMANDO_HOOK, `node ${aspasShell(script)}`],
      [COMANDO_FILTRO, `node ${aspasShell(filtro)}`],
    ]);
    return { agentes, plugin, settings: trocarComandosDosHooks(settings, trocas) };
  }

  /**
   * Pasta do plugin pelo conteúdo (`plugins/<hash>`): uma sessão rodando nunca vê os arquivos dela sumirem ou
   * ficarem pela metade quando outra sessão do projeto começa. Monta numa pasta temporária e renomeia de uma
   * vez; com o mesmo conteúdo, reaproveita a pasta. As versões antigas saem quando o daemon inicia (nada roda).
   */
  private async gravarPlugin(pai: string, arquivos: Map<string, Buffer | string>): Promise<string> {
    const hash = createHash('sha256');
    for (const [relativo, conteudo] of [...arquivos].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
      hash.update(`${relativo}\0${Buffer.byteLength(conteudo)}\0`).update(conteudo);
    const plugin = join(pai, hash.digest('hex').slice(0, 24));
    if (existsSync(plugin)) return plugin;
    await mkdir(pai, { recursive: true, mode: 0o700 });
    const temporaria = await mkdtemp(join(pai, '.novo-'));
    try {
      for (const [relativo, conteudo] of arquivos) {
        const destino = join(temporaria, ...relativo.split('/'));
        await mkdir(dirname(destino), { recursive: true });
        await writeFile(destino, conteudo, relativo.startsWith('hooks/') ? { mode: 0o700 } : {});
      }
      await rename(temporaria, plugin).catch((erro: unknown) => {
        // Outra sessão gravou a mesma versão ao mesmo tempo: vale a dela.
        if (!existsSync(plugin)) throw erro;
      });
    } finally {
      await rm(temporaria, { recursive: true, force: true });
    }
    return plugin;
  }

  /** Daemon iniciando: nenhuma sessão roda, então os plugins de sessão das vezes anteriores podem sair. */
  async onModuleInit(): Promise<void> {
    const raiz = join(this.opcoes.dirBase, 'projetos');
    const ids = await readdir(raiz).catch(() => [] as string[]);
    for (const id of ids) {
      await rm(join(raiz, id, 'plugins'), { recursive: true, force: true }).catch(() => undefined);
      // Pasta única das versões até a v0.12 (reescrita a cada sessão).
      await rm(join(raiz, id, 'plugin'), { recursive: true, force: true }).catch(() => undefined);
    }
  }

  trazerParaFonte(id: string, caminho: string): Promise<RelatorioGeracao> {
    return this.emFila(id, async () => this.avisar(id, await this.gerador(id).trazerParaFonte(caminho)));
  }

  previaAssumir(id: string, caminho: string): Promise<PreviaAssumir> {
    return this.gerador(id).previaAssumir(caminho);
  }

  assumir(id: string, caminho: string): Promise<RelatorioGeracao> {
    return this.emFila(id, async () => this.avisar(id, await this.gerador(id).assumir(caminho), [caminho]));
  }

  async lerProjetoMd(id: string): Promise<DadosProjetoMd> {
    const projeto = this.projeto(id);
    return { ...(await this.gerador(id).lerFormulario()), stack: (await this.contexto(projeto)).stack };
  }

  gravarProjetoMd(id: string, form: FormularioProjeto): Promise<DadosProjetoMd> {
    return this.emFila(id, async () => {
      await this.gerador(id).gravarFormulario(form);
      this.eventos.emitir({ tipo: 'instrucoes.atualizadas', projetoId: id, caminhos: [`${dadosDe(this.banco, this.projeto(id)).relativa}/projeto.md`] });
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

  /** Toda gravação passa por aqui: um repositório de workspace nunca recebe instruções (400). */
  private emFila<T>(id: string, tarefa: () => Promise<T>): Promise<T> {
    projetoQueGrava(this.banco, id);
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
    return new GeradorInstrucoes(projeto.caminho, dadosDe(this.banco, projeto), () => this.dados(projeto));
  }

  private async dados(projeto: typeof projetos.$inferSelect): Promise<DadosModelos> {
    const contexto = await this.contexto(projeto);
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
    const pasta = dadosDe(this.banco, projeto).relativa;
    const repositorios = projeto.tipo === 'workspace' ? await this.repositoriosDoWorkspace(projeto.id) : undefined;
    return { nome: projeto.nome, stack: contexto.stack, comandos: contexto.comandos, nosPorTipo, pasta, ...(repositorios ? { repositorios } : {}) };
  }

  /** O que o código diz do projeto. A pasta de um workspace não é um projeto: a stack e os comandos são dos repositórios. */
  private async contexto(projeto: LinhaProjeto): Promise<ContextoProjeto> {
    if (projeto.tipo === 'workspace') return { pacotes: [], stack: {}, comandos: [] };
    return coletarContexto(projeto.caminho);
  }

  /** Cada repositório do workspace com papel, stack e os comandos úteis dele (compacto: o `AGENTS.md` é lido a cada sessão). */
  private async repositoriosDoWorkspace(id: string): Promise<RepositorioContexto[]> {
    const lista: RepositorioContexto[] = [];
    for (const r of await this.workspaces.repositorios(id)) {
      const linha = this.banco.select({ caminho: projetos.caminho }).from(projetos).where(eq(projetos.id, r.projetoId)).get();
      const contexto = linha ? await coletarContexto(linha.caminho) : null;
      const stack = Object.keys(r.stack).length > 0 ? r.stack : (contexto?.stack ?? {});
      lista.push({ id: r.id, papel: r.papel, caminho: r.caminho, stack, comandos: (contexto?.comandos ?? []).slice(0, MAX_COMANDOS_POR_REPOSITORIO).map((c) => c.linha) });
    }
    return lista;
  }
}
