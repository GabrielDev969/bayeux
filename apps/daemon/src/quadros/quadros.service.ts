import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  COLUNAS_PADRAO,
  COR_DO_PAPEL,
  CorrespondenciaCampos,
  DestinosQuadro,
  PAPEIS_COLUNA,
  PAPEL_DO_STATUS,
  PadraoBoard,
  PermissoesBoard,
  STATUS_DO_PAPEL,
  StatusTarefa,
  VisaoBoard,
  CampoBoard,
  type Coluna,
  type CriarColuna,
  type EditarColuna,
  type MoverColuna,
  type OrigemColuna,
  type PapelColuna,
  type QuadroBoard,
  type TarefaDetalhe,
  type TirarColuna,
} from '@bayeux/core';
import { and, asc, eq, max } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { BANCO, type Banco } from '../banco/banco';
import { colunas, quadros, tarefas, tarefasColunas, tarefasIssues, tarefasProcesso } from '../banco/schema';
import { FilaPorChave } from '../comum/fila';
import { buscarProjeto } from '../comum/projeto';
import { EventosService } from '../eventos/eventos.service';
import { TarefasService } from '../tarefas/tarefas.service';
import { nomeDaColunaNoPrompt } from './nome-coluna';

type LinhaQuadro = typeof quadros.$inferSelect;
type LinhaColuna = typeof colunas.$inferSelect;

const MENSAGEM_GITHUB = 'Mude as colunas no GitHub e use Ler de novo.';

function destinosVazios(): DestinosQuadro {
  return Object.fromEntries(PAPEIS_COLUNA.map((p) => [p, null])) as DestinosQuadro;
}

function paraColuna(c: LinhaColuna): Coluna {
  return {
    id: c.id,
    quadroId: c.quadroId,
    nome: c.nome,
    cor: StatusTarefa.parse(c.cor),
    ordem: c.ordem,
    papel: c.papel as PapelColuna,
    opcaoId: c.opcaoId ?? null,
  };
}

/** Erro de coluna que não existe nos quadros da tarefa, com as colunas que existem (agente e Bay). */
export const mensagemColunaInexistente = (nome: string, nomes: string[]): string => `Coluna ${nome} não existe. Colunas: ${nomes.join(', ')}.`;

/** O Bayeux escreve no quadro: o local sempre; o do GitHub só configurado e com permissão de escrita. */
export function quadroEscreve(
  quadro: Pick<QuadroBoard, 'tipo' | 'configurado' | 'permissoes'>,
): boolean {
  return quadro.tipo !== 'github' || (quadro.configurado && !!quadro.permissoes?.escrever);
}

function destinosDe(json: string): DestinosQuadro {
  const lido = DestinosQuadro.safeParse(JSON.parse(json));
  return lido.success ? lido.data : destinosVazios();
}

/**
 * Quadros do projeto (v0.13): o local ("Só no Bayeux") e, nas próximas tarefas, os Projects do GitHub. Cada
 * quadro tem colunas com papel; o papel é o que liga a coluna ao estado da tarefa, qualquer que seja o nome.
 */
