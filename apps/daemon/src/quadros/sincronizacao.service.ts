import { Inject, Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { CampoTarefaBoard, type CampoBoard, type EditarCamposTarefa, type QuadroBoard } from '@bayeux/core';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { BANCO, type Banco } from '../banco/banco';
import { quadros, tarefas, tarefasColunas, tarefasIssues } from '../banco/schema';
import { FilaPorChave } from '../comum/fila';
import { EventosService } from '../eventos/eventos.service';
import type { ClienteGithub, ItemProject } from '../git/github/cliente';
import { GithubService } from '../git/github.service';
import { TarefasService } from '../tarefas/tarefas.service';
import { BoardService } from './board.service';
import { camposDoItem } from './campos-do-item';
import { colunaDoStatus, destinoDaEscrita, escreverCampoDoItem, gravarValores, lerValores, statusDaColuna, type ChaveIssue, type Valores } from './escrita';
import { QuadrosService } from './quadros.service';

type LinhaIssue = typeof tarefasIssues.$inferSelect;
type CampoDaTarefa = CampoTarefaBoard;

/** Esperas entre as novas tentativas de escrever no board, em unidades de `BAYEUX_BOARD_ESPERA_MS` (1 s). */
const ESPERAS = [1, 5, 30];
/** Chave em `valores` com os labels da issue vistos por último (labels são da issue, não do Project). */
const CHAVE_LABELS = '__labels';

/** Um campo a escrever no item: o Status (coluna) ou um campo da tarefa pela correspondência. */
interface Alvo {
  campo: CampoBoard;
  valor: string | number | null;
  de: 'coluna' | CampoDaTarefa;
}

const chaveDe = (l: Pick<LinhaIssue, 'tarefaId' | 'repo' | 'numero'>): ChaveIssue => ({ tarefaId: l.tarefaId, repo: l.repo, numero: l.numero });
const textoDe = (v: string | number | null) => (v === null ? null : String(v));
const rotulosDe = (item: ItemProject) => JSON.stringify([...item.issue.rotulos].sort());

/**
 * Board nos dois sentidos (v0.13, desenho §6). Saída: mudança de coluna ou de campo feita no Bayeux (usuário,
 * orquestração ou agente) vai ao item do Project de cada issue ligada, na fila da tarefa. Entrada: polling das
 * issues ligadas; o que mudou no board muda a coluna e os campos da tarefa, nunca o estado interno. A mudança
 * mais recente vale; `valores` guarda o último valor lido ou escrito, para não haver eco.
 */
@Injectable()
export class SincronizacaoBoardService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Board');
  private readonly fila = new FilaPorChave();
  private pendentes: Promise<unknown>[] = [];
  private temporizador: NodeJS.Timeout | null = null;
  private rodando: Promise<number> | null = null;
  private parado = false;
  private pararDeOuvir: (() => void) | null = null;

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly eventos: EventosService,
    private readonly github: GithubService,
    private readonly quadros: QuadrosService,
    private readonly board: BoardService,
    private readonly tarefas: TarefasService,
  ) {}

  onModuleInit(): void {
    this.pararDeOuvir = this.eventos.ouvir((e) => {
      if (e.tipo !== 'tarefa.coluna' && e.tipo !== 'tarefa.campos') return;
      // O que veio do board não volta para ele (sem eco).
      if (e.origem === 'board') return;
      const em = new Date().toISOString();
      const envio = this.fila
        .rodar(e.tarefaId, () => (e.tipo === 'tarefa.coluna' ? this.escreverColuna(e.projetoId, e.tarefaId, e.quadroId, em) : this.escreverCampos(e.projetoId, e.tarefaId, e.campos, em)))
        .catch((erro: unknown) => this.logger.warn(`Board da tarefa: ${(erro as Error).message}`));
      this.pendentes.push(envio);
    });
    const intervalo = Number(process.env.BAYEUX_BOARD_INTERVALO_MS ?? 60_000);
    if (!Number.isFinite(intervalo) || intervalo <= 0) return;
    this.temporizador = setInterval(() => void this.verificar().catch((erro: unknown) => this.logger.warn(`Polling do board: ${(erro as Error).message}`)), intervalo);
    this.temporizador.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    this.parado = true;
    this.pararDeOuvir?.();
    if (this.temporizador) clearInterval(this.temporizador);
    await this.rodando?.catch(() => undefined);
    await this.aguardar();
  }

  /** Para os testes esperarem as escritas no board. */
  async aguardar(): Promise<void> {
    while (this.pendentes.length) await Promise.allSettled(this.pendentes.splice(0));
  }

  // ── Board → Bayeux ──────────────────────────────────────────────────────────

  /** Uma volta do polling (a tela chama ao focar a janela); voltas não se sobrepõem. Devolve as tarefas mudadas. */
  verificar(projetoId?: string): Promise<number> {
    if (this.rodando) return this.rodando;
    this.rodando = this.volta(projetoId).finally(() => (this.rodando = null));
    return this.rodando;
  }

  private async volta(projetoId?: string): Promise<number> {
    if (!(await this.github.token())) return 0;
    const dono = projetoId ? this.quadros.dono(projetoId) : null;
    const doGithub = this.banco
      .select({ id: quadros.id, projetoId: quadros.projetoId })
      .from(quadros)
      .where(dono ? and(eq(quadros.tipo, 'github'), eq(quadros.projetoId, dono)) : eq(quadros.tipo, 'github'))
      .all();
    if (!doGithub.length) return 0;
    const ligadas = this.banco
      .select()
      .from(tarefasIssues)
      .where(and(inArray(tarefasIssues.quadroId, doGithub.map((q) => q.id)), isNotNull(tarefasIssues.itemId)))
      .all();
    if (!ligadas.length) return 0;
    const cliente = await this.github.cliente();
    const lidoEm = new Date().toISOString();
    const { itens } = await cliente.itensPorIds([...new Set(ligadas.map((l) => l.itemId!))]);
    const porItem = new Map(itens.map((i) => [i.itemId, i]));
    const grupos = new Map<string, { tarefaId: string; quadroId: string; dono: string }>();
    for (const l of ligadas) {
      const q = doGithub.find((x) => x.id === l.quadroId)!;
      grupos.set(`${l.tarefaId}|${q.id}`, { tarefaId: l.tarefaId, quadroId: q.id, dono: q.projetoId });
    }
    let mudadas = 0;
    for (const g of grupos.values()) {
      if (this.parado) break;
      const mudou = await this.fila
        .rodar(g.tarefaId, async () => this.aplicarDoBoard(g.dono, g.tarefaId, this.quadros.obterQuadro(g.dono, g.quadroId), porItem, lidoEm))
        .catch((erro: unknown) => {
          this.logger.warn(`Board → tarefa ${g.tarefaId}: ${(erro as Error).message}`);
          return false;
        });
      if (mudou) mudadas++;
    }
    return mudadas;
  }

  /**
   * O que mudou no board desde a última leitura entra na tarefa, com origem `board` (sem eco e sem mexer no
   * estado interno: nada inicia, aprova, entrega ou faz push). Várias issues: a coluna da tarefa é a do Status
   * mudado mais recentemente, e cada issue guarda a sua. Um valor que o Bayeux escreveu depois de `lidoEm` é
   * mais novo que a leitura e fica.
   */
  private aplicarDoBoard(dono: string, tarefaId: string, quadro: QuadroBoard, porItem: Map<string, ItemProject>, lidoEm: string): boolean {
    const ctx = this.board.contextoDoQuadro(quadro);
    const { campoStatus } = destinoDaEscrita(this.banco, quadro);
    const linhas = this.linhasNoQuadro(tarefaId, quadro.id).filter((l) => porItem.has(l.itemId!));
    if (!linhas.length) return false;
    const campoDaTarefa = new Map(Object.entries(quadro.correspondencia).map(([k, id]) => [id, k as CampoDaTarefa]));
    let coluna: { id: string; em: string; por: string | null } | null = null;
    const campos: EditarCamposTarefa = {};
    const nomes = new Set<string>();
    let doBoard = false;
    let labels = false;
    let por: string | null = null;
    for (const l of linhas) {
      const item = porItem.get(l.itemId!)!;
      const guardados = JSON.parse(l.valores) as Valores;
      const escritoDepois = (id: string) => (guardados[id]?.atualizadoEm ?? '') > lidoEm;
      const novos: Valores = { ...item.valores, [CHAVE_LABELS]: { valor: rotulosDe(item), atualizadoEm: '' } };
      for (const id of Object.keys(guardados).filter(escritoDepois)) novos[id] = guardados[id]!;
      const ids = new Set([...Object.keys(item.valores), ...Object.keys(guardados)].filter((k) => k !== CHAVE_LABELS && !escritoDepois(k)));
      const mudados = [...ids].filter((id) => (item.valores[id]?.valor ?? null) !== (guardados[id]?.valor ?? null));
      const base = guardados[CHAVE_LABELS]?.valor;
      if (base !== undefined && !escritoDepois(CHAVE_LABELS) && base !== rotulosDe(item)) {
        labels = true;
        nomes.add('labels');
      }
      if (mudados.length) por ??= item.atualizadoPor;
      for (const id of mudados) {
        if (id === ctx.statusId) {
          const c = colunaDoStatus(quadro, campoStatus, item.valores[id]?.valor ?? null);
          const em = item.valores[id]?.atualizadoEm ?? '';
          if (c && (!coluna || em > coluna.em)) coluna = { id: c.id, em, por: item.atualizadoPor };
          continue;
        }
        const campo = campoDaTarefa.get(id);
        if (!campo) {
          doBoard = true;
          continue;
        }
        const lido = camposDoItem(ctx, item, []).campos;
        if (campo === 'pontos') {
          this.banco.update(tarefasIssues).set({ pontos: lido.pontos }).where(this.daLinha(l)).run();
          // Pontos são por repositório: o da tarefa só segue o board quando ela tem uma issue só.
          if (linhas.length > 1) continue;
        }
        (campos as Record<string, unknown>)[campo] = lido[campo];
        nomes.add(campo);
      }
      gravarValores(this.banco, chaveDe(l), novos);
    }
    if (coluna) {
      this.quadros.mover(dono, tarefaId, { quadroId: quadro.id, colunaId: coluna.id }, 'board');
      this.colunasPorIssue(linhas, quadro, campoStatus, porItem);
    }
    if (Object.keys(campos).length) this.tarefas.editarCampos(dono, tarefaId, campos, 'board');
    if (labels) {
      const todos = [...new Set(linhas.flatMap((l) => porItem.get(l.itemId!)!.issue.rotulos))].slice(0, 30);
      this.tarefas.editarCampos(dono, tarefaId, { labels: todos }, 'board');
    }
    if (doBoard) {
      const prim = linhas.find((l) => l.papel === 'raiz') ?? linhas[0]!;
      this.board.gravarCamposDoBoard(tarefaId, camposDoItem(ctx, porItem.get(prim.itemId!)!, []).camposDoBoard);
      nomes.add('camposDoBoard');
    }
    if (!coluna && !nomes.size) return false;
    this.eventos.emitir({
      tipo: 'tarefa.board',
      projetoId: dono,
      tarefaId,
      quadroId: quadro.id,
      colunaId: coluna?.id ?? null,
      campos: [...(coluna ? ['coluna'] : []), ...nomes],
      por: coluna?.por ?? por,
      conflito: null,
    });
    if (doBoard && !coluna && !Object.keys(campos).length && !labels) this.atualizada(dono, tarefaId);
    return true;
  }

  // ── Bayeux → board ──────────────────────────────────────────────────────────

  private async escreverColuna(projetoId: string, tarefaId: string, quadroId: string, em: string): Promise<void> {
    const dono = this.quadros.dono(projetoId);
    const quadro = this.quadroQueEscreve(dono, quadroId);
    if (!quadro) return;
    const atual = this.banco.select().from(tarefasColunas).where(and(eq(tarefasColunas.tarefaId, tarefaId), eq(tarefasColunas.quadroId, quadro.id))).get();
    const coluna = quadro.colunas.find((c) => c.id === atual?.colunaId);
    const { campoStatus } = destinoDaEscrita(this.banco, quadro);
    if (!coluna || !campoStatus) return;
    await this.escrever(dono, tarefaId, quadro, [{ campo: campoStatus, valor: statusDaColuna(campoStatus, coluna), de: 'coluna' }], false, em);
  }

  private async escreverCampos(projetoId: string, tarefaId: string, mudados: (CampoDaTarefa | 'labels')[], em: string): Promise<void> {
    const dono = this.quadros.dono(projetoId);
    const tarefa = this.tarefas.obter(dono, tarefaId).tarefa;
    for (const q of await this.quadros.quadros(dono)) {
      const quadro = q.tipo === 'github' ? this.quadroQueEscreve(dono, q.id) : null;
      if (!quadro) continue;
      const linhas = this.linhasNoQuadro(tarefaId, quadro.id);
      const alvos = mudados.flatMap((de): Alvo[] => {
        if (de === 'labels') return [];
        const campo = quadro.campos.find((c) => c.id === quadro.correspondencia[de]);
        // Pontos são por repositório: só vão ao board da tarefa com uma issue só.
        if (!campo || (de === 'pontos' && linhas.length > 1)) return [];
        return [{ campo, valor: tarefa.campos[de], de }];
      });
      await this.escrever(dono, tarefaId, quadro, alvos, mudados.includes('labels') ? tarefa.campos.labels : false, em);
    }
  }

  /**
   * Escreve os campos em cada issue ligada da tarefa no quadro. Se o board mudou o campo desde a última leitura
   * e depois da mudança do Bayeux, fica a do board (aplicada com origem `board`); senão, o Bayeux escreve. Os
   * dois casos avisam na tarefa. Erro depois das novas tentativas: aviso "Não consegui atualizar o board".
   */
  private async escrever(dono: string, tarefaId: string, quadro: QuadroBoard, alvos: Alvo[], labels: string[] | false, em: string): Promise<void> {
    const linhas = this.linhasNoQuadro(tarefaId, quadro.id);
    if (!linhas.length || (!alvos.length && labels === false)) return;
    const { projectId, campoStatus } = destinoDaEscrita(this.banco, quadro);
    if (!projectId) return;
    try {
      const cliente = await this.github.cliente();
      const { itens } = await this.tentar(() => cliente.itensPorIds(linhas.map((l) => l.itemId!)));
      const porItem = new Map(itens.map((i) => [i.itemId, i]));
      const lidas = linhas.flatMap((l) => {
        const item = porItem.get(l.itemId!);
        return item ? [{ l, item }] : [];
      });
      for (const alvo of alvos) {
        const quer = textoDe(alvo.valor);
        const estados = lidas.map(({ l, item }) => ({
          l,
          item,
          guardado: lerValores(this.banco, chaveDe(l))[alvo.campo.id]?.valor ?? null,
          noBoard: item.valores[alvo.campo.id]?.valor ?? null,
          boardEm: item.valores[alvo.campo.id]?.atualizadoEm ?? '',
        }));
        // Alguém mexeu no board desde a última leitura (e não para o mesmo valor do Bayeux).
        const mexidos = estados.filter((x) => x.noBoard !== x.guardado && x.noBoard !== quer);
        const maisNovo = mexidos.filter((x) => x.boardEm > em).sort((a, b) => b.boardEm.localeCompare(a.boardEm))[0];
        if (maisNovo) {
          this.ficarComOBoard(dono, tarefaId, quadro, campoStatus, alvo, maisNovo.item, estados);
          continue;
        }
        for (const x of estados) {
          if (x.noBoard === quer) {
            this.guardar(x.l, alvo.campo.id, x.item.valores[alvo.campo.id] ?? { valor: null, atualizadoEm: '' });
            continue;
          }
          await this.tentar(() => escreverCampoDoItem({ banco: this.banco, cliente, projectId, itemId: x.item.itemId, chave: chaveDe(x.l), campo: alvo.campo, valor: alvo.valor }));
        }
        if (alvo.de === 'coluna') this.banco.update(tarefasIssues).set({ colunaId: this.colunaDaTarefa(tarefaId, quadro.id) }).where(and(eq(tarefasIssues.tarefaId, tarefaId), eq(tarefasIssues.quadroId, quadro.id))).run();
        if (alvo.de === 'pontos' && estados.length === 1) this.banco.update(tarefasIssues).set({ pontos: alvo.valor === null ? null : Number(alvo.valor) }).where(this.daLinha(estados[0]!.l)).run();
        if (mexidos.length) this.avisar(dono, tarefaId, `O board mudou também; ficou ${quer ?? 'vazio'}.`);
      }
      if (labels !== false) await this.escreverLabels(cliente, lidas, labels);
    } catch (erro) {
      const mensagem = erro instanceof Error ? erro.message : String(erro);
      this.logger.warn(`Não consegui atualizar o board da tarefa ${tarefaId}: ${mensagem}`);
      this.avisar(dono, tarefaId, `Não consegui atualizar o board: ${mensagem}`);
    }
  }

  /** O board ganhou o conflito: o valor dele entra na tarefa (origem `board`) e fica guardado em cada issue. */
  private ficarComOBoard(
    dono: string,
    tarefaId: string,
    quadro: QuadroBoard,
    campoStatus: CampoBoard | undefined,
    alvo: Alvo,
    item: ItemProject,
    estados: { l: LinhaIssue; item: ItemProject }[],
  ): void {
    const valor = item.valores[alvo.campo.id]?.valor ?? null;
    for (const x of estados) this.guardar(x.l, alvo.campo.id, x.item.valores[alvo.campo.id] ?? { valor: null, atualizadoEm: '' });
    let colunaId: string | null = null;
    if (alvo.de === 'coluna') {
      const coluna = colunaDoStatus(quadro, campoStatus, valor);
      if (coluna) {
        colunaId = coluna.id;
        this.quadros.mover(dono, tarefaId, { quadroId: quadro.id, colunaId: coluna.id }, 'board');
        this.colunasPorIssue(estados.map((x) => x.l), quadro, campoStatus, new Map(estados.map((x) => [x.item.itemId, x.item])));
      }
    } else {
      const lido = camposDoItem(this.board.contextoDoQuadro(quadro), item, []).campos;
      this.tarefas.editarCampos(dono, tarefaId, { [alvo.de]: lido[alvo.de] }, 'board');
    }
    const aviso = `O board mudou também; ficou ${valor ?? 'vazio'}.`;
    this.avisar(dono, tarefaId, aviso);
    this.eventos.emitir({ tipo: 'tarefa.board', projetoId: dono, tarefaId, quadroId: quadro.id, colunaId, campos: [alvo.de], por: alvo.de === 'coluna' ? item.atualizadoPor : null, conflito: aviso });
  }

  /**
   * Labels vão à issue (não ao Project): entram as da tarefa que o repositório tem (o Bayeux não cria label) e
   * saem as que a tarefa tirou desde a última leitura. Labels que o Bayeux nunca viu na tarefa ficam.
   */
  private async escreverLabels(cliente: ClienteGithub, lidas: { l: LinhaIssue; item: ItemProject }[], labels: string[]): Promise<void> {
    const doRepo = new Map<string, Set<string>>();
    for (const { l, item } of lidas) {
      const repo = item.issue.repo;
      if (!doRepo.has(repo)) doRepo.set(repo, new Set((await this.tentar(() => cliente.labelsDoRepo(repo))).map((x) => x.nome.toLowerCase())));
      const existem = doRepo.get(repo)!;
      const naIssue = new Set(item.issue.rotulos.map((x) => x.toLowerCase()));
      const quer = new Set(labels.map((x) => x.toLowerCase()));
      const base = lerValores(this.banco, chaveDe(l))[CHAVE_LABELS]?.valor;
      const vistas: string[] = base ? (JSON.parse(base) as string[]) : [];
      const entrar = labels.filter((x) => !naIssue.has(x.toLowerCase()) && existem.has(x.toLowerCase()));
      const sair = item.issue.rotulos.filter((x) => !quer.has(x.toLowerCase()) && vistas.some((v) => v.toLowerCase() === x.toLowerCase()));
      if (entrar.length) await this.tentar(() => cliente.adicionarLabels(repo, item.issue.numero, entrar));
      for (const x of sair) await this.tentar(() => cliente.removerLabel(repo, item.issue.numero, x));
      const final = [...item.issue.rotulos.filter((x) => !sair.includes(x)), ...entrar].sort();
      this.guardar(l, CHAVE_LABELS, { valor: JSON.stringify(final), atualizadoEm: new Date().toISOString() });
    }
  }

  // ── Internos ────────────────────────────────────────────────────────────────

  /** O quadro do GitHub, só se o Bayeux pode escrever nele (configurado e com permissão). */
  private quadroQueEscreve(dono: string, quadroId: string): QuadroBoard | null {
    const quadro = this.quadros.obterQuadro(dono, quadroId);
    return quadro.tipo === 'github' && this.board.podeEscrever(quadro) ? quadro : null;
  }

  /** Issues da tarefa que são itens do quadro (só elas recebem escrita). */
  private linhasNoQuadro(tarefaId: string, quadroId: string): LinhaIssue[] {
    return this.banco
      .select()
      .from(tarefasIssues)
      .where(and(eq(tarefasIssues.tarefaId, tarefaId), eq(tarefasIssues.quadroId, quadroId), isNotNull(tarefasIssues.itemId)))
      .all();
  }

  private colunaDaTarefa(tarefaId: string, quadroId: string): string | null {
    return this.banco.select({ c: tarefasColunas.colunaId }).from(tarefasColunas).where(and(eq(tarefasColunas.tarefaId, tarefaId), eq(tarefasColunas.quadroId, quadroId))).get()?.c ?? null;
  }

  /** Cada issue guarda a coluna do próprio Status (o `mover` põe a da tarefa em todas). */
  private colunasPorIssue(linhas: LinhaIssue[], quadro: QuadroBoard, campoStatus: CampoBoard | undefined, porItem: Map<string, ItemProject>): void {
    for (const l of linhas) {
      const item = porItem.get(l.itemId!);
      const c = item && campoStatus ? colunaDoStatus(quadro, campoStatus, item.valores[campoStatus.id]?.valor ?? null) : null;
      if (c) this.banco.update(tarefasIssues).set({ colunaId: c.id }).where(this.daLinha(l)).run();
    }
  }

  private guardar(l: LinhaIssue, campoId: string, valor: Valores[string]): void {
    const valores = lerValores(this.banco, chaveDe(l));
    valores[campoId] = valor;
    gravarValores(this.banco, chaveDe(l), valores);
  }

  private daLinha(l: Pick<LinhaIssue, 'tarefaId' | 'repo' | 'numero'>) {
    return and(eq(tarefasIssues.tarefaId, l.tarefaId), eq(tarefasIssues.repo, l.repo), eq(tarefasIssues.numero, l.numero));
  }

  private avisar(dono: string, tarefaId: string, texto: string): void {
    this.banco.update(tarefas).set({ avisoBoard: texto }).where(eq(tarefas.id, tarefaId)).run();
    this.atualizada(dono, tarefaId);
  }

  private atualizada(dono: string, tarefaId: string): void {
    this.eventos.emitir({ tipo: 'tarefa.atualizada', projetoId: dono, tarefa: this.tarefas.obter(dono, tarefaId).tarefa });
  }

  /** Até 3 novas tentativas, com espera de 1 s, 5 s e 30 s (`BAYEUX_BOARD_ESPERA_MS` é a unidade). */
  private async tentar<T>(f: () => Promise<T>): Promise<T> {
    const unidade = Number(process.env.BAYEUX_BOARD_ESPERA_MS ?? 1000);
    for (let i = 0; ; i++) {
      try {
        return await f();
      } catch (erro) {
        if (i >= ESPERAS.length || this.parado) throw erro;
        const espera = ESPERAS[i]! * (Number.isFinite(unidade) && unidade > 0 ? unidade : 0);
        if (espera) await new Promise((ok) => setTimeout(ok, espera));
      }
    }
  }
}
