import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  COR_DO_PAPEL,
  OrigemTarefa,
  PAPEIS_COLUNA,
  PAPEL_DO_STATUS,
  StatusTarefa,
  projectDoLink,
  type ConfigurarBoard,
  type PapelColuna,
  type PadraoBoard,
  type PermissoesBoard,
  type PropostaBoard,
  type CampoLidoDoBoard,
  type QuadroBoard,
  type ResultadoLeituraBoard,
} from '@bayeux/core';
import { and, asc, eq, isNotNull, isNull, max } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { BANCO, type Banco } from '../banco/banco';
import { colunas, quadros, tarefas, tarefasColunas, tarefasIssues } from '../banco/schema';
import {
  ErroGithub,
  type ClienteGithub,
  type ItemProject,
  type ProjectLido,
} from '../git/github/cliente';
import { FilaPorChave } from '../comum/fila';
import { GithubService } from '../git/github.service';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { type ContextoBoard } from './campos-do-item';
import { colunaDoStatus, destinoDaEscrita } from './escrita';
import { propor } from './proposta';
import { QuadrosService, quadroEscreve } from './quadros.service';
import { reposDoProjeto } from './repos';

type LinhaQuadro = typeof quadros.$inferSelect;
type LinhaColuna = typeof colunas.$inferSelect;

const RECENTES = 30;
const PREFIXO_TITULO = /^\s*\[[^\]]+\]/;

/** Ligar, configurar e ler de novo os boards do GitHub Projects (v0.13). */
export const JA_LIGADO = 'Este board já está ligado.';

/** `dono/número` do link colado (ou já nesse formato); 400 quando não é um Project. */
function projectValido(link: string): string {
  const project = projectDoLink(link);
  if (!/^[^/\s]+\/\d+$/.test(project))
    throw new BadRequestException({ mensagem: 'Link de Project inválido. Cole o endereço do board no GitHub.' });
  return project;
}

