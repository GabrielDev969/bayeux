import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type BeforeApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import {
  ArquivoNo,
  ESTADO_INDEXACAO_INICIAL,
  PapelRepositorio,
  Simbolo,
  StatusIndexacao,
  TipoAresta,
  TipoNo,
  type Aresta,
  type EstadoIndexacao,
  type Evento,
  type Grafo,
  type No,
  type NoDetalhe,
  type ArvoreLocalWorkspace,
  type NoResumo,
  type NoResumoWorkspace,
  type RamoLocal,
} from '@bayeux/core';
import { caminhoDaNota, ehCandidato, indexar, lerNota, lerNotaDoProjeto, type CacheIndexacao, type EntradaCache } from '@bayeux/indexer';
import { and, eq, inArray } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import { z } from 'zod';
import { BANCO, type Banco } from '../banco/banco';
import { arestas, arquivosIndexados, estadoGrafo, nos, projetos } from '../banco/schema';
import { buscarProjeto, dadosDe, type LinhaProjeto } from '../comum/projeto';
import { EventosService } from '../eventos/eventos.service';
import { Observador } from './observador';
import { ResumosService } from './resumos.service';

export const MENSAGEM_GRAFO_WORKSPACE = 'O grafo do workspace é o de cada repositório.';

/** Intervalo mínimo entre eventos de progresso. */
const INTERVALO_PROGRESSO_MS = 250;
const LIMITE_BUSCA = 50;
/** Saltos no grafo para achar as rotas de API de uma tela (tela → serviço → rota). */
const PROFUNDIDADE_ROTAS = 3;

type LinhaNo = typeof nos.$inferSelect;
type LinhaAresta = typeof arestas.$inferSelect;

interface Fila {
  rodando: Promise<void> | null;
  pendente: { completo: boolean } | null;
}

/** Texto sem acentos e em minúsculas, para a busca. */
function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

function paraNo(linha: LinhaNo): No {
  return {
    id: linha.id,
    tipo: TipoNo.parse(linha.tipo),
    nome: linha.nome,
    arquivos: z.array(ArquivoNo).parse(JSON.parse(linha.arquivos)),
    simbolos: z.array(Simbolo).parse(JSON.parse(linha.simbolos)),
    hash: linha.hash,
    desatualizado: linha.desatualizado,
    atualizadoEm: linha.atualizadoEm,
  };
}

const paraResumo = (linha: Pick<LinhaNo, 'id' | 'tipo' | 'nome' | 'desatualizado'>): NoResumo => ({
  id: linha.id,
  tipo: TipoNo.parse(linha.tipo),
  nome: linha.nome,
  desatualizado: linha.desatualizado,
});

const paraAresta = (linha: LinhaAresta): Aresta => ({
  origem: linha.origem,
  destino: linha.destino,
  tipo: TipoAresta.parse(linha.tipo),
  evidencia: { arquivo: linha.evidenciaArquivo, linha: linha.evidenciaLinha },
});

/**
 * Indexa o grafo de cada projeto (uma indexação por vez por projeto, com no máximo uma na fila),
 * guarda nós e arestas no SQLite e mantém o grafo em dia observando a pasta do projeto.
 */
