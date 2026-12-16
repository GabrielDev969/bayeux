import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import {
  CampoTarefaBoard,
  type CampoBoard,
  type EditarCamposTarefa,
  type QuadroBoard,
  type Tarefa,
} from '@bayeux/core';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { BANCO, type Banco } from '../banco/banco';
import { quadros, tarefas, tarefasColunas, tarefasIssues } from '../banco/schema';
import { FilaPorChave } from '../comum/fila';
import { EventosService } from '../eventos/eventos.service';
import { ErroGithub, type ClienteGithub, type ItemProject } from '../git/github/cliente';
import { GithubService } from '../git/github.service';
import { TarefasService } from '../tarefas/tarefas.service';
import { BoardService } from './board.service';
import { camposDoItem } from './campos-do-item';
import {
  colunaDoStatus,
  destinoDaEscrita,
  escreverCampoDoItem,
  gravarValores,
  lerValores,
  statusDaColuna,
  type ChaveIssue,
  type Valores,
} from './escrita';
import { QuadrosService } from './quadros.service';

type LinhaIssue = typeof tarefasIssues.$inferSelect;
type CampoDaTarefa = CampoTarefaBoard;

/** Esperas entre as novas tentativas de escrever no board, em unidades de `BAYEUX_BOARD_ESPERA_MS` (1 s). */
const ESPERAS = [1, 5, 30];
/** A cada quantas voltas do polling se procuram issues novas para o usuário. */
const VOLTAS_PARA_NOVAS = 5;
/** Chave em `valores` com os labels da issue vistos por último (labels são da issue, não do Project). */
const CHAVE_LABELS = '__labels';
/**
 * Chave em `valores` com as escritas que falharam e esperam nova tentativa: `{ [de]: em }` em JSON, onde `de` é
 * `coluna`, um campo da tarefa ou `labels`, e `em` é quando a mudança foi feita no Bayeux.
 */
const CHAVE_PENDENTES = '__pendentes';
/** Chave em `valores` com quantas voltas seguidas o item faltou no board (com o board acessível). */
const CHAVE_FALTOU = '__faltou';
/** Chave em `valores` da issue que saiu do board (a linha fica fora de quadro e a tarefa avisa). */
const CHAVE_SAIU = '__saiu';
/** Voltas seguidas sem o item, com o board acessível, para a issue sair do board. */
const VOLTAS_PARA_SAIR = 2;
/** Chaves internas de `valores` (não são campos do board). */
const interna = (k: string) => k.startsWith('__');

/** O que se escreve no board: a coluna, um campo da tarefa ou os labels. */
type De = 'coluna' | CampoDaTarefa | 'labels';

/** Um campo a escrever no item: o Status (coluna) ou um campo da tarefa pela correspondência. */
interface Alvo {
  campo: CampoBoard;
  valor: string | number | null;
  de: 'coluna' | CampoDaTarefa;
}

/**
 * Erro que vale tentar de novo: rede ou tempo esgotado, 5xx, 429 e limite de taxa (inclusive o secundário).
 * Token recusado, sem permissão, não achado e validação (401/403/404/422 e erros do GraphQL) falham na hora.
 */
export function erroPassageiro(erro: unknown): boolean {
  if (!(erro instanceof ErroGithub)) return true;
  if (erro.status >= 500 || erro.status === 429) return true;
  if (/rate limit/i.test(erro.message) || erro.tipos.includes('RATE_LIMITED')) return true;
  return false;
}

