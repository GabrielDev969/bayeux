import { Inject, Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import type { ImportarIssuesNovas, IssueNova, TarefaDetalhe } from '@bayeux/core';
import { eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../banco/banco';
import { issuesVistas, quadros } from '../banco/schema';
import { EventosService } from '../eventos/eventos.service';
import { GithubService } from '../git/github.service';
import { IssuesService } from '../git/issues.service';
import { QuadrosService } from './quadros.service';
import { SincronizacaoBoardService } from './sincronizacao.service';

const chave = (repo: string, numero: number): string => `${repo.toLowerCase()}#${numero}`;

/**
 * Issues novas para o usuário (v0.14, desenho §10). A cada 5 voltas do polling e no foco da janela lê o board
 * (só leitura) atrás de issues abertas atribuídas ao login do usuário que ainda não viraram tarefa, avisa uma
 * vez de cada e deixa importar, dispensar ou importar sozinho (sem nunca iniciar agente).
 */
@Injectable()
export class IssuesNovasService implements OnModuleInit {
  private readonly logger = new Logger('IssuesNovas');

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly eventos: EventosService,
    private readonly github: GithubService,
    private readonly issues: IssuesService,
    private readonly quadros: QuadrosService,
    private readonly sincronizacao: SincronizacaoBoardService,
  ) {}

  onModuleInit(): void {
    this.sincronizacao.definirIssuesNovas((projetoId, quadroId) => this.verificar(projetoId, quadroId).then(() => undefined));
  }

  private quadro(projetoId: string, quadroId: string) {
    const q = this.banco.select().from(quadros).where(eq(quadros.id, quadroId)).get();
    if (!q || q.tipo !== 'github' || q.projetoId !== this.quadros.dono(projetoId))
      throw new NotFoundException({ mensagem: 'Board não encontrado.' });
    return q;
  }

  /** Issues abertas do usuário no board que ainda não viraram tarefa (sem olhar o que já foi visto). */
  private async doUsuario(project: string, projetoId: string): Promise<IssueNova[] | null> {
    const login = this.github.estado().login;
    // Sem login (GitHub não conectado) não há de quem filtrar: nada a fazer, em silêncio.
    if (!login) return null;
    const provedor = await this.github.provedor();
    const { itens } = await provedor.itensDoProject(project, { responsavel: login });
    const ligadas = this.issues.ligadas(this.quadros.dono(projetoId));
    const vistas = new Set<string>();
    const lista: IssueNova[] = [];
    for (const { issue } of itens) {
      if (issue.fechada) continue;
      if (!issue.responsaveis.some((r) => r.toLowerCase() === login.toLowerCase())) continue;
      const k = chave(issue.repo, issue.numero);
      if (vistas.has(k) || ligadas.has(k)) continue;
      vistas.add(k);
      lista.push({ repo: issue.repo, numero: issue.numero, titulo: issue.titulo, url: issue.url });
    }
    return lista;
  }

  private estados(quadroId: string): Map<string, 'avisada' | 'dispensada'> {
    return new Map(
      this.banco
        .select()
        .from(issuesVistas)
        .where(eq(issuesVistas.quadroId, quadroId))
        .all()
        .map((l) => [chave(l.repo, l.numero), l.estado]),
    );
  }

  /** Lê o board, grava as issues novas como `avisada` e avisa (evento) só das que ainda não tinham sido vistas. */
  async verificar(projetoId: string, quadroId: string): Promise<IssueNova[]> {
    const q = this.quadro(projetoId, quadroId);
    if (!q.project) return [];
    const doUsuario = await this.doUsuario(q.project, projetoId);
    if (!doUsuario) return [];
    const vistas = this.estados(q.id);
    const novas = doUsuario.filter((i) => !vistas.has(chave(i.repo, i.numero)));
    if (!novas.length) return [];
    this.banco
      .insert(issuesVistas)
      .values(novas.map((i) => ({ quadroId: q.id, repo: i.repo, numero: i.numero, estado: 'avisada' as const })))
      .onConflictDoNothing()
      .run();
    let sobrou = novas;
    if (q.importarNovasSozinho) {
      const { falhas } = await this.importarLista(projetoId, novas);
      sobrou = falhas;
    }
    if (sobrou.length)
      this.eventos.emitir({ tipo: 'board.issues-novas', projetoId: q.projetoId, quadroId: q.id, issues: sobrou });
    return novas;
  }

  /** Avisadas e ainda não importadas (a tela do quadro). */
  async listar(projetoId: string, quadroId: string): Promise<IssueNova[]> {
    const q = this.quadro(projetoId, quadroId);
    if (!q.project) return [];
    const doUsuario = (await this.doUsuario(q.project, projetoId).catch(() => null)) ?? [];
    const vistas = this.estados(q.id);
    return doUsuario.filter((i) => vistas.get(chave(i.repo, i.numero)) === 'avisada');
  }

  dispensar(projetoId: string, quadroId: string, repo: string, numero: number): void {
    const q = this.quadro(projetoId, quadroId);
    this.banco
      .insert(issuesVistas)
      .values({ quadroId: q.id, repo, numero, estado: 'dispensada' })
      .onConflictDoUpdate({ target: [issuesVistas.quadroId, issuesVistas.repo, issuesVistas.numero], set: { estado: 'dispensada' } })
      .run();
  }

  /** Importa as pedidas (ou todas as avisadas); a já ligada é pulada, e as de autor de fora seguem pedindo aprovação. */
  async importar(projetoId: string, quadroId: string, corpo: ImportarIssuesNovas): Promise<TarefaDetalhe[]> {
    const q = this.quadro(projetoId, quadroId);
    const avisadas = await this.listar(projetoId, q.id);
    const pedidas =
      'todas' in corpo
        ? avisadas
        : avisadas.filter((a) => corpo.itens.some((i) => chave(i.repo, i.numero) === chave(a.repo, a.numero)));
    const r = await this.importarLista(projetoId, pedidas, true);
    return r.tarefas;
  }

  /** Uma issue por vez: a que falha (trecho suspeito, repositório fora do workspace) não derruba as outras. */
  private async importarLista(
    projetoId: string,
    lista: IssueNova[],
    propagar = false,
  ): Promise<{ tarefas: TarefaDetalhe[]; falhas: IssueNova[] }> {
    const tarefas: TarefaDetalhe[] = [];
    const falhas: IssueNova[] = [];
    for (const i of lista) {
      try {
        tarefas.push(...(await this.issues.importar(projetoId, { issues: [{ repo: i.repo, numero: i.numero }], confirmarAchados: false, juntar: [], comFilhas: true })));
      } catch (erro) {
        if (propagar && lista.length === 1) throw erro;
        this.logger.warn(`Issue ${i.repo}#${i.numero}: ${(erro as Error).message}`);
        falhas.push(i);
      }
    }
    return { tarefas, falhas };
  }

  /** Liga ou desliga a importação sozinha das issues novas do quadro. */
  configurar(projetoId: string, quadroId: string, importarNovasSozinho: boolean): void {
    const q = this.quadro(projetoId, quadroId);
    this.banco.update(quadros).set({ importarNovasSozinho }).where(eq(quadros.id, q.id)).run();
  }
}