@Injectable()
export class QuadrosService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Quadros');
  private readonly fila = new FilaPorChave();
  private parar: (() => void) | null = null;
  private pendentes: Promise<unknown>[] = [];

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly eventos: EventosService,
    private readonly tarefas: TarefasService,
  ) {}

  onModuleInit(): void {
    this.parar = this.eventos.ouvir((e) => {
      if (e.tipo !== 'tarefa.status' && e.tipo !== 'tarefa.criada') return;
      const tarefaId = e.tipo === 'tarefa.criada' ? e.tarefa.id : e.tarefaId;
      const envio = this.fila
        .rodar(tarefaId, async () => {
          if (e.tipo === 'tarefa.criada') this.aoCriar(e.projetoId, e.tarefa.id);
          else this.aoMudarStatus(e.projetoId, e.tarefaId, e.para, e.origem ?? 'usuario');
        })
        .catch((erro: unknown) => this.logger.warn(`Coluna da tarefa: ${(erro as Error).message}`));
      this.acompanhar(envio);
    });
  }

  onModuleDestroy(): void {
    this.parar?.();
  }

  /** Para os testes esperarem as reações aos eventos. */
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

  // ── Leitura ─────────────────────────────────────────────────────────────────

  /** Quadros do projeto; um repositório de workspace usa os do workspace. Cria o quadro local na 1ª chamada. */
  quadros(projetoId: string): Promise<QuadroBoard[]> {
    const dono = this.dono(projetoId);
    this.garantirLocal(dono, true);
    return Promise.resolve(this.carregar(dono));
  }

  /**
   * Coluna de nome `nome` (sem diferenciar maiúsculas) nos quadros da tarefa, ou só no quadro `soNoQuadro`;
   * `null` se não houver.
   */
  colunaPorNome(projetoId: string, tarefaId: string, nome: string, soNoQuadro?: string): Promise<Coluna | null> {
    const dono = this.dono(projetoId);
    this.garantirLocal(dono, true);
    const alvo = nome.trim().toLowerCase();
    const dosQuadros = this.banco
      .select({ q: tarefasColunas.quadroId })
      .from(tarefasColunas)
      .where(eq(tarefasColunas.tarefaId, tarefaId))
      .all()
      .map((l) => l.q);
    const quadrosDela = soNoQuadro ? [soNoQuadro] : dosQuadros.length ? dosQuadros : this.carregar(dono).map((q) => q.id);
    for (const quadroId of quadrosDela) {
      const c = this.banco
        .select()
        .from(colunas)
        .where(eq(colunas.quadroId, quadroId))
        .orderBy(asc(colunas.ordem))
        .all()
        .find((x) => x.nome.trim().toLowerCase() === alvo);
      if (c) return Promise.resolve(paraColuna(c));
    }
    return Promise.resolve(null);
  }

  /**
   * Quadros em que a tarefa está para o agente mover: os do GitHub, se houver; senão o local.
   * O agente enxerga só os nomes das colunas, não ids.
   */
  private quadrosDaTarefa(projetoId: string, tarefaId: string): QuadroBoard[] {
    const dono = this.dono(projetoId);
    this.garantirLocal(dono, true);
    const todos = this.carregar(dono);
    const ids = new Set(
      this.banco
        .select({ q: tarefasColunas.quadroId })
        .from(tarefasColunas)
        .where(eq(tarefasColunas.tarefaId, tarefaId))
        .all()
        .map((l) => l.q),
    );
    const dela = ids.size
      ? todos.filter((q) => ids.has(q.id))
      : todos.filter((q) => q.tipo === 'local');
    // Board sem configurar ou só de leitura não recebe a mudança: o agente move no quadro local.
    const github = dela.filter((q) => q.tipo === 'github' && quadroEscreve(q));
    return github.length ? github : dela.filter((q) => q.tipo === 'local');
  }

  /** Nomes das colunas dos quadros da tarefa, sem repetir (para o prompt do agente). */
  nomesDasColunas(projetoId: string, tarefaId: string): string[] {
    return [
      ...new Set(
        this.quadrosDaTarefa(projetoId, tarefaId).flatMap((q) =>
          q.colunas.map((c) => nomeDaColunaNoPrompt(c.nome)),
        ),
      ),
    ];
  }

  /** O agente (ou o passo do processo, com `origem` `sistema`) move a tarefa para a coluna `nome` (sem diferenciar maiúsculas) em cada quadro dela; devolve o nome da coluna. */
  moverPorNome(projetoId: string, tarefaId: string, nome: string, origem: OrigemColuna = 'agente'): string {
    const achadas = this.colunasPorNome(projetoId, tarefaId, nome);
    for (const a of achadas)
      this.mover(projetoId, tarefaId, { quadroId: a.quadroId, colunaId: a.coluna.id }, origem);
    return nomeDaColunaNoPrompt(achadas[0]!.coluna.nome);
  }

  /** Nome da coluna `nome` como o `moverPorNome` a acharia, sem mover (400 com a lista se não existe). */
  nomeDaColunaParaMover(projetoId: string, tarefaId: string, nome: string): string {
    return nomeDaColunaNoPrompt(this.colunasPorNome(projetoId, tarefaId, nome)[0]!.coluna.nome);
  }

  private colunasPorNome(projetoId: string, tarefaId: string, nome: string): { quadroId: string; coluna: Coluna }[] {
    const alvo = nomeDaColunaNoPrompt(nome).toLowerCase();
    const achadas = this.quadrosDaTarefa(projetoId, tarefaId).flatMap((q) => {
      const c = q.colunas.find((x) => nomeDaColunaNoPrompt(x.nome).toLowerCase() === alvo);
      return c ? [{ quadroId: q.id, coluna: c }] : [];
    });
    if (!achadas.length) {
      throw new BadRequestException({
        mensagem: mensagemColunaInexistente(nome, this.nomesDasColunas(projetoId, tarefaId)),
      });
    }
    return achadas;
  }

  // ── Colunas ─────────────────────────────────────────────────────────────────

  criarColuna(projetoId: string, quadroId: string, corpo: CriarColuna): Coluna {
    const quadro = this.quadroEditavel(projetoId, quadroId);
    const ordem =
      (this.banco
        .select({ m: max(colunas.ordem) })
        .from(colunas)
        .where(eq(colunas.quadroId, quadro.id))
        .get()?.m ?? -1) + 1;
    const id = randomUUID();
    const linha: LinhaColuna = {
      id,
      quadroId: quadro.id,
      nome: corpo.nome,
      cor: corpo.cor ?? COR_DO_PAPEL[corpo.papel],
      ordem,
      papel: corpo.papel,
      opcaoId: null,
    };
    this.banco.transaction((tx) => {
      tx.insert(colunas).values(linha).run();
      const destinos = destinosDe(quadro.destinos);
      if (destinos[corpo.papel] === null && !this.existeDestino(quadro.id, destinos[corpo.papel])) {
        const outras = tx
          .select()
          .from(colunas)
          .where(and(eq(colunas.quadroId, quadro.id), eq(colunas.papel, corpo.papel)))
          .all();
        if (outras.length === 1)
          tx.update(quadros)
            .set({ destinos: JSON.stringify({ ...destinos, [corpo.papel]: id }) })
            .where(eq(quadros.id, quadro.id))
            .run();
      }
    });
    return paraColuna(linha);
  }

  editarColuna(projetoId: string, colunaId: string, corpo: EditarColuna): Coluna {
    const { coluna, quadro } = this.colunaEditavel(projetoId, colunaId);
    const mudancas: Partial<LinhaColuna> = {};
    if (corpo.nome !== undefined) mudancas.nome = corpo.nome;
    if (corpo.cor !== undefined) mudancas.cor = corpo.cor;
    if (corpo.ordem !== undefined) mudancas.ordem = corpo.ordem;
    if (corpo.papel !== undefined) mudancas.papel = corpo.papel;
    this.banco.transaction((tx) => {
      if (Object.keys(mudancas).length)
        tx.update(colunas).set(mudancas).where(eq(colunas.id, colunaId)).run();
      if (corpo.papel !== undefined && corpo.papel !== coluna.papel) {
        const destinos = destinosDe(quadro.destinos);
        // O papel antigo perde esta coluna como destino; o novo ganha, se estava sem.
        if (destinos[coluna.papel as PapelColuna] === colunaId) {
          const outra = tx
            .select()
            .from(colunas)
            .where(and(eq(colunas.quadroId, quadro.id), eq(colunas.papel, coluna.papel)))
            .orderBy(asc(colunas.ordem))
            .all()[0];
          destinos[coluna.papel as PapelColuna] = outra?.id ?? null;
        }
        if (destinos[corpo.papel] === null) destinos[corpo.papel] = colunaId;
        tx.update(quadros)
          .set({ destinos: JSON.stringify(destinos) })
          .where(eq(quadros.id, quadro.id))
          .run();
      }
    });
    return paraColuna(this.banco.select().from(colunas).where(eq(colunas.id, colunaId)).get()!);
  }

  tirarColuna(projetoId: string, colunaId: string, corpo: TirarColuna): QuadroBoard {
    const { coluna, quadro } = this.colunaEditavel(projetoId, colunaId);
    const ocupantes = this.banco
      .select()
      .from(tarefasColunas)
      .where(and(eq(tarefasColunas.quadroId, quadro.id), eq(tarefasColunas.colunaId, colunaId)))
      .all();
    let destinoDasTarefas: string | null = null;
    if (ocupantes.length) {
      if (!corpo.moverPara) {
        throw new ConflictException({
          mensagem: `A coluna "${coluna.nome}" tem ${ocupantes.length} tarefa(s). Escolha para onde movê-las.`,
        });
      }
      const alvo = this.banco.select().from(colunas).where(eq(colunas.id, corpo.moverPara)).get();
      if (!alvo || alvo.quadroId !== quadro.id || alvo.id === colunaId)
        throw new BadRequestException({ mensagem: 'A coluna de destino não é deste quadro.' });
      destinoDasTarefas = alvo.id;
    }
    const dono = this.dono(projetoId);
    for (const o of ocupantes)
      this.mover(
        dono,
        o.tarefaId,
        { quadroId: quadro.id, colunaId: destinoDasTarefas! },
        'usuario',
      );
    this.banco.transaction((tx) => {
      tx.delete(colunas).where(eq(colunas.id, colunaId)).run();
      const destinos = destinosDe(quadro.destinos);
      // A coluna tirada deixa de ser a reserva; nenhum destino passa a apontar para ela.
      const reserva = quadro.reserva === colunaId ? null : (quadro.reserva ?? null);
      for (const papel of PAPEIS_COLUNA) {
        if (destinos[papel] !== colunaId) continue;
        const outra = tx
          .select()
          .from(colunas)
          .where(and(eq(colunas.quadroId, quadro.id), eq(colunas.papel, papel)))
          .orderBy(asc(colunas.ordem))
          .all()[0];
        destinos[papel] = outra?.id ?? reserva;
      }
      tx.update(quadros)
        .set({
          destinos: JSON.stringify(destinos),
          ...(quadro.reserva === colunaId ? { reserva: null } : {}),
        })
        .where(eq(quadros.id, quadro.id))
        .run();
    });
    return this.carregar(dono).find((q) => q.id === quadro.id)!;
  }

  // ── Movimento ───────────────────────────────────────────────────────────────

  /** Põe a tarefa na coluna e avisa. Em quadro do GitHub grava a coluna também em cada issue da tarefa. */
  mover(
    projetoId: string,
    tarefaId: string,
    corpo: MoverColuna,
    origem: OrigemColuna,
  ): TarefaDetalhe {
    const dono = this.dono(projetoId);
    this.tarefas.obter(dono, tarefaId);
    const quadro = this.banco
      .select()
      .from(quadros)
      .where(and(eq(quadros.id, corpo.quadroId), eq(quadros.projetoId, dono)))
      .get();
    if (!quadro) throw new NotFoundException({ mensagem: 'Quadro não encontrado.' });
    const coluna = this.banco
      .select()
      .from(colunas)
      .where(and(eq(colunas.id, corpo.colunaId), eq(colunas.quadroId, quadro.id)))
      .get();
    if (!coluna) throw new BadRequestException({ mensagem: 'A coluna não é deste quadro.' });
    const atual = this.banco
      .select()
      .from(tarefasColunas)
      .where(and(eq(tarefasColunas.tarefaId, tarefaId), eq(tarefasColunas.quadroId, quadro.id)))
      .get();
    if (atual?.colunaId === coluna.id) return this.tarefas.obter(dono, tarefaId);
    const em = new Date().toISOString();
    this.banco.transaction((tx) => {
      tx.insert(tarefasColunas)
        .values({ tarefaId, quadroId: quadro.id, colunaId: coluna.id, mudadaEm: em, origem })
        .onConflictDoUpdate({
          target: [tarefasColunas.tarefaId, tarefasColunas.quadroId],
          set: { colunaId: coluna.id, mudadaEm: em, origem },
        })
        .run();
      if (quadro.tipo === 'github') {
        tx.update(tarefasIssues)
          .set({ colunaId: coluna.id })
          .where(and(eq(tarefasIssues.tarefaId, tarefaId), eq(tarefasIssues.quadroId, quadro.id)))
          .run();
      }
    });
    const detalhe = this.tarefas.obter(dono, tarefaId);
    this.eventos.emitir({
      tipo: 'tarefa.coluna',
      projetoId: dono,
      tarefaId,
      quadroId: quadro.id,
      de: atual?.colunaId ?? null,
      para: coluna.id,
      origem,
    });
    this.eventos.emitir({ tipo: 'tarefa.atualizada', projetoId: dono, tarefa: detalhe.tarefa });
    return detalhe;
  }

  /**
   * O usuário arrasta o cartão. A coluna muda sempre; o estado só quando o papel impõe um (Pronto, Bloqueado...).
   * Arrastar para um papel sem estado (Trabalhando, revisão) não inicia agente.
   */
  async arrastar(projetoId: string, tarefaId: string, corpo: MoverColuna): Promise<TarefaDetalhe> {
    const dono = this.dono(projetoId);
    this.conferirArrastar(dono, corpo.quadroId);
    const coluna = this.banco.select().from(colunas).where(eq(colunas.id, corpo.colunaId)).get();
    const detalhe = this.mover(dono, tarefaId, corpo, 'usuario');
    const status = coluna ? STATUS_DO_PAPEL[coluna.papel as PapelColuna] : null;
    if (status && status !== detalhe.tarefa.status)
      return this.tarefas.mudarStatus(dono, tarefaId, status, 'usuario');
    return detalhe;
  }

  /**
   * Só lê: o usuário pode arrastar no quadro `quadroId`? Board em que o Bayeux não escreve dá 409 com o motivo
   * (o `arrastar` e a prévia do Bay usam a mesma regra).
   */
  conferirArrastar(projetoId: string, quadroId: string): void {
    const alvo = this.carregar(this.dono(projetoId)).find((q) => q.id === quadroId);
    // Board em que o Bayeux não escreve: mover só aqui deixaria o cartão diferente do board para sempre.
    if (alvo && !quadroEscreve(alvo))
      throw new ConflictException({
        mensagem: alvo.configurado
          ? `Só leitura: ${alvo.permissoes?.falta ?? 'falta a permissão de escrever no board.'} Mova no GitHub.`
          : 'Board sem configurar: configure na seção Board para mover.',
      });
  }

  // ── Reações aos eventos ─────────────────────────────────────────────────────

  private aoCriar(projetoId: string, tarefaId: string): void {
    const dono = this.dono(projetoId);
    this.garantirLocal(dono, false);
    for (const q of this.carregar(dono)) {
      if (q.tipo !== 'local') continue;
      if (
        this.banco
          .select()
          .from(tarefasColunas)
          .where(and(eq(tarefasColunas.tarefaId, tarefaId), eq(tarefasColunas.quadroId, q.id)))
          .get()
      )
        continue;
      const coluna = this.colunaDeEntrada(q, 'esperando', true);
      if (coluna) this.mover(dono, tarefaId, { quadroId: q.id, colunaId: coluna }, 'sistema');
    }
  }

  /** A tarefa só sai da coluna se o papel dela não bate com o novo estado (regra "fica se o papel bate"). */
  private aoMudarStatus(
    projetoId: string,
    tarefaId: string,
    para: StatusTarefa,
    origemStatus: 'usuario' | 'agente' | 'sistema',
  ): void {
    // Processo de entrega próprio (v0.14): aprovar o processo autoriza só as colunas que cada passo declara; a coluna
    // muda pelo passo ou pelo usuário, nunca pelo papel do estado. O processo padrão segue como na v0.13.
    if (this.banco.select({ padrao: tarefasProcesso.padrao }).from(tarefasProcesso).where(eq(tarefasProcesso.tarefaId, tarefaId)).get()?.padrao === false) return;
    const dono = this.dono(projetoId);
    this.garantirLocal(dono, false);
    const papel = PAPEL_DO_STATUS[para];
    for (const q of this.carregar(dono)) {
      // O board em que o Bayeux não escreve segue só o que se lê dele (polling).
      if (!quadroEscreve(q)) continue;
      const linha = this.banco
        .select()
        .from(tarefasColunas)
        .where(and(eq(tarefasColunas.tarefaId, tarefaId), eq(tarefasColunas.quadroId, q.id)))
        .get();
      if (!linha) {
        if (q.tipo !== 'local') continue;
        const coluna = this.colunaDeEntrada(q, papel, true);
        if (coluna) this.mover(dono, tarefaId, { quadroId: q.id, colunaId: coluna }, origemStatus);
        continue;
      }
      if (q.colunas.find((c) => c.id === linha.colunaId)?.papel === papel) continue;
      const destino = this.colunaDeEntrada(q, papel, false);
      if (destino) this.mover(dono, tarefaId, { quadroId: q.id, colunaId: destino }, origemStatus);
    }
  }

  // ── Internos ────────────────────────────────────────────────────────────────

  /** Projeto dono dos quadros: o próprio ou, num repositório de workspace, o workspace. */
  dono(projetoId: string): string {
    const p = buscarProjeto(this.banco, projetoId);
    return p.tipo === 'repositorio' && p.workspaceId ? p.workspaceId : p.id;
  }

  /** Um quadro do projeto dono, com as colunas. */
  obterQuadro(dono: string, quadroId: string): QuadroBoard {
    const q = this.carregar(dono).find((x) => x.id === quadroId);
    if (!q) throw new NotFoundException({ mensagem: 'Quadro não encontrado.' });
    return q;
  }

  private carregar(dono: string): QuadroBoard[] {
    const linhas = this.banco
      .select()
      .from(quadros)
      .where(eq(quadros.projetoId, dono))
      .orderBy(asc(quadros.ordem))
      .all();
    return linhas.map((l) => this.paraQuadro(l));
  }

  private paraQuadro(l: LinhaQuadro): QuadroBoard {
    const cols = this.banco
      .select()
      .from(colunas)
      .where(eq(colunas.quadroId, l.id))
      .orderBy(asc(colunas.ordem))
      .all()
      .map(paraColuna);
    return {
      id: l.id,
      projetoId: l.projetoId,
      tipo: l.tipo,
      nome: l.nome,
      ordem: l.ordem,
      project: l.project ?? null,
      url: l.url ?? null,
      configurado: l.configurado,
      destinos: destinosDe(l.destinos),
      reserva: l.reserva ?? null,
      correspondencia: CorrespondenciaCampos.catch({}).parse(JSON.parse(l.correspondencia)),
      campos: z.array(CampoBoard).catch([]).parse(JSON.parse(l.campos)),
      visoes: z.array(VisaoBoard).catch([]).parse(JSON.parse(l.visoes)),
      padrao:
        l.padrao === null ? null : PadraoBoard.nullable().catch(null).parse(JSON.parse(l.padrao)),
      permissoes:
        l.permissoes === null
          ? null
          : PermissoesBoard.nullable().catch(null).parse(JSON.parse(l.permissoes)),
      colunas: cols,
      lidoEm: l.lidoEm ?? null,
      importarNovasSozinho: l.importarNovasSozinho,
    };
  }

  /**
   * Cria o quadro local se o projeto ainda não tem nenhum quadro (migração preguiçosa: sem SQL de dados). Com
   * `preencher`, põe cada tarefa sem coluna no quadro local, na coluna de destino do papel do estado dela.
   */
  private garantirLocal(dono: string, preencher: boolean): void {
    const tem = this.banco
      .select({ id: quadros.id })
      .from(quadros)
      .where(eq(quadros.projetoId, dono))
      .get();
    if (!tem) this.criarLocal(dono);
    if (!preencher) return;
    const local = this.banco
      .select()
      .from(quadros)
      .where(and(eq(quadros.projetoId, dono), eq(quadros.tipo, 'local')))
      .orderBy(asc(quadros.ordem))
      .get();
    if (!local) return;
    const quadro = this.paraQuadro(local);
    const postas = new Set(
      this.banco
        .select({ t: tarefasColunas.tarefaId })
        .from(tarefasColunas)
        .where(eq(tarefasColunas.quadroId, local.id))
        .all()
        .map((l) => l.t),
    );
    const em = new Date().toISOString();
    for (const t of this.banco
      .select({ id: tarefas.id, status: tarefas.status })
      .from(tarefas)
      .where(eq(tarefas.projetoId, dono))
      .all()) {
      if (postas.has(t.id)) continue;
      const colunaId = this.colunaDeEntrada(
        quadro,
        PAPEL_DO_STATUS[StatusTarefa.parse(t.status)],
        true,
      );
      if (colunaId)
        this.banco
          .insert(tarefasColunas)
          .values({ tarefaId: t.id, quadroId: local.id, colunaId, mudadaEm: em, origem: 'sistema' })
          .run();
    }
  }

  private criarLocal(dono: string): void {
    const quadroId = randomUUID();
    const destinos = destinosVazios();
    const linhas: LinhaColuna[] = COLUNAS_PADRAO.map((c, ordem) => {
      const id = randomUUID();
      if (destinos[c.papel] === null) destinos[c.papel] = id;
      return {
        id,
        quadroId,
        nome: c.nome,
        cor: COR_DO_PAPEL[c.papel],
        ordem,
        papel: c.papel,
        opcaoId: null,
      };
    });
    this.banco.transaction((tx) => {
      tx.insert(quadros)
        .values({
          id: quadroId,
          projetoId: dono,
          tipo: 'local',
          nome: 'Só no Bayeux',
          ordem: 0,
          configurado: true,
          destinos: JSON.stringify(destinos),
        })
        .run();
      tx.insert(colunas).values(linhas).run();
    });
  }

  /**
   * Coluna onde a tarefa cai quando o sistema a move para o papel: o destino do quadro; destino apagado usa a
   * reserva; destino `null` não mexe (`null`). Com `primeira`, o destino `null` cai na primeira coluna do papel
   * (tarefa nova ou ainda sem coluna precisa estar em algum lugar).
   */
  private colunaDeEntrada(
    quadro: QuadroBoard,
    papel: PapelColuna,
    primeira: boolean,
  ): string | null {
    const destino = quadro.destinos[papel];
    if (destino !== null) {
      if (quadro.colunas.some((c) => c.id === destino)) return destino;
      if (quadro.reserva && quadro.colunas.some((c) => c.id === quadro.reserva))
        return quadro.reserva;
      return primeira ? (quadro.colunas.find((c) => c.papel === papel)?.id ?? null) : null;
    }
    return primeira ? (quadro.colunas.find((c) => c.papel === papel)?.id ?? null) : null;
  }

  private existeDestino(quadroId: string, colunaId: string | null): boolean {
    return (
      colunaId !== null &&
      !!this.banco
        .select({ id: colunas.id })
        .from(colunas)
        .where(and(eq(colunas.id, colunaId), eq(colunas.quadroId, quadroId)))
        .get()
    );
  }

  private quadroEditavel(projetoId: string, quadroId: string): LinhaQuadro {
    const dono = this.dono(projetoId);
    const quadro = this.banco
      .select()
      .from(quadros)
      .where(and(eq(quadros.id, quadroId), eq(quadros.projetoId, dono)))
      .get();
    if (!quadro) throw new NotFoundException({ mensagem: 'Quadro não encontrado.' });
    if (quadro.tipo === 'github') throw new BadRequestException({ mensagem: MENSAGEM_GITHUB });
    return quadro;
  }

  private colunaEditavel(
    projetoId: string,
    colunaId: string,
  ): { coluna: LinhaColuna; quadro: LinhaQuadro } {
    const coluna = this.banco.select().from(colunas).where(eq(colunas.id, colunaId)).get();
    if (!coluna) throw new NotFoundException({ mensagem: 'Coluna não encontrada.' });
    return { coluna, quadro: this.quadroEditavel(projetoId, coluna.quadroId) };
  }
}