@Injectable()
export class GrafoService implements OnModuleInit, BeforeApplicationShutdown {
  private readonly logger = new Logger('Grafo');
  private readonly filas = new Map<string, Fila>();
  private readonly observador = new Observador(
    (projetoId, caminhos) => void this.aoMudarArquivos(projetoId, caminhos),
    (projetoId, erro) => this.logger.warn(`Observador do projeto ${projetoId} parou: ${erro.message}`),
  );
  private pararDeOuvir: (() => void) | null = null;
  private encerrando = false;

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly eventos: EventosService,
    private readonly resumos: ResumosService,
  ) {}

  onModuleInit(): void {
    // Indexações interrompidas por um encerramento anterior.
    this.banco
      .update(estadoGrafo)
      .set({ status: 'falhou', erro: 'A indexação foi interrompida.' })
      .where(eq(estadoGrafo.status, 'indexando'))
      .run();
    this.pararDeOuvir = this.eventos.ouvir((evento) => this.aoEvento(evento));
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.encerrando = true;
    this.pararDeOuvir?.();
    this.observador.desligarTodos();
    await Promise.all([...this.filas.keys()].map((id) => this.aguardar(id)));
  }

  estado(projetoId: string): EstadoIndexacao {
    const linha = this.banco.select().from(estadoGrafo).where(eq(estadoGrafo.projetoId, projetoId)).get();
    if (!linha) return ESTADO_INDEXACAO_INICIAL;
    return {
      status: StatusIndexacao.parse(linha.status),
      iniciadoEm: linha.iniciadoEm,
      concluidoEm: linha.concluidoEm,
      duracaoMs: linha.duracaoMs,
      totalArquivos: linha.totalArquivos,
      totalNos: linha.totalNos,
      totalArestas: linha.totalArestas,
      erro: linha.erro,
    };
  }

  obterGrafo(projetoId: string, tipos?: TipoNo[]): Grafo {
    this.projeto(projetoId);
    const filtro = tipos ? and(eq(nos.projetoId, projetoId), inArray(nos.tipo, tipos)) : eq(nos.projetoId, projetoId);
    const lista = this.banco
      .select({ id: nos.id, tipo: nos.tipo, nome: nos.nome, desatualizado: nos.desatualizado })
      .from(nos)
      .where(filtro)
      .orderBy(nos.id)
      .all()
      .map(paraResumo);
    const ids = new Set(lista.map((n) => n.id));
    const ligacoes = this.banco
      .select()
      .from(arestas)
      .where(eq(arestas.projetoId, projetoId))
      .all()
      .map(paraAresta)
      .filter((a) => ids.has(a.origem) && ids.has(a.destino));
    return { nos: lista, arestas: ligacoes, estado: this.estado(projetoId) };
  }

  async obterNo(projetoId: string, noId: string): Promise<NoDetalhe> {
    const projeto = this.projeto(projetoId);
    const linha = this.banco
      .select()
      .from(nos)
      .where(and(eq(nos.projetoId, projetoId), eq(nos.id, noId)))
      .get();
    if (!linha) throw new NotFoundException({ mensagem: 'Nó não encontrado.' });
    const no = paraNo(linha);

    const dados = dadosDe(this.banco, projeto);
    const relativo = `${dados.relativa}/grafo/${caminhoDaNota(no)}`;
    let nota: NoDetalhe['nota'] = null;
    // Sem seguir links simbólicos: a nota precisa estar mesmo dentro do projeto (num repositório de workspace,
    // dentro do workspace, a raiz a que `relativa` se refere).
    const base = dados.pasta.slice(0, dados.pasta.length - dados.relativa.length - 1);
    const texto = await lerNotaDoProjeto(base, relativo);
    if (texto !== null) {
      const lida = lerNota(texto);
      nota = { caminho: relativo, frontmatter: lida.frontmatter, corpo: lida.corpo };
    }
    const ligacoes = (coluna: typeof arestas.origem | typeof arestas.destino) =>
      this.banco
        .select()
        .from(arestas)
        .where(and(eq(arestas.projetoId, projetoId), eq(coluna, noId)))
        .all()
        .map(paraAresta);
    return { no, nota, saida: ligacoes(arestas.origem), entrada: ligacoes(arestas.destino) };
  }

  /**
   * Árvore do seletor "Onde" das tarefas: cada tela com os componentes dela (símbolos) e as
   * rotas de API alcançadas por arestas de saída (até `PROFUNDIDADE_ROTAS` saltos).
   */
  arvoreLocal(projetoId: string): RamoLocal[];
  /** No workspace (v0.12): a árvore de cada repositório, na ordem por papel. */
  arvoreLocal(projetoId: string, comoWorkspace: true): RamoLocal[] | ArvoreLocalWorkspace;
  arvoreLocal(projetoId: string, _comoWorkspace?: true): RamoLocal[] | ArvoreLocalWorkspace {
    if (this.projeto(projetoId).tipo === 'workspace') {
      return {
        repositorios: this.filhosDoWorkspace(projetoId).map((f) => {
          const disponivel = existsSync(f.caminho);
          return {
            repoId: f.repoId ?? '',
            projetoId: f.id,
            papel: PapelRepositorio.catch('outro').parse(f.papel),
            disponivel,
            arvore: disponivel ? this.arvoreLocal(f.id) : [],
          };
        }),
      };
    }
    const linhas = this.banco.select().from(nos).where(eq(nos.projetoId, projetoId)).all();
    const porId = new Map(linhas.map((l) => [l.id, l]));
    const saidas = new Map<string, string[]>();
    for (const a of this.banco.select().from(arestas).where(eq(arestas.projetoId, projetoId)).all()) {
      const lista = saidas.get(a.origem) ?? [];
      lista.push(a.destino);
      saidas.set(a.origem, lista);
    }
    return linhas
      .filter((l) => l.tipo === 'tela')
      .sort((a, b) => a.nome.localeCompare(b.nome))
      .map((tela) => {
        const rotas = new Map<string, NoResumo>();
        const vistos = new Set([tela.id]);
        let fronteira = [tela.id];
        for (let nivel = 0; nivel < PROFUNDIDADE_ROTAS && fronteira.length > 0; nivel++) {
          const proxima: string[] = [];
          for (const id of fronteira) {
            for (const destino of saidas.get(id) ?? []) {
              if (vistos.has(destino)) continue;
              vistos.add(destino);
              const no = porId.get(destino);
              if (!no) continue;
              if (no.tipo === 'rota-api') rotas.set(no.id, paraResumo(no));
              else proxima.push(destino);
            }
          }
          fronteira = proxima;
        }
        const componentes = paraNo(tela)
          .simbolos.filter((s) => s.tipo === 'componente')
          .map((s) => ({ nome: s.nome, arquivo: s.arquivo, linhas: s.linhas }));
        return {
          tela: paraResumo(tela),
          componentes,
          rotas: [...rotas.values()].sort((a, b) => a.nome.localeCompare(b.nome)),
        };
      });
  }

  /** Busca por nome ou id, sem diferenciar maiúsculas nem acentos. Começos de palavra vêm primeiro. */
  buscar(projetoId: string, termo: string): NoResumo[];
  /** No workspace (v0.12): procura em todos os repositórios (os sem pasta no disco ficam de fora). */
  buscar(projetoId: string, termo: string, comoWorkspace: true): NoResumo[] | NoResumoWorkspace[];
  buscar(projetoId: string, termo: string, _comoWorkspace?: true): NoResumo[] | NoResumoWorkspace[] {
    if (this.projeto(projetoId).tipo === 'workspace') {
      const todos = this.filhosDoWorkspace(projetoId)
        .filter((f) => existsSync(f.caminho))
        .flatMap((f) =>
          this.pesar(f.id, termo).map((e) => ({ ...e, no: { ...e.no, projetoId: f.id, repoId: f.repoId ?? '' } })),
        );
      return this.ordenar(todos);
    }
    return this.ordenar(this.pesar(projetoId, termo));
  }

  /** Repositórios do workspace por papel (infra → backend → frontend → outro), depois `ordem`. */
  private filhosDoWorkspace(wsId: string): LinhaProjeto[] {
    const posicao = (p: string | null) => {
      const i = PapelRepositorio.options.indexOf((p ?? 'outro') as PapelRepositorio);
      return i < 0 ? PapelRepositorio.options.length : i;
    };
    return this.banco
      .select()
      .from(projetos)
      .where(and(eq(projetos.workspaceId, wsId), eq(projetos.tipo, 'repositorio')))
      .all()
      .sort(
        (a, b) =>
          posicao(a.papel) - posicao(b.papel) ||
          (a.ordem ?? 0) - (b.ordem ?? 0) ||
          (a.repoId ?? '').localeCompare(b.repoId ?? ''),
      );
  }

  private ordenar<T extends NoResumo>(encontrados: { no: T; peso: number }[]): T[] {
    return encontrados
      .sort((a, b) => a.peso - b.peso || a.no.nome.length - b.no.nome.length || a.no.nome.localeCompare(b.no.nome))
      .slice(0, LIMITE_BUSCA)
      .map((e) => e.no);
  }

  private pesar(projetoId: string, termo: string): { no: NoResumo; peso: number }[] {
    const q = normalizar(termo);
    const encontrados: { no: NoResumo; peso: number }[] = [];
    for (const linha of this.banco
      .select({ id: nos.id, tipo: nos.tipo, nome: nos.nome, desatualizado: nos.desatualizado })
      .from(nos)
      .where(eq(nos.projetoId, projetoId))
      .all()) {
      const nome = normalizar(linha.nome);
      const id = normalizar(linha.id);
      const peso = nome === q ? 0 : nome.startsWith(q) ? 1 : nome.includes(q) ? 2 : id.includes(q) ? 3 : -1;
      if (peso >= 0) encontrados.push({ no: paraResumo(linha), peso });
    }
    return encontrados;
  }

  /** Coloca a indexação na fila. Devolve o estado já como `indexando`. */
  indexar(projetoId: string, completo = false): EstadoIndexacao {
    if (this.projeto(projetoId).tipo === 'workspace') throw new BadRequestException({ mensagem: MENSAGEM_GRAFO_WORKSPACE });
    const fila = this.filas.get(projetoId) ?? { rodando: null, pendente: null };
    this.filas.set(projetoId, fila);
    if (fila.rodando) {
      fila.pendente = { completo: (fila.pendente?.completo ?? false) || completo };
    } else {
      fila.rodando = this.rodar(projetoId, completo);
    }
    return { ...this.estado(projetoId), status: 'indexando' };
  }

  /** Espera a fila do projeto esvaziar (inclusive a indexação pendente). */
  async aguardar(projetoId: string): Promise<void> {
    for (let fila = this.filas.get(projetoId); fila?.rodando; fila = this.filas.get(projetoId)) await fila.rodando;
  }

  private async rodar(projetoId: string, completo: boolean): Promise<void> {
    try {
      await this.executar(projetoId, completo);
    } finally {
      const fila = this.filas.get(projetoId);
      if (fila) {
        const pendente = this.encerrando ? null : fila.pendente;
        fila.pendente = null;
        fila.rodando = pendente ? this.rodar(projetoId, pendente.completo) : null;
      }
    }
  }

  private async executar(projetoId: string, completo: boolean): Promise<void> {
    const projeto = this.banco.select().from(projetos).where(eq(projetos.id, projetoId)).get();
    // A raiz do workspace nunca é indexada nem observada: cada repositório tem o seu grafo.
    if (!projeto || projeto.tipo === 'workspace') return;
    const iniciadoEm = new Date().toISOString();
    this.salvarEstado(projetoId, { ...this.estado(projetoId), status: 'indexando', iniciadoEm, erro: null });
    this.eventos.emitir({ tipo: 'grafo.indexacao.iniciada', projetoId, completo });

    try {
      // Pasta fora do ar (disco desligado): falha sem tocar nos nós, que voltam a valer quando a pasta voltar.
      if (!existsSync(projeto.caminho)) throw new Error('A pasta não foi encontrada; ligue o disco ou ajuste o caminho.');
      const cache = this.carregarCache(projetoId, completo);
      let ultimo = 0;
      const resultado = await indexar(projeto.caminho, {
        destinoNotas: join(dadosDe(this.banco, projeto).pasta, 'grafo'),
        cache,
        // As notas regravadas mantêm o resumo escrito por IA se o código do nó não mudou.
        resumos: this.resumos.resumosPorNo(projetoId),
        aoProgresso: (processados, total) => {
          const agora = Date.now();
          if (processados !== total && agora - ultimo < INTERVALO_PROGRESSO_MS) return;
          ultimo = agora;
          this.eventos.emitir({ tipo: 'grafo.indexacao.progresso', projetoId, processados, total });
        },
      });
      // O projeto pode ter sido removido durante a indexação.
      if (!this.banco.select({ id: projetos.id }).from(projetos).where(eq(projetos.id, projetoId)).get()) return;

      const agora = new Date().toISOString();
      const mudaram = new Set([...resultado.alterados.criados, ...resultado.alterados.atualizados]);
      const estado: EstadoIndexacao = {
        status: 'pronto',
        iniciadoEm,
        concluidoEm: agora,
        duracaoMs: resultado.duracaoMs,
        totalArquivos: resultado.totalArquivos,
        totalNos: resultado.nos.length,
        totalArestas: resultado.arestas.length,
        erro: null,
      };

      this.banco.transaction((tx) => {
        // Cache de análise por arquivo.
        if (completo) tx.delete(arquivosIndexados).where(eq(arquivosIndexados.projetoId, projetoId)).run();
        for (const caminho of resultado.arquivosRemovidos) {
          tx.delete(arquivosIndexados)
            .where(and(eq(arquivosIndexados.projetoId, projetoId), eq(arquivosIndexados.caminho, caminho)))
            .run();
        }
        for (const caminho of resultado.arquivosAnalisados) {
          const { hash, tamanho, mtimeMs, ...dados } = resultado.cache.arquivos.get(caminho)!;
          const linha = { projetoId, caminho, hash, tamanho, mtimeMs, dados: JSON.stringify(dados) };
          tx.insert(arquivosIndexados)
            .values(linha)
            .onConflictDoUpdate({ target: [arquivosIndexados.projetoId, arquivosIndexados.caminho], set: linha })
            .run();
        }

        // Nós: só os que mudaram são regravados; os demais só perdem a marca de desatualizado.
        if (resultado.alterados.removidos.length > 0) {
          tx.delete(nos)
            .where(and(eq(nos.projetoId, projetoId), inArray(nos.id, resultado.alterados.removidos)))
            .run();
        }
        for (const no of resultado.nos) {
          if (!mudaram.has(no.id)) continue;
          const linha = {
            projetoId,
            id: no.id,
            tipo: no.tipo,
            nome: no.nome,
            arquivos: JSON.stringify(no.arquivos),
            simbolos: JSON.stringify(no.simbolos),
            hash: no.hash,
            desatualizado: false,
            atualizado: no.atualizado,
            atualizadoEm: agora,
          };
          tx.insert(nos).values(linha).onConflictDoUpdate({ target: [nos.projetoId, nos.id], set: linha }).run();
        }
        tx.update(nos)
          .set({ desatualizado: false })
          .where(and(eq(nos.projetoId, projetoId), eq(nos.desatualizado, true)))
          .run();

        // Arestas: regravadas por inteiro (são poucas e baratas).
        tx.delete(arestas).where(eq(arestas.projetoId, projetoId)).run();
        for (let i = 0; i < resultado.arestas.length; i += 200) {
          const lote = resultado.arestas.slice(i, i + 200).map((a) => ({
            projetoId,
            origem: a.origem,
            destino: a.destino,
            tipo: a.tipo,
            evidenciaArquivo: a.evidencia.arquivo,
            evidenciaLinha: a.evidencia.linha,
          }));
          tx.insert(arestas).values(lote).run();
        }
        this.salvarEstado(projetoId, estado, tx);
      });

      this.eventos.emitir({ tipo: 'grafo.indexacao.concluida', projetoId, estado, alterados: resultado.alterados });
      const { criados, atualizados, removidos } = resultado.alterados;
      if (criados.length + atualizados.length + removidos.length > 0) {
        this.eventos.emitir({ tipo: 'grafo.nos.atualizados', projetoId, alterados: resultado.alterados });
      }
      if (!this.encerrando) this.observador.ligar(projetoId, projeto.caminho);
    } catch (erro) {
      const mensagem = erro instanceof Error ? erro.message : String(erro);
      this.logger.error(`Indexação do projeto ${projetoId} falhou: ${mensagem}`);
      if (!this.banco.select({ id: projetos.id }).from(projetos).where(eq(projetos.id, projetoId)).get()) return;
      this.salvarEstado(projetoId, { ...this.estado(projetoId), status: 'falhou', erro: mensagem });
      this.eventos.emitir({ tipo: 'grafo.indexacao.falhou', projetoId, mensagem });
    }
  }

  /** Reconstrói o cache do indexador a partir do banco. `completo` descarta a análise por arquivo. */
  private carregarCache(projetoId: string, completo: boolean): CacheIndexacao {
    const arquivos = new Map<string, EntradaCache>();
    if (!completo) {
      for (const linha of this.banco.select().from(arquivosIndexados).where(eq(arquivosIndexados.projetoId, projetoId)).all()) {
        const dados = JSON.parse(linha.dados) as Omit<EntradaCache, 'hash' | 'tamanho' | 'mtimeMs'>;
        arquivos.set(linha.caminho, { ...dados, hash: linha.hash, tamanho: linha.tamanho, mtimeMs: linha.mtimeMs });
      }
    }
    const estados = new Map(
      this.banco
        .select({ id: nos.id, hash: nos.hash, atualizado: nos.atualizado, tipo: nos.tipo })
        .from(nos)
        .where(eq(nos.projetoId, projetoId))
        .all()
        .map((n) => [n.id, { hash: n.hash, atualizado: n.atualizado, tipo: TipoNo.parse(n.tipo) }]),
    );
    return { arquivos, nos: estados };
  }

  private salvarEstado(projetoId: string, estado: EstadoIndexacao, banco: Pick<Banco, 'insert'> = this.banco): void {
    const linha = { projetoId, ...estado };
    banco.insert(estadoGrafo).values(linha).onConflictDoUpdate({ target: estadoGrafo.projetoId, set: linha }).run();
  }

  /**
   * Aviso do hook `PostToolUse` do Claude Code: caminhos absolutos de arquivos editados.
   * Repassa a cada projeto indexado que contém o arquivo. Devolve quantos projetos foram avisados.
   */
  async arquivosAlterados(caminhos: string[]): Promise<number> {
    const reais = await Promise.all(
      caminhos.map(async (c) => {
        try {
          return await realpath(c);
        } catch {
          // Arquivo apagado: resolve a pasta, que ainda existe.
          return join(await realpath(dirname(c)).catch(() => dirname(c)), basename(c));
        }
      }),
    );
    let avisados = 0;
    for (const projeto of this.banco.select({ id: projetos.id, caminho: projetos.caminho, tipo: projetos.tipo }).from(projetos).all()) {
      if (projeto.tipo === 'workspace' || this.estado(projeto.id).status === 'nunca') continue;
      const relativos = reais
        .filter((c) => c.startsWith(projeto.caminho + sep))
        .map((c) => relative(projeto.caminho, c).split(sep).join('/'))
        .filter(ehCandidato);
      if (relativos.length === 0) continue;
      avisados++;
      void this.aoMudarArquivos(projeto.id, relativos);
    }
    return avisados;
  }

  /**
   * Arquivos mudaram no disco: marca os nós deles e agenda a reindexação.
   * Ignora avisos de arquivos iguais ao que já foi indexado (mesmo tamanho e mtime): no macOS,
   * o FSEvents repete os eventos recentes da pasta quando o observador é ligado.
   */
  private async aoMudarArquivos(projetoId: string, caminhos: string[]): Promise<void> {
    if (this.encerrando) return;
    const projeto = this.banco.select({ caminho: projetos.caminho }).from(projetos).where(eq(projetos.id, projetoId)).get();
    if (!projeto) return;
    // Dependências podem ter mudado: os pacotes de docs do projeto são conferidos de novo (v0.8).
    if (caminhos.some((c) => c === 'package.json' || c.endsWith('/package.json'))) this.eventos.emitir({ tipo: 'projeto.docs', projetoId });
    const indexados = new Map(
      this.banco
        .select({ caminho: arquivosIndexados.caminho, tamanho: arquivosIndexados.tamanho, mtimeMs: arquivosIndexados.mtimeMs })
        .from(arquivosIndexados)
        .where(eq(arquivosIndexados.projetoId, projetoId))
        .all()
        .map((l) => [l.caminho, l]),
    );
    const mudaram: string[] = [];
    for (const caminho of caminhos) {
      const info = await stat(join(projeto.caminho, caminho)).catch(() => null);
      const antes = indexados.get(caminho);
      const igual = info ? antes !== undefined && antes.tamanho === info.size && antes.mtimeMs === info.mtimeMs : antes === undefined;
      if (!igual) mudaram.push(caminho);
    }
    if (mudaram.length === 0 || this.encerrando) return;
    const alvo = new Set(mudaram);
    const ids = this.banco
      .select({ id: nos.id, arquivos: nos.arquivos })
      .from(nos)
      .where(eq(nos.projetoId, projetoId))
      .all()
      .filter((n) => (JSON.parse(n.arquivos) as ArquivoNo[]).some((a) => alvo.has(a.caminho)))
      .map((n) => n.id);
    if (ids.length > 0) {
      this.banco
        .update(nos)
        .set({ desatualizado: true })
        .where(and(eq(nos.projetoId, projetoId), inArray(nos.id, ids)))
        .run();
      this.eventos.emitir({ tipo: 'grafo.nos.desatualizados', projetoId, ids });
    }
    try {
      this.indexar(projetoId);
    } catch {
      // Projeto removido no meio do caminho.
    }
  }

  private aoEvento(evento: Evento): void {
    if (this.encerrando) return;
    if (evento.tipo === 'projeto.aberto' || evento.tipo === 'projeto.atualizado') {
      // Só projetos já indexados: pega as mudanças feitas com o app fechado e volta a observar.
      const linha = this.banco.select({ tipo: projetos.tipo }).from(projetos).where(eq(projetos.id, evento.projeto.id)).get();
      if (linha && linha.tipo !== 'workspace' && this.estado(evento.projeto.id).status !== 'nunca') this.indexar(evento.projeto.id);
    } else if (evento.tipo === 'projeto.removido') {
      this.observador.desligar(evento.id);
      const fila = this.filas.get(evento.id);
      if (fila) fila.pendente = null;
    }
  }

  private projeto(id: string): LinhaProjeto {
    return buscarProjeto(this.banco, id);
  }
}
