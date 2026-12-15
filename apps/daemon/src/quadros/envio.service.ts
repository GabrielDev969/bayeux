import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import type {
  CamposTarefa,
  CampoBoard,
  EnviarAoGithub,
  PreviaEnvio,
  QuadroBoard,
  ResultadoEnvio,
  Tarefa,
  TipoTarefa,
} from '@bayeux/core';
import { and, eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../banco/banco';
import { quadros, tarefasIssues } from '../banco/schema';
import { FilaPorChave } from '../comum/fila';
import { ErroGithub, type ClienteGithub } from '../git/github/cliente';
import { GithubService } from '../git/github.service';
import { TarefasService } from '../tarefas/tarefas.service';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { BoardService } from './board.service';
import { destinoDaEscrita, escreverCampoDoItem, lerValores, statusDaColuna } from './escrita';
import { QuadrosService } from './quadros.service';
import { reposDoProjeto, type RepoDoProjeto } from './repos';

type LinhaIssue = typeof tarefasIssues.$inferSelect;
type Faltam = ResultadoEnvio['faltam'];

const LIMITE_CORPO = 60000;
const JA_EXISTE = /duplicat|already/i;
/** Nome do modelo de issue que combina com o tipo da tarefa. */
const MODELO_DO_TIPO: Partial<Record<TipoTarefa, RegExp>> = {
  bug: /bug/i,
  feature: /feature|funcionalidade/i,
  melhoria: /melhoria|improvement|enhancement/i,
  refatoracao: /refator/i,
  documentacao: /doc/i,
};

interface ItemDeEnvio {
  papel: 'filha' | 'raiz';
  repoId: string;
  repo: string;
  titulo: string;
  corpo: string;
  labels: string[];
  responsaveis: string[];
  milestone: number | null;
  pontos: number | null;
}

/** Enviar ao GitHub (v0.13): uma issue por repositório da tarefa, no Project, com os campos; retomável. */
@Injectable()
export class EnvioService {
  private readonly fila = new FilaPorChave();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly github: GithubService,
    private readonly quadros: QuadrosService,
    private readonly board: BoardService,
    private readonly tarefas: TarefasService,
    private readonly workspaces: WorkspacesService,
  ) {}

  /** O diálogo já preenchido: uma issue por repositório da tarefa, com as listas do GitHub para escolher. */
  async previa(projetoId: string, tarefaId: string, quadroId?: string): Promise<PreviaEnvio> {
    const dono = this.quadros.dono(projetoId);
    const tarefa = this.tarefas.obter(dono, tarefaId).tarefa;
    const lista = await this.quadros.quadros(dono);
    const github = lista.filter((q) => q.tipo === 'github');
    if (!github.length)
      throw new BadRequestException({ mensagem: 'Ligue um board do GitHub para enviar a tarefa.' });
    const quadro = quadroId ? github.find((q) => q.id === quadroId) : github[0];
    if (!quadro)
      throw new BadRequestException({
        mensagem: 'Este quadro não é um board do GitHub deste projeto.',
      });
    const colunaId = quadro.destinos.esperando ?? quadro.colunas[0]?.id;
    if (!colunaId) throw new BadRequestException({ mensagem: 'O board não tem colunas.' });
    const repos = await this.reposDaTarefa(dono, tarefa);
    const cliente = await this.github.cliente();
    const login = (await this.chamar(() => cliente.usuario())).login;
    const previa: PreviaEnvio = {
      quadroId: quadro.id,
      colunaId,
      issues: [],
      raiz: null,
      modelos: [],
      labelsDisponiveis: {},
      milestonesDisponiveis: {},
      quadros: github.map((q) => ({ id: q.id, nome: q.nome })),
    };
    const prefixo = quadro.padrao?.padraoTitulo?.replace(/\s*…\s*$/, '').trim();
    for (const r of repos) {
      const repo = r.repo!;
      const [labels, milestones, modelos] = await Promise.all([
        cliente.labelsDoRepo(repo).catch(() => []),
        cliente.milestonesDoRepo(repo).catch(() => []),
        cliente.modelosDeIssue(repo).catch(() => []),
      ]);
      const nomes = labels.map((l) => l.nome);
      previa.labelsDisponiveis[repo] = nomes;
      previa.milestonesDisponiveis[repo] = milestones;
      previa.modelos.push(...modelos.map((m) => ({ repo, ...m })));
      const doTipo = MODELO_DO_TIPO[tarefa.tipo];
      const modelo = (doTipo ? modelos.find((m) => doTipo.test(m.nome)) : undefined) ?? modelos[0];
      const corpo = modelo ? `${modelo.corpo.trimEnd()}\n\n${tarefa.prompt}` : tarefa.prompt;
      const existentes = new Set(nomes.map((n) => n.toLowerCase()));
      previa.issues.push({
        repoId: r.repoId,
        repo,
        titulo: (prefixo ? `${prefixo} ${tarefa.titulo}` : tarefa.titulo).slice(0, 256),
        corpo: corpo.slice(0, LIMITE_CORPO),
        labels: tarefa.campos.labels.filter((l) => existentes.has(l.toLowerCase())),
        pontos: tarefa.campos.pontos,
        responsaveis: [login],
        milestone: null,
      });
    }
    return previa;
  }

  async enviar(
    projetoId: string,
    tarefaId: string,
    corpo: EnviarAoGithub,
  ): Promise<ResultadoEnvio> {
    const dono = this.quadros.dono(projetoId);
    const tarefa = this.tarefas.obter(dono, tarefaId).tarefa;
    const quadro = this.quadros.obterQuadro(dono, corpo.quadroId);
    if (quadro.tipo !== 'github')
      throw new BadRequestException({ mensagem: 'Escolha um board do GitHub.' });
    if (!this.board.podeEscrever(quadro)) {
      throw new ConflictException({
        mensagem: quadro.configurado
          ? (quadro.permissoes?.falta ?? 'Sem permissão para escrever no Project.')
          : 'O board ainda não foi configurado. Confirme a configuração antes de enviar.',
      });
    }
    if (!quadro.colunas.some((c) => c.id === corpo.colunaId))
      throw new BadRequestException({ mensagem: 'A coluna não é deste board.' });
    const repos = await this.reposDaTarefa(dono, tarefa);
    const itens = this.itensDe(corpo, repos);
    const cliente = await this.github.cliente();
    // Nada é criado antes de todas as labels existirem nos repositórios.
    for (const repo of new Set(itens.map((i) => i.repo))) {
      const existentes = new Set(
        (await this.chamar(() => cliente.labelsDoRepo(repo))).map((l) => l.nome.toLowerCase()),
      );
      const faltando = [
        ...new Set(itens.filter((i) => i.repo === repo).flatMap((i) => i.labels)),
      ].filter((l) => !existentes.has(l.toLowerCase()));
      if (faltando.length)
        throw new BadRequestException({
          mensagem: `${repo} não tem a(s) label(s): ${faltando.join(', ')}. Labels só se criam no GitHub.`,
        });
    }
    return this.fila.rodar(tarefaId, () =>
      this.executar(dono, tarefa, quadro, corpo, itens, cliente),
    );
  }

  // ── Internos ────────────────────────────────────────────────────────────────

  /** Repositórios da tarefa na ordem infra → backend → frontend; todos precisam ter o GitHub. */
  private async reposDaTarefa(
    dono: string,
    tarefa: Tarefa,
  ): Promise<(RepoDoProjeto & { repo: string })[]> {
    const todos = await reposDoProjeto(this.banco, this.workspaces, dono);
    const doProjeto = todos.filter(
      (r) =>
        r.repoId === '' ||
        tarefa.repositorios.length === 0 ||
        tarefa.repositorios.includes(r.repoId),
    );
    const sem = doProjeto.filter((r) => !r.repo);
    if (sem.length || !doProjeto.length) {
      throw new BadRequestException({
        mensagem: doProjeto.length
          ? 'Um repositório da tarefa não tem remoto do GitHub (origin ou bayeux.github).'
          : 'A tarefa não tem repositório.',
      });
    }
    return doProjeto as (RepoDoProjeto & { repo: string })[];
  }

  private itensDe(corpo: EnviarAoGithub, repos: RepoDoProjeto[]): ItemDeEnvio[] {
    const doRepo = (repoId: string, repo?: string) => {
      const r = repos.find((x) => x.repoId === repoId);
      if (!r || (repo !== undefined && r.repo?.toLowerCase() !== repo.toLowerCase())) {
        throw new BadRequestException({ mensagem: 'Um dos repositórios não é desta tarefa.' });
      }
      return r.repo!;
    };
    const vistos = new Set<string>();
    const itens: ItemDeEnvio[] = corpo.issues.map((i) => {
      if (vistos.has(i.repoId))
        throw new BadRequestException({ mensagem: 'Só uma issue por repositório.' });
      vistos.add(i.repoId);
      return {
        papel: 'filha',
        repoId: i.repoId,
        repo: doRepo(i.repoId, i.repo),
        titulo: i.titulo,
        corpo: i.corpo,
        labels: i.labels,
        responsaveis: i.responsaveis,
        milestone: i.milestone,
        pontos: i.pontos,
      };
    });
    if (corpo.raiz) {
      const login = itens[0]!.responsaveis;
      itens.push({
        papel: 'raiz',
        repoId: corpo.raiz.repoId,
        repo: doRepo(corpo.raiz.repoId),
        titulo: corpo.raiz.titulo,
        corpo: corpo.raiz.corpo,
        labels: [],
        responsaveis: login,
        milestone: null,
        pontos: null,
      });
    }
    return itens;
  }

  private async executar(
    dono: string,
    tarefa: Tarefa,
    quadro: QuadroBoard,
    corpo: EnviarAoGithub,
    itens: ItemDeEnvio[],
    cliente: ClienteGithub,
  ): Promise<ResultadoEnvio> {
    const { projectId, campoStatus } = destinoDaEscrita(this.banco, quadro);
    const criadas: ResultadoEnvio['criadas'] = [];
    const faltam: Faltam = [];
    for (const item of itens) {
      await this.enviarUma({
        dono,
        tarefa,
        quadro,
        projectId: projectId!,
        campoStatus,
        colunaId: corpo.colunaId,
        item,
        cliente,
        criadas,
        faltam,
      });
    }
    if (corpo.raiz) await this.ligarSubIssues(dono, tarefa.id, itens, cliente, faltam);
    const noQuadro = this.banco
      .select()
      .from(tarefasIssues)
      .where(and(eq(tarefasIssues.tarefaId, tarefa.id), eq(tarefasIssues.quadroId, quadro.id)))
      .all();
    if (noQuadro.length)
      this.quadros.mover(
        dono,
        tarefa.id,
        { quadroId: quadro.id, colunaId: corpo.colunaId },
        'usuario',
      );
    return { tarefa: this.tarefas.obter(dono, tarefa.id), criadas, faltam };
  }

  /** Issue → grava a linha na hora → item no Project → campos; cada passo só roda se ainda não foi feito. */
  private async enviarUma(p: {
    dono: string;
    tarefa: Tarefa;
    quadro: QuadroBoard;
    projectId: string;
    campoStatus: CampoBoard | undefined;
    colunaId: string;
    item: ItemDeEnvio;
    cliente: ClienteGithub;
    criadas: ResultadoEnvio['criadas'];
    faltam: Faltam;
  }): Promise<void> {
    const { item } = p;
    const falha = (etapa: Faltam[number]['etapa'], erro: unknown) =>
      p.faltam.push({
        repo: item.repo,
        etapa,
        erro: erro instanceof Error ? erro.message : String(erro),
      });
    let linha = this.banco
      .select()
      .from(tarefasIssues)
      .where(eq(tarefasIssues.tarefaId, p.tarefa.id))
      .all()
      .find((l) => l.papel === item.papel && l.repo.toLowerCase() === item.repo.toLowerCase());
    if (!linha) {
      try {
        const nova = await p.cliente.criarIssue(item.repo, {
          titulo: item.titulo,
          corpo: item.corpo,
          labels: item.labels,
          responsaveis: item.responsaveis,
          milestone: item.milestone,
        });
        linha = {
          tarefaId: p.tarefa.id,
          projetoId: p.dono,
          repo: item.repo,
          numero: nova.numero,
          repoId: item.repoId,
          url: nova.url,
          issueId: nova.issueId,
          itemId: null,
          quadroId: null,
          pontos: item.pontos,
          papel: item.papel,
          colunaId: null,
          valores: '{}',
          sincronizadaEm: null,
          pai: null,
        };
        this.banco.insert(tarefasIssues).values(linha).run();
        p.criadas.push({ repo: item.repo, numero: nova.numero, url: nova.url });
      } catch (erro) {
        falha('issue', erro);
        return;
      }
    }
    // Ligada sem o id do nó (importada sem board) ou a um outro board: não dá para pôr neste.
    if (!linha.issueId) {
      falha(
        'project',
        new Error('issue importada sem id do GitHub; ligue o board ou use Ler de novo'),
      );
      return;
    }
    if (linha.quadroId && linha.quadroId !== p.quadro.id) {
      const outro =
        this.banco
          .select({ n: quadros.nome })
          .from(quadros)
          .where(eq(quadros.id, linha.quadroId))
          .get()?.n ?? 'outro board';
      falha('project', new Error(`já está no board ${outro} (uma issue, um board)`));
      return;
    }
    const gravar = (mudancas: Partial<LinhaIssue>) =>
      this.banco
        .update(tarefasIssues)
        .set(mudancas)
        .where(
          and(
            eq(tarefasIssues.tarefaId, p.tarefa.id),
            eq(tarefasIssues.repo, linha!.repo),
            eq(tarefasIssues.numero, linha!.numero),
          ),
        )
        .run();
    let itemId = linha.itemId;
    if (!itemId) {
      try {
        itemId = await p.cliente.adicionarAoProject(p.projectId, linha.issueId);
        gravar({ itemId, quadroId: p.quadro.id, sincronizadaEm: new Date().toISOString() });
      } catch (erro) {
        falha('project', erro);
        return;
      }
    }
    const chave = { tarefaId: p.tarefa.id, repo: linha.repo, numero: linha.numero };
    const valores = lerValores(this.banco, chave);
    const coluna = p.quadro.colunas.find((c) => c.id === p.colunaId)!;
    for (const [campo, valor] of this.camposDe(
      p.tarefa.campos,
      p.quadro,
      p.campoStatus,
      statusDaColuna(p.campoStatus, coluna),
      item.pontos,
    )) {
      // Só pula o que o GitHub já tem igual; mudou a coluna ou o campo, escreve de novo.
      if (valores[campo.id]?.valor === String(valor)) continue;
      try {
        await escreverCampoDoItem({
          banco: this.banco,
          cliente: p.cliente,
          projectId: p.projectId,
          itemId,
          chave,
          campo,
          valor,
        });
      } catch (erro) {
        falha('campos', erro);
        return;
      }
    }
    gravar({ colunaId: p.colunaId });
  }

  /** Campos a escrever, na ordem: Status, depois os da correspondência que a tarefa preencheu. */
  private camposDe(
    c: CamposTarefa,
    quadro: QuadroBoard,
    status: CampoBoard | undefined,
    nomeDaColuna: string,
    pontos: number | null,
  ): [CampoBoard, string | number][] {
    const lista: [CampoBoard | undefined, string | number | null][] = [
      [status, nomeDaColuna],
      [this.porId(quadro, quadro.correspondencia.prioridade), c.prioridade],
      [this.porId(quadro, quadro.correspondencia.tamanho), c.tamanho],
      [this.porId(quadro, quadro.correspondencia.entrega), c.entrega],
      [this.porId(quadro, quadro.correspondencia.inicio), c.inicio],
      [this.porId(quadro, quadro.correspondencia.tipoNoBoard), c.tipoNoBoard],
      [this.porId(quadro, quadro.correspondencia.pontos), pontos],
    ];
    return lista.filter((x): x is [CampoBoard, string | number] => !!x[0] && x[1] !== null);
  }

  private porId(quadro: QuadroBoard, id: string | undefined): CampoBoard | undefined {
    return id ? quadro.campos.find((c) => c.id === id) : undefined;
  }

  /** Cada filha vira sub-issue da raiz; refazer é inofensivo (o GitHub responde "já existe"). */
  private async ligarSubIssues(
    dono: string,
    tarefaId: string,
    itens: ItemDeEnvio[],
    cliente: ClienteGithub,
    faltam: Faltam,
  ): Promise<void> {
    const linhas = this.banco
      .select()
      .from(tarefasIssues)
      .where(and(eq(tarefasIssues.tarefaId, tarefaId), eq(tarefasIssues.projetoId, dono)))
      .all();
    const raiz = linhas.find((l) => l.papel === 'raiz' && l.issueId);
    if (!raiz) return;
    for (const item of itens.filter((i) => i.papel === 'filha')) {
      const filha = linhas.find(
        (l) => l.papel === 'filha' && l.repo.toLowerCase() === item.repo.toLowerCase() && l.issueId,
      );
      if (!filha) continue;
      try {
        await cliente.adicionarSubIssue(raiz.issueId, filha.issueId);
      } catch (erro) {
        // "Já é sub-issue desta raiz" vale; "já tem outro pai" é falha.
        if (
          erro instanceof ErroGithub &&
          JA_EXISTE.test(erro.message) &&
          !/parent/i.test(erro.message)
        )
          continue;
        faltam.push({
          repo: item.repo,
          etapa: 'sub-issue',
          erro: erro instanceof Error ? erro.message : String(erro),
        });
      }
    }
  }

  private async chamar<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (erro) {
      if (erro instanceof ErroGithub) throw new BadRequestException({ mensagem: erro.message });
      throw erro;
    }
  }
}