const chaveDe = (l: Pick<LinhaIssue, 'tarefaId' | 'repo' | 'numero'>): ChaveIssue => ({
  tarefaId: l.tarefaId,
  repo: l.repo,
  numero: l.numero,
});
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
  private voltas = 0;
  private issuesNovas: ((projetoId: string, quadroId: string) => Promise<void>) | null = null;
  /** Cancela as esperas entre tentativas ao fechar o app. */
  private readonly fechando = new AbortController();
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
        .rodar(e.tarefaId, () =>
          e.tipo === 'tarefa.coluna'
            ? this.escreverColuna(e.projetoId, e.tarefaId, e.quadroId, em)
            : this.escreverCampos(e.projetoId, e.tarefaId, e.campos, em),
        )
        .catch((erro: unknown) => this.logger.warn(`Board da tarefa: ${(erro as Error).message}`));
      this.acompanhar(envio);
    });
    const intervalo = Number(process.env.BAYEUX_BOARD_INTERVALO_MS ?? 60_000);
    if (!Number.isFinite(intervalo) || intervalo <= 0) return;
    this.temporizador = setInterval(
      () =>
        void this.verificar().catch((erro: unknown) =>
          this.logger.warn(`Polling do board: ${(erro as Error).message}`),
        ),
      intervalo,
    );
    this.temporizador.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    this.parado = true;
    this.fechando.abort();
    this.pararDeOuvir?.();
    if (this.temporizador) clearInterval(this.temporizador);
    await this.rodando?.catch(() => undefined);
    await this.aguardar();
  }

  /** Para os testes esperarem as escritas no board. */
  async aguardar(): Promise<void> {
    while (this.pendentes.length) await Promise.allSettled(this.pendentes.splice(0));
  }

  /** Guarda a operação para `aguardar` e a tira da lista quando ela acaba (a lista não cresce sem fim). */
  private acompanhar(operacao: Promise<unknown>): void {
    this.pendentes.push(operacao);
    void operacao.finally(() => {
      const i = this.pendentes.indexOf(operacao);
      if (i >= 0) this.pendentes.splice(i, 1);
    });
  }

  // ── Board → Bayeux ──────────────────────────────────────────────────────────

  /** Uma volta do polling (a tela chama ao focar a janela); voltas não se sobrepõem. Devolve as tarefas mudadas. */
  verificar(projetoId?: string): Promise<number> {
    if (this.rodando) return this.rodando;
    // Issues novas para o usuário: a cada 5 voltas do polling e sempre no foco da janela (que passa o projeto).
    const procurarNovas = projetoId !== undefined || ++this.voltas % VOLTAS_PARA_NOVAS === 0;
    this.rodando = this.volta(projetoId)
      .then(async (mudadas) => {
        if (procurarNovas) await this.procurarIssuesNovas(projetoId);
        return mudadas;
      })
      .finally(() => (this.rodando = null));
    return this.rodando;
  }

  /** Quem procura as issues novas (`IssuesNovasService`, que mora no módulo do Git por depender do `IssuesService`). */
  definirIssuesNovas(f: (projetoId: string, quadroId: string) => Promise<void>): void {
    this.issuesNovas = f;
  }

  private async procurarIssuesNovas(projetoId?: string): Promise<void> {
    if (!this.issuesNovas || this.parado || !(await this.github.token())) return;
    const dono = projetoId ? this.quadros.dono(projetoId) : null;
    const doGithub = this.banco
      .select({ id: quadros.id, projetoId: quadros.projetoId, project: quadros.project })
      .from(quadros)
      .where(dono ? and(eq(quadros.tipo, 'github'), eq(quadros.projetoId, dono)) : eq(quadros.tipo, 'github'))
      .all();
    for (const q of doGithub) {
      if (this.parado || !q.project) continue;
      await this.issuesNovas(q.projetoId, q.id).catch((erro: unknown) =>
        this.logger.warn(`Issues novas do board ${q.project}: ${(erro as Error).message}`),
      );
    }
  }

  private async volta(projetoId?: string): Promise<number> {
    if (!(await this.github.token())) return 0;
    const dono = projetoId ? this.quadros.dono(projetoId) : null;
    const doGithub = this.banco
      .select({ id: quadros.id, projetoId: quadros.projetoId, project: quadros.project })
      .from(quadros)
      .where(
        dono
          ? and(eq(quadros.tipo, 'github'), eq(quadros.projetoId, dono))
          : eq(quadros.tipo, 'github'),
      )
      .all();
    if (!doGithub.length) return 0;
    const ligadas = this.banco
      .select()
      .from(tarefasIssues)
      .where(
        and(
          inArray(
            tarefasIssues.quadroId,
            doGithub.map((q) => q.id),
          ),
          isNotNull(tarefasIssues.itemId),
        ),
      )
      .all();
    if (!ligadas.length) return 0;
    const cliente = await this.github.cliente();
    let mudadas = 0;
    // Cada quadro à parte: um board sem acesso (ou um lote que falha) não derruba a volta dos outros.
    for (const q of doGithub) {
      if (this.parado) break;
      const doQuadro = ligadas.filter((l) => l.quadroId === q.id);
      if (!doQuadro.length) continue;
      mudadas += await this.voltaDoQuadro(cliente, q, doQuadro).catch((erro: unknown) => {
        this.logger.warn(`Polling do board ${q.project ?? q.id}: ${(erro as Error).message}`);
        return 0;
      });
    }
    return mudadas;
  }

  private async voltaDoQuadro(
    cliente: ClienteGithub,
    q: { id: string; projetoId: string; project: string | null },
    ligadas: LinhaIssue[],
  ): Promise<number> {
    const lidoEm = new Date().toISOString();
    const ids = [...new Set(ligadas.map((l) => l.itemId!))];
    const itens: ItemProject[] = [];
    const ausentes: string[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      try {
        const r = await cliente.itensPorIds(ids.slice(i, i + 100));
        itens.push(...r.itens);
        ausentes.push(...r.ausentes);
      } catch (erro) {
        // O lote fica para a próxima volta; nenhum item dele conta como fora do board.
        this.logger.warn(`Itens do board ${q.project ?? q.id}: ${(erro as Error).message}`);
      }
    }
    const porItem = new Map(itens.map((i) => [i.itemId, i]));
    // "Não achei o item" só vale se o board em si foi lido agora: sem acesso (token trocado, SAML, repositório
    // privado), o GitHub também diz que não acha.
    const acessivel =
      ausentes.length > 0 && !!q.project
        ? await cliente.lerProject(q.project).then(
            () => true,
            () => false,
          )
        : false;
    let mudadas = this.contarAusencias(ligadas, porItem, ausentes, acessivel);
    for (const tarefaId of new Set(ligadas.map((l) => l.tarefaId))) {
      if (this.parado) break;
      // Tarefa com escrita na fila (talvez esperando uma nova tentativa): fica para a próxima volta, sem travar
      // as outras nem o `POST sincronizar` da tela.
      if (this.fila.ocupada(tarefaId)) continue;
      const mudou = await this.fila
        .rodar(tarefaId, async () =>
          this.aplicarDoBoard(
            q.projetoId,
            tarefaId,
            this.quadros.obterQuadro(q.projetoId, q.id),
            porItem,
            lidoEm,
          ),
        )
        .catch((erro: unknown) => {
          this.logger.warn(`Board → tarefa ${tarefaId}: ${(erro as Error).message}`);
          return false;
        });
      if (mudou) mudadas++;
      // Escritas que falharam antes tentam de novo, na fila da tarefa (sem segurar a volta).
      if (this.linhasNoQuadro(tarefaId, q.id).some((l) => this.pendentesDe(l).size))
        this.acompanhar(
          this.fila
            .rodar(tarefaId, () => this.reenviar(q.projetoId, tarefaId, q.id))
            .catch((erro: unknown) =>
              this.logger.warn(`Reenviar ao board ${tarefaId}: ${(erro as Error).message}`),
            ),
        );
    }
    return mudadas;
  }

  /**
   * O que mudou no board desde a última leitura entra na tarefa, com origem `board` (sem eco e sem mexer no
   * estado interno: nada inicia, aprova, entrega ou faz push). Várias issues: a coluna da tarefa é a do Status
   * mudado mais recentemente, e cada issue guarda a sua. Um valor que o Bayeux escreveu depois de `lidoEm` é
   * mais novo que a leitura e fica.
   */
  private aplicarDoBoard(
    dono: string,
    tarefaId: string,
    quadro: QuadroBoard,
    porItem: Map<string, ItemProject>,
    lidoEm: string,
  ): boolean {
    const ctx = this.board.contextoDoQuadro(quadro);
    const { campoStatus } = destinoDaEscrita(this.banco, quadro);
    const linhas = this.linhasNoQuadro(tarefaId, quadro.id).filter((l) => porItem.has(l.itemId!));
    if (!linhas.length) return false;
    const campoDaTarefa = new Map(
      Object.entries(quadro.correspondencia).map(([k, id]) => [id, k as CampoDaTarefa]),
    );
    let coluna: { id: string; em: string; por: string | null } | null = null;
    const campos: EditarCamposTarefa = {};
    const nomes = new Set<string>();
    let doBoard = false;
    let labels = false;
    let por: string | null = null;
    // `valores` e pontos de cada issue só se gravam depois de a mudança entrar na tarefa: se algo falhar no
    // meio, a próxima volta vê a diferença de novo.
    const depois: (() => void)[] = [];
    for (const l of linhas) {
      const item = porItem.get(l.itemId!)!;
      const guardados = JSON.parse(l.valores) as Valores;
      const escritoDepois = (id: string) => (guardados[id]?.escritoEm ?? '') > lidoEm;
      const pendentes = this.pendentesDe(l);
      const novos: Valores = {
        ...item.valores,
        [CHAVE_LABELS]: { valor: rotulosDe(item), atualizadoEm: '' },
        // As escritas pendentes continuam pendentes; a contagem de voltas sem o item recomeça.
        ...(guardados[CHAVE_PENDENTES] ? { [CHAVE_PENDENTES]: guardados[CHAVE_PENDENTES] } : {}),
      };
      for (const id of Object.keys(guardados).filter(escritoDepois)) novos[id] = guardados[id]!;
      const ids = new Set(
        [...Object.keys(item.valores), ...Object.keys(guardados)].filter(
          (k) => !interna(k) && !escritoDepois(k),
        ),
      );
      // Mudança do Bayeux ainda sem chegar ao board (escrita pendente) e mais nova que a do board: fica a do
      // Bayeux, que a nova tentativa leva ao board.
      const bayeuxMaisNovo = (id: string) => {
        const de = id === ctx.statusId ? 'coluna' : campoDaTarefa.get(id);
        const em = de ? pendentes.get(de) : undefined;
        return !!em && em > (item.valores[id]?.atualizadoEm ?? '');
      };
      const mudados = [...ids].filter(
        (id) =>
          (item.valores[id]?.valor ?? null) !== (guardados[id]?.valor ?? null) &&
          !bayeuxMaisNovo(id),
      );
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
          depois.push(() =>
            this.banco
              .update(tarefasIssues)
              .set({ pontos: lido.pontos })
              .where(this.daLinha(l))
              .run(),
          );
          // Pontos são por repositório: o da tarefa só segue o board quando ela tem uma issue só.
          if (linhas.length > 1) continue;
        }
        (campos as Record<string, unknown>)[campo] = lido[campo];
        nomes.add(campo);
      }
      depois.push(() => gravarValores(this.banco, chaveDe(l), novos));
    }
    // A coluna mudou no Bayeux depois da mudança do board (corrida entre a leitura e esta aplicação): a do Bayeux
    // é a mais recente e fica; a escrita dela no board vem na fila.
    if (coluna && this.movidaNoBayeuxDepois(tarefaId, quadro.id, coluna.em)) coluna = null;
    if (coluna) {
      this.quadros.mover(dono, tarefaId, { quadroId: quadro.id, colunaId: coluna.id }, 'board');
      this.colunasPorIssue(linhas, quadro, campoStatus, porItem);
      this.anotarMovida(dono, tarefaId, quadro, coluna.id, coluna.por);
    }
    if (Object.keys(campos).length) this.tarefas.editarCampos(dono, tarefaId, campos, 'board');
    if (labels) {
      const todos = [
        ...new Set(linhas.flatMap((l) => porItem.get(l.itemId!)!.issue.rotulos)),
      ].slice(0, 30);
      this.tarefas.editarCampos(dono, tarefaId, { labels: todos }, 'board');
    }
    if (doBoard) {
      const prim = linhas.find((l) => l.papel === 'raiz') ?? linhas[0]!;
      this.board.gravarCamposDoBoard(
        tarefaId,
        camposDoItem(ctx, porItem.get(prim.itemId!)!, []).camposDoBoard,
      );
      nomes.add('camposDoBoard');
    }
    for (const f of depois) f();
    if (!coluna && !nomes.size) return false;
    this.reavaliarAviso(dono, tarefaId);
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
    if (doBoard && !coluna && !Object.keys(campos).length && !labels)
      this.atualizada(dono, tarefaId);
    return true;
  }

  // ── Bayeux → board ──────────────────────────────────────────────────────────

  private async escreverColuna(
    projetoId: string,
    tarefaId: string,
    quadroId: string,
    em: string,
  ): Promise<void> {
    const dono = this.quadros.dono(projetoId);
    const quadro = this.quadroQueEscreve(dono, quadroId);
    if (!quadro) return;
    const alvo = this.alvoDaColuna(tarefaId, quadro);
    if (!alvo) return;
    await this.escrever(dono, tarefaId, quadro, [alvo], false, em);
  }

  private async escreverCampos(
    projetoId: string,
    tarefaId: string,
    mudados: (CampoDaTarefa | 'labels')[],
    em: string,
  ): Promise<void> {
    const dono = this.quadros.dono(projetoId);
    const tarefa = this.tarefas.obter(dono, tarefaId).tarefa;
    for (const q of await this.quadros.quadros(dono)) {
      const quadro = q.tipo === 'github' ? this.quadroQueEscreve(dono, q.id) : null;
      if (!quadro) continue;
      const alvos = mudados.flatMap((de): Alvo[] => {
        if (de === 'labels') return [];
        const alvo = this.alvoDoCampo(tarefa, quadro, de);
        return alvo ? [alvo] : [];
      });
      await this.escrever(
        dono,
        tarefaId,
        quadro,
        alvos,
        mudados.includes('labels') ? tarefa.campos.labels : false,
        em,
      );
    }
  }

  /** O Status da coluna em que a tarefa está no quadro; `null` sem coluna ou sem campo Status. */
  private alvoDaColuna(tarefaId: string, quadro: QuadroBoard): Alvo | null {
    const coluna = quadro.colunas.find((c) => c.id === this.colunaDaTarefa(tarefaId, quadro.id));
    const { campoStatus } = destinoDaEscrita(this.banco, quadro);
    if (!coluna || !campoStatus) return null;
    return { campo: campoStatus, valor: statusDaColuna(campoStatus, coluna), de: 'coluna' };
  }

  /** O campo do board para o campo da tarefa; `null` sem correspondência (ou pontos com várias issues). */
  private alvoDoCampo(
    tarefa: Pick<Tarefa, 'id' | 'campos'>,
    quadro: QuadroBoard,
    de: CampoDaTarefa,
  ): Alvo | null {
    const campo = quadro.campos.find((c) => c.id === quadro.correspondencia[de]);
    // Pontos são por repositório: só vão ao board da tarefa com uma issue só.
    if (!campo || (de === 'pontos' && this.linhasNoQuadro(tarefa.id, quadro.id).length > 1))
      return null;
    return { campo, valor: tarefa.campos[de], de };
  }

  /**
   * Nova tentativa das escritas que falharam (pela volta do polling): o valor é o que a tarefa tem agora, e o
   * horário da mudança é o guardado, para o conflito com o board seguir valendo a mais recente.
   */
  private async reenviar(dono: string, tarefaId: string, quadroId: string): Promise<void> {
    const quadro = this.quadroQueEscreve(dono, quadroId);
    if (!quadro) return;
    const linhas = this.linhasNoQuadro(tarefaId, quadro.id);
    const pendentes = new Map<De, string>();
    for (const l of linhas)
      for (const [de, em] of this.pendentesDe(l))
        if (em > (pendentes.get(de) ?? '')) pendentes.set(de, em);
    if (!pendentes.size) return;
    const tarefa = this.tarefas.obter(dono, tarefaId).tarefa;
    for (const [de, em] of pendentes) {
      if (de === 'labels') {
        await this.escrever(dono, tarefaId, quadro, [], tarefa.campos.labels, em);
        continue;
      }
      const alvo =
        de === 'coluna'
          ? this.alvoDaColuna(tarefaId, quadro)
          : this.alvoDoCampo(tarefa, quadro, de);
      // Nada mais a escrever (a coluna ou a correspondência sumiu): a pendência acaba.
      if (!alvo) this.tirarPendente(linhas, de, em);
      else await this.escrever(dono, tarefaId, quadro, [alvo], false, em);
    }
    this.reavaliarAviso(dono, tarefaId);
  }

  /**
   * Escreve os campos em cada issue ligada da tarefa no quadro. Se o board mudou o campo desde a última leitura
   * e depois da mudança do Bayeux, fica a do board (aplicada com origem `board`); senão, o Bayeux escreve. Os
   * dois casos avisam na tarefa. Erro depois das novas tentativas: aviso "Não consegui atualizar o board" e a
   * escrita fica pendente, para a próxima volta do polling tentar de novo.
   */
  private async escrever(
    dono: string,
    tarefaId: string,
    quadro: QuadroBoard,
    alvos: Alvo[],
    labels: string[] | false,
    em: string,
  ): Promise<void> {
    const linhas = this.linhasNoQuadro(tarefaId, quadro.id);
    if (!linhas.length || (!alvos.length && labels === false)) return;
    const { projectId, campoStatus } = destinoDaEscrita(this.banco, quadro);
    if (!projectId) return;
    let cliente: ClienteGithub;
    let itens: ItemProject[];
    try {
      cliente = await this.github.cliente();
      ({ itens } = await this.tentar(() => cliente.itensPorIds(linhas.map((l) => l.itemId!))));
    } catch (erro) {
      for (const alvo of alvos) this.marcarPendente(linhas, alvo.de, em);
      if (labels !== false) this.marcarPendente(linhas, 'labels', em);
      this.falhou(dono, tarefaId, erro);
      return;
    }
    const porItem = new Map(itens.map((i) => [i.itemId, i]));
    // Item que não veio (fora do board ou sem acesso agora) não recebe escrita; o polling cuida dele.
    const lidas = linhas.flatMap((l) => {
      const item = porItem.get(l.itemId!);
      return item ? [{ l, item }] : [];
    });
    let avisou = false;
    let falha: unknown = null;
    for (const alvo of alvos) {
      try {
        if (await this.escreverAlvo(dono, tarefaId, quadro, campoStatus, cliente, alvo, lidas, em))
          avisou = true;
        this.tirarPendente(linhas, alvo.de, em);
      } catch (erro) {
        falha = erro;
        this.marcarPendente(linhas, alvo.de, em);
      }
    }
    if (labels !== false) {
      try {
        await this.escreverLabels(cliente, lidas, labels);
        this.tirarPendente(linhas, 'labels', em);
      } catch (erro) {
        falha = erro;
        this.marcarPendente(linhas, 'labels', em);
      }
    }
    if (falha) this.falhou(dono, tarefaId, falha);
    else if (!avisou) this.reavaliarAviso(dono, tarefaId);
  }

  /** Escreve um alvo nas issues lidas; devolve se avisou (conflito com o board). */
  private async escreverAlvo(
    dono: string,
    tarefaId: string,
    quadro: QuadroBoard,
    campoStatus: CampoBoard | undefined,
    cliente: ClienteGithub,
    alvo: Alvo,
    lidas: { l: LinhaIssue; item: ItemProject }[],
    em: string,
  ): Promise<boolean> {
    const { projectId } = destinoDaEscrita(this.banco, quadro);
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
    const maisNovo = mexidos
      .filter((x) => x.boardEm > em)
      .sort((a, b) => b.boardEm.localeCompare(a.boardEm))[0];
    if (maisNovo) {
      this.ficarComOBoard(dono, tarefaId, quadro, campoStatus, alvo, maisNovo.item, estados);
      return true;
    }
    for (const x of estados) {
      if (x.noBoard === quer) {
        this.guardar(
          x.l,
          alvo.campo.id,
          x.item.valores[alvo.campo.id] ?? { valor: null, atualizadoEm: '' },
        );
        continue;
      }
      await this.tentar(() =>
        escreverCampoDoItem({
          banco: this.banco,
          cliente,
          projectId: projectId!,
          itemId: x.item.itemId,
          chave: chaveDe(x.l),
          campo: alvo.campo,
          valor: alvo.valor,
        }),
      );
    }
    if (alvo.de === 'coluna')
      this.banco
        .update(tarefasIssues)
        .set({ colunaId: this.colunaDaTarefa(tarefaId, quadro.id) })
        .where(and(eq(tarefasIssues.tarefaId, tarefaId), eq(tarefasIssues.quadroId, quadro.id)))
        .run();
    if (alvo.de === 'pontos' && estados.length === 1)
      this.banco
        .update(tarefasIssues)
        .set({ pontos: alvo.valor === null ? null : Number(alvo.valor) })
        .where(this.daLinha(estados[0]!.l))
        .run();
    if (mexidos.length) {
      this.avisar(dono, tarefaId, `O board mudou também; ficou ${quer ?? 'vazio'}.`);
      return true;
    }
    return false;
  }

  private falhou(dono: string, tarefaId: string, erro: unknown): void {
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    this.logger.warn(`Não consegui atualizar o board da tarefa ${tarefaId}: ${mensagem}`);
    this.avisar(dono, tarefaId, `Não consegui atualizar o board: ${mensagem}`);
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
    let colunaId: string | null = null;
    if (alvo.de === 'coluna') {
      const coluna = colunaDoStatus(quadro, campoStatus, valor);
      if (coluna) {
        colunaId = coluna.id;
        this.quadros.mover(dono, tarefaId, { quadroId: quadro.id, colunaId: coluna.id }, 'board');
        this.colunasPorIssue(
          estados.map((x) => x.l),
          quadro,
          campoStatus,
          new Map(estados.map((x) => [x.item.itemId, x.item])),
        );
        this.anotarMovida(dono, tarefaId, quadro, coluna.id, item.atualizadoPor);
      }
    } else {
      const lido = camposDoItem(this.board.contextoDoQuadro(quadro), item, []).campos;
      this.tarefas.editarCampos(dono, tarefaId, { [alvo.de]: lido[alvo.de] }, 'board');
    }
    for (const x of estados)
      this.guardar(
        x.l,
        alvo.campo.id,
        x.item.valores[alvo.campo.id] ?? { valor: null, atualizadoEm: '' },
      );
    const aviso = `O board mudou também; ficou ${valor ?? 'vazio'}.`;
    this.avisar(dono, tarefaId, aviso);
    this.eventos.emitir({
      tipo: 'tarefa.board',
      projetoId: dono,
      tarefaId,
      quadroId: quadro.id,
      colunaId,
      campos: [alvo.de],
      por: alvo.de === 'coluna' ? item.atualizadoPor : null,
      conflito: aviso,
    });
  }

  /**
   * Labels vão à issue (não ao Project): entram as da tarefa que o repositório tem (o Bayeux não cria label) e
   * saem as que a tarefa tirou desde a última leitura. Labels que o Bayeux nunca viu na tarefa ficam.
   */
  private async escreverLabels(
    cliente: ClienteGithub,
    lidas: { l: LinhaIssue; item: ItemProject }[],
    labels: string[],
  ): Promise<void> {
    const doRepo = new Map<string, Set<string>>();
    for (const { l, item } of lidas) {
      const repo = item.issue.repo;
      if (!doRepo.has(repo))
        doRepo.set(
          repo,
          new Set(
            (await this.tentar(() => cliente.labelsDoRepo(repo))).map((x) => x.nome.toLowerCase()),
          ),
        );
      const existem = doRepo.get(repo)!;
      const naIssue = new Set(item.issue.rotulos.map((x) => x.toLowerCase()));
      const quer = new Set(labels.map((x) => x.toLowerCase()));
      const base = lerValores(this.banco, chaveDe(l))[CHAVE_LABELS]?.valor;
      const vistas: string[] = base ? (JSON.parse(base) as string[]) : [];
      const entrar = labels.filter(
        (x) => !naIssue.has(x.toLowerCase()) && existem.has(x.toLowerCase()),
      );
      const sair = item.issue.rotulos.filter(
        (x) =>
          !quer.has(x.toLowerCase()) && vistas.some((v) => v.toLowerCase() === x.toLowerCase()),
      );
      if (entrar.length)
        await this.tentar(() => cliente.adicionarLabels(repo, item.issue.numero, entrar));
      for (const x of sair)
        await this.tentar(() => cliente.removerLabel(repo, item.issue.numero, x));
      const final = [...item.issue.rotulos.filter((x) => !sair.includes(x)), ...entrar].sort();
      const agora = new Date().toISOString();
      this.guardar(l, CHAVE_LABELS, {
        valor: JSON.stringify(final),
        atualizadoEm: agora,
        escritoEm: agora,
      });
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
      .where(
        and(
          eq(tarefasIssues.tarefaId, tarefaId),
          eq(tarefasIssues.quadroId, quadroId),
          isNotNull(tarefasIssues.itemId),
        ),
      )
      .all();
  }

  private colunaDaTarefa(tarefaId: string, quadroId: string): string | null {
    return (
      this.banco
        .select({ c: tarefasColunas.colunaId })
        .from(tarefasColunas)
        .where(and(eq(tarefasColunas.tarefaId, tarefaId), eq(tarefasColunas.quadroId, quadroId)))
        .get()?.c ?? null
    );
  }

  /** Cada issue guarda a coluna do próprio Status (o `mover` põe a da tarefa em todas). */
  private colunasPorIssue(
    linhas: LinhaIssue[],
    quadro: QuadroBoard,
    campoStatus: CampoBoard | undefined,
    porItem: Map<string, ItemProject>,
  ): void {
    for (const l of linhas) {
      const item = porItem.get(l.itemId!);
      const c =
        item && campoStatus
          ? colunaDoStatus(quadro, campoStatus, item.valores[campoStatus.id]?.valor ?? null)
          : null;
      if (c) this.banco.update(tarefasIssues).set({ colunaId: c.id }).where(this.daLinha(l)).run();
    }
  }

  private guardar(l: LinhaIssue, campoId: string, valor: Valores[string]): void {
    const valores = lerValores(this.banco, chaveDe(l));
    valores[campoId] = valor;
    gravarValores(this.banco, chaveDe(l), valores);
  }

  private daLinha(l: Pick<LinhaIssue, 'tarefaId' | 'repo' | 'numero'>) {
    return and(
      eq(tarefasIssues.tarefaId, l.tarefaId),
      eq(tarefasIssues.repo, l.repo),
      eq(tarefasIssues.numero, l.numero),
    );
  }

  private avisar(dono: string, tarefaId: string, texto: string): void {
    this.banco.update(tarefas).set({ avisoBoard: texto }).where(eq(tarefas.id, tarefaId)).run();
    this.atualizada(dono, tarefaId);
  }

  private atualizada(dono: string, tarefaId: string): void {
    this.eventos.emitir({
      tipo: 'tarefa.atualizada',
      projetoId: dono,
      tarefa: this.tarefas.obter(dono, tarefaId).tarefa,
    });
  }

  /**
   * Erro passageiro: até 3 novas tentativas, com espera de 1 s, 5 s e 30 s (`BAYEUX_BOARD_ESPERA_MS` é a
   * unidade). Os outros erros falham na hora. Fechar o app corta a espera e não tenta de novo.
   */
  private async tentar<T>(f: () => Promise<T>): Promise<T> {
    const unidade = Number(process.env.BAYEUX_BOARD_ESPERA_MS ?? 1000);
    for (let i = 0; ; i++) {
      if (this.parado) throw new Error('o Bayeux está fechando');
      try {
        return await f();
      } catch (erro) {
        if (i >= ESPERAS.length || this.parado || !erroPassageiro(erro)) throw erro;
        const espera = ESPERAS[i]! * (Number.isFinite(unidade) && unidade > 0 ? unidade : 0);
        if (espera) await this.esperar(espera);
      }
    }
  }

  private esperar(ms: number): Promise<void> {
    const sinal = this.fechando.signal;
    if (sinal.aborted) return Promise.resolve();
    return new Promise((ok) => {
      const t = setTimeout(fim, ms);
      t.unref();
      function fim() {
        clearTimeout(t);
        sinal.removeEventListener('abort', fim);
        ok();
      }
      sinal.addEventListener('abort', fim, { once: true });
    });
  }

  /**
   * Itens que o GitHub não achou: com o board acessível nesta volta, conta mais uma volta sem o item; na
   * `VOLTAS_PARA_SAIR`-ésima seguida, a issue deixa o board (para de sincronizar) e a tarefa avisa. Item que
   * voltou zera a contagem. Devolve quantas tarefas tiveram issue saindo do board.
   */
  private contarAusencias(
    linhas: LinhaIssue[],
    porItem: Map<string, ItemProject>,
    ausentes: string[],
    acessivel: boolean,
  ): number {
    const tarefasAvisadas = new Set<string>();
    for (const l of linhas) {
      const valores = JSON.parse(l.valores) as Valores;
      if (porItem.has(l.itemId!)) {
        if (valores[CHAVE_FALTOU]) {
          delete valores[CHAVE_FALTOU];
          gravarValores(this.banco, chaveDe(l), valores);
        }
        continue;
      }
      if (!acessivel || !ausentes.includes(l.itemId!)) continue;
      const voltas = Number(valores[CHAVE_FALTOU]?.valor ?? 0) + 1;
      if (voltas < VOLTAS_PARA_SAIR) {
        valores[CHAVE_FALTOU] = { valor: String(voltas), atualizadoEm: new Date().toISOString() };
        gravarValores(this.banco, chaveDe(l), valores);
        continue;
      }
      delete valores[CHAVE_FALTOU];
      delete valores[CHAVE_PENDENTES];
      valores[CHAVE_SAIU] = { valor: 'sim', atualizadoEm: new Date().toISOString() };
      this.banco
        .update(tarefasIssues)
        .set({ itemId: null, quadroId: null, colunaId: null, valores: JSON.stringify(valores) })
        .where(this.daLinha(l))
        .run();
      this.avisar(l.projetoId, l.tarefaId, `A issue ${l.repo}#${l.numero} saiu do board.`);
      tarefasAvisadas.add(l.tarefaId);
    }
    return tarefasAvisadas.size;
  }

  /** As escritas pendentes da issue: `de` → quando a mudança foi feita no Bayeux. */
  private pendentesDe(l: Pick<LinhaIssue, 'valores'>): Map<De, string> {
    const bruto = (JSON.parse(l.valores) as Valores)[CHAVE_PENDENTES]?.valor;
    return new Map(bruto ? (Object.entries(JSON.parse(bruto)) as [De, string][]) : []);
  }

  private gravarPendentes(l: LinhaIssue, mudar: (p: Map<De, string>) => void): void {
    const valores = lerValores(this.banco, chaveDe(l));
    const atual = new Map(
      valores[CHAVE_PENDENTES]?.valor
        ? (Object.entries(JSON.parse(valores[CHAVE_PENDENTES].valor)) as [De, string][])
        : [],
    );
    mudar(atual);
    if (atual.size)
      valores[CHAVE_PENDENTES] = {
        valor: JSON.stringify(Object.fromEntries(atual)),
        atualizadoEm: '',
      };
    else delete valores[CHAVE_PENDENTES];
    gravarValores(this.banco, chaveDe(l), valores);
  }

  private marcarPendente(linhas: LinhaIssue[], de: De, em: string): void {
    for (const l of linhas)
      this.gravarPendentes(l, (p) => {
        if (em > (p.get(de) ?? '')) p.set(de, em);
      });
  }

  /** A escrita de `em` chegou ao board: some a pendência dela (uma mudança mais nova continua pendente). */
  private tirarPendente(linhas: LinhaIssue[], de: De, em: string): void {
    for (const l of linhas)
      this.gravarPendentes(l, (p) => {
        if ((p.get(de) ?? '') <= em) p.delete(de);
      });
  }

  /** A coluna da tarefa no quadro mudou no Bayeux (não pelo board) depois de `em`. */
  private movidaNoBayeuxDepois(tarefaId: string, quadroId: string, em: string): boolean {
    const atual = this.banco
      .select({ em: tarefasColunas.mudadaEm, origem: tarefasColunas.origem })
      .from(tarefasColunas)
      .where(and(eq(tarefasColunas.tarefaId, tarefaId), eq(tarefasColunas.quadroId, quadroId)))
      .get();
    return !!atual && atual.origem !== 'board' && atual.em > em;
  }

  /** "Movida no board por @ana para Done." no histórico, sem mudar o estado. */
  private anotarMovida(
    dono: string,
    tarefaId: string,
    quadro: QuadroBoard,
    colunaId: string,
    por: string | null,
  ): void {
    const nome = quadro.colunas.find((c) => c.id === colunaId)?.nome ?? 'outra coluna';
    this.tarefas.anotarNoHistorico(
      dono,
      tarefaId,
      'sistema',
      por ? `Movida no board por @${por} para ${nome}.` : `Movida no board para ${nome}.`,
    );
  }

  /**
   * O aviso da tarefa depois de uma escrita ou leitura que deu certo: fica enquanto houver escrita pendente; sem
   * pendência, vira o de uma issue que saiu do board (se houver) ou some.
   */
  private reavaliarAviso(dono: string, tarefaId: string): void {
    const linhas = this.banco
      .select()
      .from(tarefasIssues)
      .where(eq(tarefasIssues.tarefaId, tarefaId))
      .all();
    if (linhas.some((l) => l.quadroId && this.pendentesDe(l).size)) return;
    const saiu = linhas.find(
      (l) => !l.itemId && (JSON.parse(l.valores) as Valores)[CHAVE_SAIU] !== undefined,
    );
    const texto = saiu ? `A issue ${saiu.repo}#${saiu.numero} saiu do board.` : null;
    const atual = this.banco
      .select({ a: tarefas.avisoBoard })
      .from(tarefas)
      .where(eq(tarefas.id, tarefaId))
      .get();
    if (!atual || (atual.a ?? null) === texto) return;
    this.banco.update(tarefas).set({ avisoBoard: texto }).where(eq(tarefas.id, tarefaId)).run();
    this.atualizada(dono, tarefaId);
  }
}