@Injectable()
export class BoardService {
  private readonly filaLigar = new FilaPorChave();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly github: GithubService,
    private readonly quadros: QuadrosService,
    private readonly workspaces: WorkspacesService,
  ) {}

  /** `escrever` só vale com o board configurado. */
  podeEscrever(quadro: Pick<QuadroBoard, 'configurado' | 'permissoes'>): boolean {
    return quadroEscreve({ ...quadro, tipo: 'github' });
  }

  /** Liga o board. Um ligar por vez em cada projeto dono: o duplo clique não liga o mesmo Project duas vezes. */
  ligar(projetoId: string, corpo: { link: string }): Promise<ResultadoLeituraBoard> {
    const dono = this.quadros.dono(projetoId);
    return this.filaLigar.rodar(dono, () => this.ligarAgora(dono, corpo));
  }

  private async ligarAgora(dono: string, corpo: { link: string }): Promise<ResultadoLeituraBoard> {
    const project = projectValido(corpo.link);
    await this.quadros.quadros(dono);
    if (this.jaLigado(dono, project)) throw new ConflictException({ mensagem: JA_LIGADO });
    const cliente = await this.github.cliente();
    const lido = await this.chamar(() => cliente.lerProject(project));
    const nomes = lido.campoStatus?.opcoes ?? [];
    const proposta = propor(
      nomes.map((o) => ({ id: o.id, nome: o.nome })),
      lido.campos,
    );
    // `propor` recebe o id da opção; as colunas ganham id próprio e a proposta é regravada com eles.
    const idDaOpcao = new Map(nomes.map((o) => [o.id, randomUUID()]));
    const papelDe = new Map(proposta.papeis.map((p) => [p.colunaId, p.papel]));
    const traduz = (id: string | null) => (id === null ? null : (idDaOpcao.get(id) ?? null));
    const quadroId = randomUUID();
    const ordem =
      (this.banco
        .select({ m: max(quadros.ordem) })
        .from(quadros)
        .where(eq(quadros.projetoId, dono))
        .get()?.m ?? 0) + 1;
    const linhas: LinhaColuna[] = nomes.map((o, i) => ({
      id: idDaOpcao.get(o.id)!,
      quadroId,
      nome: o.nome,
      cor: COR_DO_PAPEL[papelDe.get(o.id)!],
      ordem: i,
      papel: papelDe.get(o.id)!,
      opcaoId: o.id,
    }));
    const { itens } = await this.chamar(() => cliente.itensDoProject(project, {}));
    const [padrao, permissoes] = await Promise.all([
      this.lerPadrao(dono, cliente, itens),
      this.lerPermissoes(cliente, lido),
    ]);
    const destinos = Object.fromEntries(
      PAPEIS_COLUNA.map((p) => [p, traduz(proposta.destinos[p])]),
    );
    const correspondencia = proposta.correspondencia;
    this.banco.transaction((tx) => {
      tx.insert(quadros)
        .values({
          id: quadroId,
          projetoId: dono,
          tipo: 'github',
          nome: lido.titulo,
          ordem,
          project,
          url: lido.url,
          projectNodeId: lido.id,
          campoStatusId: lido.campoStatus?.id ?? null,
          configurado: false,
          destinos: JSON.stringify(destinos),
          reserva: traduz(proposta.reserva),
          correspondencia: JSON.stringify(correspondencia),
          campos: JSON.stringify(lido.campos),
          visoes: JSON.stringify(lido.visoes),
          padrao: JSON.stringify(padrao),
          permissoes: JSON.stringify(permissoes),
          lidoEm: new Date().toISOString(),
        })
        .run();
      if (linhas.length) tx.insert(colunas).values(linhas).run();
    });
    const avisos = await this.ligarTarefas(dono, quadroId, linhas, lido, correspondencia.pontos);
    return { quadro: this.quadro(dono, quadroId), avisos };
  }

  /**
   * Lê o Project do link sem ligar nada (a prévia do Bay antes do "Ligar"): título, endereço, as colunas
   * do Status e se o board já está ligado ao projeto. Mesmas regras de link do `ligar`.
   */
  async lerParaLigar(
    projetoId: string,
    link: string,
  ): Promise<{ project: string; titulo: string; url: string; colunas: string[]; jaLigado: boolean }> {
    const dono = this.quadros.dono(projetoId);
    const project = projectValido(link);
    const jaLigado = this.jaLigado(dono, project);
    const cliente = await this.github.cliente();
    const lido = await this.chamar(() => cliente.lerProject(project));
    return { project, titulo: lido.titulo, url: lido.url, colunas: (lido.campoStatus?.opcoes ?? []).map((o) => o.nome), jaLigado };
  }

  /** O Project já está ligado a um quadro do projeto dono. */
  private jaLigado(dono: string, project: string): boolean {
    return this.banco
      .select({ project: quadros.project })
      .from(quadros)
      .where(and(eq(quadros.projetoId, dono), eq(quadros.tipo, 'github')))
      .all()
      .some((q) => q.project?.toLowerCase() === project.toLowerCase());
  }

  async proposta(projetoId: string, quadroId: string): Promise<PropostaBoard> {
    const q = this.quadro(this.quadros.dono(projetoId), quadroId);
    const local = (await this.quadros.quadros(projetoId)).find((x) => x.tipo === 'local');
    return propor(q.colunas, q.campos, local);
  }

  async configurar(
    projetoId: string,
    quadroId: string,
    corpo: ConfigurarBoard,
  ): Promise<QuadroBoard> {
    const dono = this.quadros.dono(projetoId);
    const linha = this.linhaGithub(dono, quadroId);
    const ids = new Set(
      this.banco
        .select({ id: colunas.id })
        .from(colunas)
        .where(eq(colunas.quadroId, linha.id))
        .all()
        .map((c) => c.id),
    );
    const alheia = [
      ...corpo.papeis.map((p) => p.colunaId),
      ...Object.values(corpo.destinos),
      corpo.reserva,
    ].find((id) => id !== null && !ids.has(id));
    if (alheia) throw new BadRequestException({ mensagem: 'Uma das colunas não é deste board.' });
    this.banco.transaction((tx) => {
      for (const p of corpo.papeis)
        tx.update(colunas)
          .set({ papel: p.papel, cor: COR_DO_PAPEL[p.papel] })
          .where(eq(colunas.id, p.colunaId))
          .run();
      tx.update(quadros)
        .set({
          destinos: JSON.stringify(corpo.destinos),
          reserva: corpo.reserva,
          correspondencia: JSON.stringify(corpo.correspondencia),
          configurado: true,
        })
        .where(eq(quadros.id, linha.id))
        .run();
    });
    // Só na primeira configuração: depois, o Bayeux já escreve no board e a coluna dele (e as escritas
    // pendentes) vale; reconfigurar não pode desfazer um movimento ainda a caminho do board.
    if (!linha.configurado) await this.reporColunas(dono, quadroId);
    return this.quadro(dono, quadroId);
  }

  /**
   * Põe cada tarefa ligada ao quadro na coluna do Status que o board tem agora (origem `board`, sem eco). Antes
   * de configurar o Bayeux não escreve no board, então a coluna dele é a que vale. Sem conseguir ler, fica como
   * está: a próxima volta do polling acerta.
   */
  private async reporColunas(dono: string, quadroId: string): Promise<void> {
    const ligadas = this.banco
      .select()
      .from(tarefasIssues)
      .where(and(eq(tarefasIssues.quadroId, quadroId), isNotNull(tarefasIssues.itemId)))
      .all();
    if (!ligadas.length) return;
    const quadro = this.quadros.obterQuadro(dono, quadroId);
    const { campoStatus } = destinoDaEscrita(this.banco, quadro);
    let itens: ItemProject[];
    try {
      itens = (await (await this.github.cliente()).itensPorIds(ligadas.map((l) => l.itemId!)))
        .itens;
    } catch {
      return;
    }
    const porItem = new Map(itens.map((i) => [i.itemId, i]));
    const porTarefa = new Map<string, { coluna: string; em: string }>();
    for (const l of ligadas) {
      const item = porItem.get(l.itemId!);
      if (!item || !campoStatus) continue;
      const valor = item.valores[campoStatus.id];
      const coluna = colunaDoStatus(quadro, campoStatus, valor?.valor ?? null);
      if (!coluna) continue;
      this.banco
        .update(tarefasIssues)
        .set({ colunaId: coluna.id, valores: JSON.stringify(item.valores) })
        .where(
          and(
            eq(tarefasIssues.tarefaId, l.tarefaId),
            eq(tarefasIssues.repo, l.repo),
            eq(tarefasIssues.numero, l.numero),
          ),
        )
        .run();
      // Várias issues: vale o Status mudado mais recentemente (como no polling).
      const antes = porTarefa.get(l.tarefaId);
      const em = valor?.atualizadoEm ?? '';
      if (!antes || em > antes.em) porTarefa.set(l.tarefaId, { coluna: coluna.id, em });
    }
    for (const [tarefaId, { coluna }] of porTarefa)
      this.quadros.mover(dono, tarefaId, { quadroId, colunaId: coluna }, 'board');
  }

  async lerDeNovo(projetoId: string, quadroId: string): Promise<ResultadoLeituraBoard> {
    const dono = this.quadros.dono(projetoId);
    const linha = this.linhaGithub(dono, quadroId);
    const cliente = await this.github.cliente();
    const lido = await this.chamar(() => cliente.lerProject(linha.project!));
    const opcoes = lido.campoStatus?.opcoes ?? [];
    const atuais = this.banco
      .select()
      .from(colunas)
      .where(eq(colunas.quadroId, linha.id))
      .orderBy(asc(colunas.ordem))
      .all();
    const avisos: string[] = [];
    const quadroAntes = this.quadro(dono, quadroId);
    const proposta = propor(
      opcoes.map((o) => ({ id: o.id, nome: o.nome })),
      lido.campos,
    );
    const papelProposto = new Map(proposta.papeis.map((p) => [p.colunaId, p.papel]));
    const porOpcao = new Map(atuais.filter((c) => c.opcaoId).map((c) => [c.opcaoId!, c]));
    const sumidas = atuais.filter((c) => c.opcaoId && !opcoes.some((o) => o.id === c.opcaoId));
    const { itens } = await this.chamar(() => cliente.itensDoProject(linha.project!, {}));
    const [padrao, permissoes] = await Promise.all([
      this.lerPadrao(dono, cliente, itens),
      this.lerPermissoes(cliente, lido),
    ]);

    this.banco.transaction((tx) => {
      opcoes.forEach((o, i) => {
        const c = porOpcao.get(o.id);
        if (c) {
          tx.update(colunas).set({ nome: o.nome, ordem: i }).where(eq(colunas.id, c.id)).run();
        } else {
          const papel = papelProposto.get(o.id)!;
          tx.insert(colunas)
            .values({
              id: randomUUID(),
              quadroId: linha.id,
              nome: o.nome,
              cor: COR_DO_PAPEL[papel],
              ordem: i,
              papel,
              opcaoId: o.id,
            })
            .run();
        }
      });
    });
    // Tarefas das colunas sumidas vão ao destino do papel (ou à reserva) antes de a coluna sair.
    const idsSumidas = new Set(sumidas.map((s) => s.id));
    const noBoard = this.quadro(dono, quadroId);
    const depois = { ...noBoard, colunas: noBoard.colunas.filter((c) => !idsSumidas.has(c.id)) };
    for (const s of sumidas) {
      const papel = s.papel as PapelColuna;
      const destino = this.destinoDe(depois, quadroAntes, papel, s.id);
      const ocupantes = this.banco
        .select()
        .from(tarefasColunas)
        .where(and(eq(tarefasColunas.quadroId, linha.id), eq(tarefasColunas.colunaId, s.id)))
        .all();
      for (const o of ocupantes) {
        if (destino)
          this.quadros.mover(dono, o.tarefaId, { quadroId: linha.id, colunaId: destino }, 'board');
        else
          this.banco
            .delete(tarefasColunas)
            .where(
              and(eq(tarefasColunas.tarefaId, o.tarefaId), eq(tarefasColunas.quadroId, linha.id)),
            )
            .run();
      }
      if (ocupantes.length)
        avisos.push(
          `${ocupantes.length} tarefa(s) saíram de ${s.nome}, que não existe mais no board`,
        );
    }
    this.banco.transaction((tx) => {
      const destinos = { ...quadroAntes.destinos } as Record<PapelColuna, string | null>;
      for (const s of sumidas)
        tx.update(tarefasIssues)
          .set({ colunaId: null })
          .where(and(eq(tarefasIssues.quadroId, linha.id), eq(tarefasIssues.colunaId, s.id)))
          .run();
      for (const p of PAPEIS_COLUNA) {
        if (destinos[p] !== null && idsSumidas.has(destinos[p]!))
          destinos[p] = this.destinoDe(depois, quadroAntes, p, destinos[p]!);
      }
      const reserva = linha.reserva && idsSumidas.has(linha.reserva) ? null : linha.reserva;
      for (const s of sumidas) tx.delete(colunas).where(eq(colunas.id, s.id)).run();
      tx.update(quadros)
        .set({
          nome: lido.titulo,
          url: lido.url,
          campoStatusId: lido.campoStatus?.id ?? null,
          destinos: JSON.stringify(destinos),
          reserva,
          campos: JSON.stringify(lido.campos),
          visoes: JSON.stringify(lido.visoes),
          padrao: JSON.stringify(padrao),
          permissoes: JSON.stringify(permissoes),
          lidoEm: new Date().toISOString(),
        })
        .where(eq(quadros.id, linha.id))
        .run();
    });
    // Religa as issues das tarefas que estão no board e ficaram fora dele (saíram e voltaram, ou ligadas depois).
    const cols = this.banco.select().from(colunas).where(eq(colunas.quadroId, linha.id)).all();
    const pontos = this.quadros.obterQuadro(dono, quadroId).correspondencia.pontos;
    avisos.push(...(await this.ligarTarefas(dono, linha.id, cols, lido, pontos)));
    return { quadro: this.quadro(dono, quadroId), avisos };
  }

  tirar(projetoId: string, quadroId: string): void {
    const dono = this.quadros.dono(projetoId);
    const linha = this.linhaGithub(dono, quadroId);
    this.banco.transaction((tx) => {
      tx.update(tarefasIssues)
        .set({ quadroId: null, colunaId: null })
        .where(eq(tarefasIssues.quadroId, linha.id))
        .run();
      tx.delete(tarefasColunas).where(eq(tarefasColunas.quadroId, linha.id)).run();
      tx.delete(colunas).where(eq(colunas.quadroId, linha.id)).run();
      tx.delete(quadros).where(eq(quadros.id, linha.id)).run();
    });
  }

  /** Primeiro quadro do projeto (ou do workspace dele) ligado a um Project do GitHub; `null` sem board. */
  quadroGithub(projetoId: string): QuadroBoard | null {
    const dono = this.quadros.dono(projetoId);
    const linha = this.banco
      .select({ id: quadros.id })
      .from(quadros)
      .where(and(eq(quadros.projetoId, dono), eq(quadros.tipo, 'github')))
      .orderBy(asc(quadros.ordem))
      .get();
    return linha ? this.quadros.obterQuadro(dono, linha.id) : null;
  }

  /** Como ler os itens do quadro: a correspondência dos campos e o campo Status. */
  contextoDoQuadro(quadro: QuadroBoard): ContextoBoard {
    const statusId =
      this.banco
        .select({ s: quadros.campoStatusId })
        .from(quadros)
        .where(eq(quadros.id, quadro.id))
        .get()?.s ?? null;
    return {
      project: quadro.project!,
      statusId,
      correspondencia: quadro.correspondencia,
      campos: quadro.campos,
    };
  }

  /** Grava os campos do board sem correspondência (só para exibir) da tarefa. */
  gravarCamposDoBoard(tarefaId: string, lista: CampoLidoDoBoard[]): void {
    this.banco
      .update(tarefas)
      .set({ camposDoBoard: JSON.stringify(lista) })
      .where(eq(tarefas.id, tarefaId))
      .run();
  }

  /** Liga uma issue que não é item de board à tarefa: sem item nem quadro, só para saber que ela já foi importada. */
  ligarIssue(p: {
    dono: string;
    tarefaId: string;
    repoId: string;
    repo: string;
    numero: number;
    url: string;
    papel: 'filha' | 'raiz';
    /** Issue pai, `dono/repo#numero`. */
    pai?: string | null;
  }): void {
    this.banco
      .insert(tarefasIssues)
      .values({
        tarefaId: p.tarefaId,
        projetoId: p.dono,
        repo: p.repo,
        numero: p.numero,
        repoId: p.repoId,
        url: p.url,
        issueId: '',
        itemId: null,
        quadroId: null,
        pontos: null,
        papel: p.papel,
        colunaId: null,
        valores: '{}',
        sincronizadaEm: null,
        pai: p.pai ?? null,
      })
      .onConflictDoNothing()
      .run();
  }

  /**
   * Liga o item do Project à tarefa: linha em `tarefas_issues` (com os valores lidos) e, havendo coluna, a coluna
   * da tarefa no quadro. Uma linha que já existe só muda se for desta tarefa e estiver fora de qualquer quadro.
   */
  ligarItem(p: {
    dono: string;
    quadroId: string;
    tarefaId: string;
    repoId: string;
    item: ItemProject;
    colunaId: string | null;
    pontos: number | null;
    papel: 'filha' | 'raiz';
    /** Issue pai, `dono/repo#numero`; ausente não muda o que está gravado. */
    pai?: string | null;
    em?: string;
  }): void {
    const em = p.em ?? new Date().toISOString();
    const valores = JSON.stringify(p.item.valores);
    this.banco.transaction((tx) => {
      const gravada = tx
        .insert(tarefasIssues)
        .values({
          tarefaId: p.tarefaId,
          projetoId: p.dono,
          repo: p.item.issue.repo,
          numero: p.item.issue.numero,
          repoId: p.repoId,
          url: p.item.issue.url,
          issueId: p.item.issue.issueId,
          itemId: p.item.itemId,
          quadroId: p.quadroId,
          pontos: p.pontos,
          papel: p.papel,
          colunaId: p.colunaId,
          valores,
          sincronizadaEm: em,
          pai: p.pai ?? null,
        })
        .onConflictDoUpdate({
          target: [tarefasIssues.projetoId, tarefasIssues.repo, tarefasIssues.numero],
          set: {
            quadroId: p.quadroId,
            itemId: p.item.itemId,
            issueId: p.item.issue.issueId,
            pontos: p.pontos,
            colunaId: p.colunaId,
            valores,
            sincronizadaEm: em,
          },
          setWhere: and(eq(tarefasIssues.tarefaId, p.tarefaId), isNull(tarefasIssues.quadroId)),
        })
        .run();
      // A issue é de outra tarefa (ou já está noutro board): esta tarefa não entra no quadro por ela.
      if (p.colunaId && gravada.changes > 0)
        tx.insert(tarefasColunas)
          .values({
            tarefaId: p.tarefaId,
            quadroId: p.quadroId,
            colunaId: p.colunaId,
            mudadaEm: em,
            origem: 'board',
          })
          .onConflictDoNothing()
          .run();
    });
  }

  // ── Internos ────────────────────────────────────────────────────────────────

  /**
   * Coluna para onde vão as tarefas de uma coluna que saiu: o destino do papel (se ele não é a própria coluna
   * sumida), outra coluna do papel, a reserva. `null` quando nada serve.
   */
  private destinoDe(
    depois: Pick<QuadroBoard, 'colunas'>,
    antes: QuadroBoard,
    papel: PapelColuna,
    sumida: string,
  ): string | null {
    const existe = (id: string | null) =>
      id !== null && depois.colunas.some((c) => c.id === id) ? id : null;
    const doPapel =
      existe(antes.destinos[papel] === sumida ? null : antes.destinos[papel]) ??
      depois.colunas.find((c) => c.papel === papel)?.id ??
      null;
    if (doPapel) return doPapel;
    return existe(antes.reserva);
  }

  private quadro(dono: string, quadroId: string): QuadroBoard {
    const q = this.banco
      .select({ id: quadros.id })
      .from(quadros)
      .where(and(eq(quadros.id, quadroId), eq(quadros.projetoId, dono)))
      .get();
    if (!q) throw new NotFoundException({ mensagem: 'Quadro não encontrado.' });
    return this.quadros.obterQuadro(dono, quadroId);
  }

  private linhaGithub(dono: string, quadroId: string): LinhaQuadro {
    const linha = this.banco
      .select()
      .from(quadros)
      .where(and(eq(quadros.id, quadroId), eq(quadros.projetoId, dono)))
      .get();
    if (!linha) throw new NotFoundException({ mensagem: 'Quadro não encontrado.' });
    if (linha.tipo !== 'github' || !linha.project)
      throw new BadRequestException({ mensagem: 'Este quadro é local, não um board do GitHub.' });
    return linha;
  }

  private async chamar<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (erro) {
      if (erro instanceof ErroGithub) throw new BadRequestException({ mensagem: erro.message });
      throw erro;
    }
  }

  private async lerPermissoes(cliente: ClienteGithub, lido: ProjectLido): Promise<PermissoesBoard> {
    const escopos = await cliente.escopos().catch(() => null);
    const comProject = escopos === null || escopos.includes('project');
    const escrever = lido.podeEscrever && comProject;
    let falta: string | null = null;
    if (!comProject)
      falta = `O token precisa da permissão project (hoje tem ${escopos!.filter((e) => /project/.test(e)).join(', ') || 'nenhuma de project'}).`;
    else if (!lido.podeEscrever)
      falta =
        escopos === null
          ? 'O GitHub App precisa de Organization projects: read & write, instalado na organização.'
          : 'Este usuário não pode editar o Project.';
    return { ler: true, escrever, falta };
  }

  private async lerPadrao(
    dono: string,
    cliente: ClienteGithub,
    itens: ItemProject[],
  ): Promise<PadraoBoard> {
    const padrao: PadraoBoard = { labels: [], milestones: [], modelos: [], padraoTitulo: null };
    const repos = (await reposDoProjeto(this.banco, this.workspaces, dono)).filter((r) => r.repo);
    for (const r of repos) {
      const repo = r.repo!;
      const [labels, milestones, modelos] = await Promise.all([
        cliente.labelsDoRepo(repo).catch(() => []),
        cliente.milestonesDoRepo(repo).catch(() => []),
        cliente.modelosDeIssue(repo).catch(() => []),
      ]);
      padrao.labels.push(...labels.map((l) => ({ repo, ...l })));
      padrao.milestones.push(...milestones.map((m) => ({ repo, ...m })));
      padrao.modelos.push(...modelos.map((m) => ({ repo, ...m })));
    }
    const recentes = [...itens]
      .sort((a, b) => (b.issue.criadaEm ?? '').localeCompare(a.issue.criadaEm ?? ''))
      .slice(0, RECENTES);
    if (
      recentes.length &&
      recentes.filter((i) => PREFIXO_TITULO.test(i.issue.titulo)).length * 2 >= recentes.length
    )
      padrao.padraoTitulo = '[Tema] …';
    return padrao;
  }

  /** Tarefas já importadas cuja issue está no board entram nele, na coluna do Status lido. */
  private async ligarTarefas(
    dono: string,
    quadroId: string,
    cols: LinhaColuna[],
    lido: ProjectLido,
    campoPontos: string | undefined,
  ): Promise<string[]> {
    const repos = await reposDoProjeto(this.banco, this.workspaces, dono);
    const idDoStatus = lido.campoStatus?.id;
    const linhas = this.banco
      .select({ id: tarefas.id, origem: tarefas.origem, status: tarefas.status })
      .from(tarefas)
      .where(eq(tarefas.projetoId, dono))
      .all();
    const soltas = this.banco
      .select()
      .from(tarefasIssues)
      .where(and(eq(tarefasIssues.projetoId, dono), isNull(tarefasIssues.quadroId)))
      .all();
    const em = new Date().toISOString();
    const emOutroBoard = new Map<string, number>();
    const pontosDe = (item: ItemProject) => {
      const bruto = campoPontos ? Number(item.valores[campoPontos]?.valor) : NaN;
      return Number.isFinite(bruto) ? bruto : null;
    };
    const porTarefa = new Map<
      string,
      Map<
        string,
        {
          repo: string;
          numero: number;
          repoId: string | null;
          papel: 'filha' | 'raiz';
          daOrigem: boolean;
        }
      >
    >();
    for (const l of linhas) {
      // Candidatas da tarefa: a issue de `origem` (v0.9) e toda linha dela ainda fora de board.
      const candidatas = new Map<
        string,
        {
          repo: string;
          numero: number;
          repoId: string | null;
          papel: 'filha' | 'raiz';
          daOrigem: boolean;
        }
      >();
      const o = l.origem === null ? null : OrigemTarefa.safeParse(JSON.parse(l.origem));
      if (o?.success)
        candidatas.set(`${o.data.repo.toLowerCase()}#${o.data.numero}`, {
          repo: o.data.repo,
          numero: o.data.numero,
          repoId: null,
          papel: 'filha',
          daOrigem: true,
        });
      for (const s of soltas.filter((x) => x.tarefaId === l.id)) {
        const chave = `${s.repo.toLowerCase()}#${s.numero}`;
        const antes = candidatas.get(chave);
        candidatas.set(chave, {
          repo: s.repo,
          numero: s.numero,
          repoId: s.repoId,
          papel: s.papel,
          daOrigem: antes?.daOrigem ?? false,
        });
      }
      porTarefa.set(l.id, candidatas);
    }
    // Só os itens destas issues, lidos pela issue: o board pode ter milhares de itens.
    const pedidas = [...porTarefa.values()].flatMap((c) => [...c.values()]);
    const porItem = new Map<string, ItemProject>();
    const avisos: string[] = [];
    // O board já está ligado: falhar aqui não pode desfazer isso. O que não deu para ler fica para Ler de novo.
    if (pedidas.length) {
      try {
        const cliente = await this.github.cliente();
        const { itens, semAcesso } = await cliente.itensDasIssues(lido.id, pedidas);
        for (const i of itens) porItem.set(`${i.issue.repo.toLowerCase()}#${i.issue.numero}`, i);
        if (semAcesso.length)
          avisos.push(
            `Não consegui ler ${semAcesso.length} issue(s) (sem acesso: ${[...new Set(semAcesso.map((x) => x.repo))].join(', ')}); dê acesso e use Ler de novo.`,
          );
      } catch (erro) {
        avisos.push(
          `Não consegui ler ${pedidas.length} issue(s) das tarefas (${erro instanceof Error ? erro.message : String(erro)}); use Ler de novo.`,
        );
      }
    }
    for (const l of linhas) {
      const candidatas = porTarefa.get(l.id)!;
      for (const [chave, c] of candidatas) {
        const item = porItem.get(chave);
        if (!item) continue;
        const status = idDoStatus ? item.valores[idDoStatus]?.valor : null;
        const coluna =
          (status ? cols.find((x) => x.nome === status) : undefined) ??
          cols.find(
            (x) => x.papel === PAPEL_DO_STATUS[StatusTarefa.catch('na-fila').parse(l.status)],
          );
        const repoId =
          c.repoId ??
          (
            repos.find((r) => r.repo?.toLowerCase() === c.repo.toLowerCase()) ??
            (repos.length === 1 && repos[0]!.repoId === '' ? repos[0] : undefined)
          )?.repoId;
        if (repoId === undefined) continue;
        const existente = this.banco
          .select({ quadroId: tarefasIssues.quadroId })
          .from(tarefasIssues)
          .where(
            and(
              eq(tarefasIssues.projetoId, dono),
              eq(tarefasIssues.repo, item.issue.repo),
              eq(tarefasIssues.numero, item.issue.numero),
            ),
          )
          .get();
        // Uma issue só tem um board (v0.13): a que já está noutro fica nele.
        if (existente?.quadroId && existente.quadroId !== quadroId) {
          const nome =
            this.banco
              .select({ n: quadros.nome })
              .from(quadros)
              .where(eq(quadros.id, existente.quadroId))
              .get()?.n ?? 'outro board';
          emOutroBoard.set(nome, (emOutroBoard.get(nome) ?? 0) + 1);
          continue;
        }
        this.ligarItem({
          dono,
          quadroId,
          tarefaId: l.id,
          repoId,
          item,
          colunaId: coluna?.id ?? null,
          pontos: pontosDe(item),
          papel: c.papel,
          em,
        });
      }
    }
    return [
      ...avisos,
      ...[...emOutroBoard].map(
        ([nome, n]) => `${n} issue(s) já estão ligadas ao board ${nome} e ficam nele.`,
      ),
    ];
  }
}
