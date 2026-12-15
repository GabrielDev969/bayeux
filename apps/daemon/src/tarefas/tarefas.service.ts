import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  ARQUIVO_DA_ETAPA,
  CODIGO_TAREFA,
  Complexidade,
  DetalhesTarefa,
  ETAPAS,
  ETAPAS_BASE,
  TIPO_DA_ETAPA,
  TipoEtapa,
  ehEtapaEmbutida,
  rotuloPadraoDaEtapa,
  Esforco,
  ModeloAgente,
  LocalTarefa,
  MudancaStatus,
  NomeEtapa,
  etapaBase,
  OrigemTarefa,
  ResultadoEtapa,
  type MudarEquipeTarefa,
  type OrigemStatus,
  StatusEtapa,
  StatusTarefa,
  codigoDaTarefa,
  tarefaDeAcompanhamento,
  CamposTarefa,
  CampoLidoDoBoard,
  OrigemColuna,
  type ColunaDaTarefa,
  type EditarCamposTarefa,
  type FilhaDaTarefa,
  type IssueLigada,
  type RaizDaTarefa,
  type CriarTarefa,
  type Etapa,
  type FormularioTarefa,
  type MudarEconomiaTarefa,
  type PromptGerado,
  type Tarefa,
  type TarefaDetalhe,
} from '@bayeux/core';
import { and, asc, eq, max, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { BANCO, type Banco } from '../banco/banco';
import { etapas, projetos, tarefas, tarefasColunas, tarefasIssues } from '../banco/schema';
import { gravar, lerTexto, listarPastas, verificarSemLinks } from '../comum/arquivos';
import { FilaPorChave } from '../comum/fila';
import type { DadosDoProjeto } from '../projetos/dados';
import { buscarProjeto, dadosDe, projetoQueGrava, UUID, type LinhaProjeto } from '../comum/projeto';
import { ContasService } from '../contas/contas.service';
import { EventosService } from '../eventos/eventos.service';
import { raizDaTarefa } from '../git/linha';
import { GrafoService } from '../grafo/grafo.service';
import { ManifestoService } from '../projetos/manifesto.service';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { sugerirComplexidade, type SugestaoComplexidade } from './complexidade';
import { criarEntregaveis, gravarPedido, pastaDaTarefa, registrarPrompt } from './entregaveis';
import { montarPrompt, trocarCodigo } from './prompt';

type LinhaTarefa = typeof tarefas.$inferSelect;

/** Issue ligada a uma tarefa do projeto, com o pai e a tarefa dela: base de `raiz` e `filhas`. */
interface Relacao {
  tarefaId: string;
  numeroTarefa: number;
  titulo: string;
  status: string;
  repo: string;
  numero: number;
  pai: string | null;
}

const chaveIssue = (repo: string, numero: number): string => `${repo.toLowerCase()}#${numero}`;

/** A tarefa da issue raiz só acompanha as filhas: os agentes trabalham nelas (409). */
export function recusarAgenteNaRaiz(tarefa: Tarefa): void {
  if (tarefaDeAcompanhamento(tarefa))
    throw new ConflictException({ mensagem: `Esta é a tarefa raiz: os agentes trabalham nas filhas (${tarefa.filhas.map((f) => f.codigo).join(', ')}).` });
}

/** Raiz (pai das issues da tarefa) e filhas (tarefas das sub-issues dela), pelas ligações do projeto. */
export function relacoesDaTarefa(tarefaId: string, rel: Relacao[]): { raiz: RaizDaTarefa | null; filhas: FilhaDaTarefa[] } {
  const minhas = rel.filter((r) => r.tarefaId === tarefaId);
  const chaves = new Set(minhas.map((r) => chaveIssue(r.repo, r.numero)));
  // O pai que é issue desta mesma tarefa (raiz e filhas juntas, como antes das sub-issues virarem tarefas) não conta.
  const pai = minhas
    .map((r) => r.pai && !chaves.has(r.pai.toLowerCase()) && /^(.+)#(\d+)$/.exec(r.pai))
    .find((m) => !!m);
  let raiz: RaizDaTarefa | null = null;
  if (pai) {
    const repo = pai[1]!;
    const numero = Number(pai[2]);
    const dela = rel.find((r) => r.tarefaId !== tarefaId && chaveIssue(r.repo, r.numero) === chaveIssue(repo, numero));
    raiz = { tarefaId: dela?.tarefaId ?? null, codigo: dela ? codigoDaTarefa(dela.numeroTarefa) : null, repo, numero };
  }
  const filhas = new Map<string, FilhaDaTarefa & { n: number }>();
  for (const r of rel) {
    if (r.tarefaId === tarefaId || !r.pai || !chaves.has(r.pai.toLowerCase()) || filhas.has(r.tarefaId)) continue;
    filhas.set(r.tarefaId, { tarefaId: r.tarefaId, codigo: codigoDaTarefa(r.numeroTarefa), titulo: r.titulo, status: StatusTarefa.parse(r.status), n: r.numeroTarefa });
  }
  return { raiz, filhas: [...filhas.values()].sort((a, b) => a.n - b.n).map(({ n: _n, ...f }) => f) };
}

/** Status em que o agente está numa etapa. */
const ETAPA_DO_STATUS: Partial<Record<StatusTarefa, NomeEtapa>> = {
  estudando: 'estudo',
  trabalhando: 'execucao',
  revisando: 'revisao',
  testando: 'testes',
};

/** Posição das embutidas quando a linha não tem ordem (tarefas sem equipe ou anteriores aos tipos). */
function ordemPadrao(etapa: string): number {
  const i = (ETAPAS as readonly string[]).indexOf(etapa);
  return i < 0 ? 500 : i * 10;
}

/** Arquivos prováveis no máximo, para o prompt continuar curto. */
export const MAX_ARQUIVOS = 20;

interface ContextoLocais {
  notas: string[];
  arquivos: string[];
  vizinhos: number;
}

function camposDe(json: string): CamposTarefa {
  const lido = CamposTarefa.safeParse(JSON.parse(json));
  return lido.success ? lido.data : CamposTarefa.parse({});
}

/** Tarefas de cada projeto: prompt com endereço, pasta de entregáveis e status (à mão ou pelo agente). */
@Injectable()
export class TarefasService {
  private readonly fila = new FilaPorChave();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly eventos: EventosService,
    private readonly grafo: GrafoService,
    private readonly manifestos: ManifestoService,
    private readonly contas: ContasService,
    private readonly workspaces: WorkspacesService,
  ) {}

  /** Issues ligadas às tarefas do projeto, com pai e tarefa: uma consulta por lista. */
  private relacoes(projetoId: string): Relacao[] {
    return this.banco
      .select({
        tarefaId: tarefasIssues.tarefaId,
        numeroTarefa: tarefas.numero,
        titulo: tarefas.titulo,
        status: tarefas.status,
        repo: tarefasIssues.repo,
        numero: tarefasIssues.numero,
        pai: tarefasIssues.pai,
      })
      .from(tarefasIssues)
      .innerJoin(tarefas, eq(tarefas.id, tarefasIssues.tarefaId))
      .where(eq(tarefas.projetoId, projetoId))
      .all();
  }

  private paraTarefa(l: LinhaTarefa, rel: Relacao[] = this.relacoes(l.projetoId)): Tarefa {
    return {
      id: l.id,
      projetoId: l.projetoId,
      numero: l.numero,
      codigo: codigoDaTarefa(l.numero),
      titulo: l.titulo,
      tipo: DetalhesTarefa.parse(JSON.parse(l.detalhes)).tipo,
      status: StatusTarefa.parse(l.status),
      complexidade: Complexidade.parse(l.complexidade),
      complexidadeSugerida: Complexidade.parse(l.complexidadeSugerida),
      locais: z.array(LocalTarefa).parse(JSON.parse(l.locais)),
      detalhes: DetalhesTarefa.parse(JSON.parse(l.detalhes)),
      prompt: l.prompt,
      pasta: l.pasta,
      contaId: l.contaId ?? null,
      modelo: l.modelo === null ? null : ModeloAgente.parse(l.modelo),
      esforco: l.esforco === null ? null : Esforco.parse(l.esforco),
      mcps: l.mcps === null ? null : z.array(z.string()).parse(JSON.parse(l.mcps)),
      origem: l.origem === null ? null : OrigemTarefa.parse(JSON.parse(l.origem)),
      equipe: l.equipe ?? null,
      urgente: l.urgente,
      repositorios: z.array(z.string()).catch([]).parse(JSON.parse(l.repositorios)),
      campos: camposDe(l.campos),
      colunas: this.colunasDe(l.id),
      issues: this.issuesDe(l.id),
      ...relacoesDaTarefa(l.id, rel),
      camposDoBoard: z.array(CampoLidoDoBoard).catch([]).parse(JSON.parse(l.camposDoBoard)),
      avisoBoard: l.avisoBoard ?? null,
      criadaEm: l.criadaEm,
      atualizadaEm: l.atualizadaEm,
    };
  }

  /** Coluna da tarefa em cada quadro; `porRepositorio` só quando as issues discordam (desenho §1). */
  private colunasDe(tarefaId: string): ColunaDaTarefa[] {
    const issues = this.banco.select().from(tarefasIssues).where(eq(tarefasIssues.tarefaId, tarefaId)).all();
    return this.banco
      .select()
      .from(tarefasColunas)
      .where(eq(tarefasColunas.tarefaId, tarefaId))
      .all()
      .map((c) => {
        const dasIssues = issues.filter((i) => i.quadroId === c.quadroId && i.colunaId);
        const discordam = dasIssues.some((i) => i.colunaId !== c.colunaId);
        return {
          quadroId: c.quadroId,
          colunaId: c.colunaId,
          mudadaEm: c.mudadaEm,
          origem: OrigemColuna.parse(c.origem),
          porRepositorio: discordam ? dasIssues.map((i) => ({ repoId: i.repoId, colunaId: i.colunaId! })) : [],
        };
      });
  }

  private issuesDe(tarefaId: string): IssueLigada[] {
    return this.banco
      .select()
      .from(tarefasIssues)
      .where(eq(tarefasIssues.tarefaId, tarefaId))
      .all()
      .map((i) => ({
        repoId: i.repoId,
        repo: i.repo,
        numero: i.numero,
        url: i.url,
        issueId: i.issueId,
        itemId: i.itemId ?? null,
        quadroId: i.quadroId ?? null,
        pontos: i.pontos ?? null,
        papel: i.papel,
      }));
  }

  /**
   * Muda os campos enviados (os demais ficam). Emite `tarefa.campos` com os que de fato mudaram e
   * `tarefa.atualizada`; sem mudança, não emite nada.
   */
  editarCampos(projetoId: string, tarefaId: string, corpo: EditarCamposTarefa, origem: OrigemColuna): TarefaDetalhe {
    const linha = this.linha(projetoId, tarefaId);
    const atuais = camposDe(linha.campos);
    const novos: CamposTarefa = { ...atuais, ...corpo };
    const mudados = (Object.keys(corpo) as (keyof CamposTarefa)[]).filter((k) => JSON.stringify(atuais[k]) !== JSON.stringify(novos[k]));
    if (!mudados.length) return this.obter(projetoId, tarefaId);
    this.banco
      .update(tarefas)
      .set({ campos: JSON.stringify(novos), atualizadaEm: new Date().toISOString() })
      .where(eq(tarefas.id, tarefaId))
      .run();
    const detalhe = this.obter(projetoId, tarefaId);
    this.eventos.emitir({ tipo: 'tarefa.campos', projetoId, tarefaId, campos: mudados, origem });
    this.eventos.emitir({ tipo: 'tarefa.atualizada', projetoId, tarefa: detalhe.tarefa });
    return detalhe;
  }

  /** Prévia do prompt; não grava nada. */
  async gerarPrompt(projetoId: string, form: FormularioTarefa): Promise<PromptGerado> {
    const projeto = projetoQueGrava(this.banco, projetoId);
    const contexto = await this.contexto(projetoId, form.locais);
    const sugestao = this.sugestao(form, contexto);
    const codigo = codigoDaTarefa(await this.proximoNumero(projeto));
    const pasta = pastaDaTarefa(codigo, form.titulo, dadosDe(this.banco, projeto).tarefas);
    const prompt = montarPrompt({
      codigo,
      titulo: form.titulo,
      detalhes: form.detalhes,
      complexidade: form.complexidade ?? sugestao.nivel,
      notas: contexto.notas,
      // Workspace: cada arquivo no worktree do repositório dele, dentro da pasta da tarefa. A sessão traduz a
      // pasta da tarefa para o caminho visto do `cwd` (`../wave-front/src/App.tsx`).
      arquivos: projeto.tipo === 'workspace' ? contexto.arquivos.map((a) => `${pasta}/${a}`) : contexto.arquivos,
      docs: await this.docs(projeto.caminho, dadosDe(this.banco, projeto)),
      pasta,
      pastaDados: dadosDe(this.banco, projeto).relativa,
    });
    return {
      codigo,
      prompt,
      complexidadeSugerida: sugestao.nivel,
      motivos: sugestao.motivos,
      notas: contexto.notas,
      arquivos: contexto.arquivos,
    };
  }

  /** Cria a tarefa (formulário ou, com `origem`, issue importada do GitHub). */
  criar(projetoId: string, corpo: CriarTarefa, origem: OrigemTarefa | null = null): Promise<TarefaDetalhe> {
    const projeto = projetoQueGrava(this.banco, projetoId);
    if (corpo.contaId && !this.contas.existe(corpo.contaId)) throw new BadRequestException({ mensagem: 'Conta não encontrada.' });
    return this.fila.rodar(projetoId, async () => {
      const repositorios = await this.repositoriosDaTarefa(projeto, corpo);
      const contexto = await this.contexto(projetoId, corpo.locais);
      const sugestao = this.sugestao(corpo, contexto);
      const numero = await this.proximoNumero(projeto);
      const codigo = codigoDaTarefa(numero);
      // A prévia pode ter usado um número que outra tarefa pegou enquanto o usuário editava.
      const daPrevia = /^# Tarefa (T-\d{3,})\b/m.exec(corpo.prompt)?.[1];
      const prompt = `${daPrevia ? trocarCodigo(corpo.prompt, daPrevia, codigo, dadosDe(this.banco, projeto).tarefas) : corpo.prompt}\n`.replace(/\n+$/, '\n');
      const pasta = pastaDaTarefa(codigo, corpo.titulo, dadosDe(this.banco, projeto).tarefas);
      const agora = new Date();
      const em = agora.toISOString();

      await criarEntregaveis(projeto.caminho, pasta, prompt);
      await registrarPrompt(projeto.caminho, dadosDe(this.banco, projeto).relativa, codigo, prompt, agora);

      const id = randomUUID();
      const historico: MudancaStatus[] = [{ de: null, para: 'na-fila', em }];
      this.banco.transaction((tx) => {
        tx.insert(tarefas)
          .values({
            id,
            projetoId,
            numero,
            titulo: corpo.titulo,
            tipo: corpo.detalhes.tipo,
            status: 'na-fila',
            complexidade: corpo.complexidade ?? sugestao.nivel,
            complexidadeSugerida: sugestao.nivel,
            locais: JSON.stringify(corpo.locais),
            detalhes: JSON.stringify(corpo.detalhes),
            prompt,
            pasta,
            historico: JSON.stringify(historico),
            contaId: corpo.contaId ?? null,
            modelo: corpo.modelo ?? null,
            esforco: corpo.esforco ?? null,
            mcps: corpo.mcps ? JSON.stringify(corpo.mcps) : null,
            origem: origem ? JSON.stringify(origem) : null,
            repositorios: JSON.stringify(repositorios),
            campos: JSON.stringify(corpo.campos ?? CamposTarefa.parse({})),
            criadaEm: em,
            atualizadaEm: em,
          })
          .run();
        for (const etapa of ETAPAS_BASE) {
          tx.insert(etapas)
            .values({ tarefaId: id, etapa, arquivo: `${pasta}/${ARQUIVO_DA_ETAPA[etapa]}`, status: 'pendente', atualizadaEm: em })
            .run();
        }
      });

      const detalhe = this.obter(projetoId, id);
      this.eventos.emitir({ tipo: 'tarefa.criada', projetoId, tarefa: detalhe.tarefa });
      return detalhe;
    });
  }

  /**
   * Repositórios da tarefa de workspace (v0.12), na ordem de execução: os escolhidos, na ordem dada; senão
   * os dos `locais`, na ordem por papel (infra → backend → frontend → outro); sem locais, todos. Projeto de
   * um repositório: `[]`.
   */
  private async repositoriosDaTarefa(projeto: LinhaProjeto, corpo: CriarTarefa): Promise<string[]> {
    const escolhidos = corpo.repositorios ?? [];
    if (projeto.tipo !== 'workspace') {
      if (escolhidos.length) throw new BadRequestException({ mensagem: 'Só tarefas de workspace escolhem repositórios.' });
      return [];
    }
    const repos = await this.workspaces.repositorios(projeto.id);
    if (escolhidos.length) {
      const estranho = escolhidos.find((id) => !repos.some((r) => r.id === id));
      if (estranho) throw new BadRequestException({ mensagem: `O repositório ${estranho} não faz parte deste workspace.` });
      return [...new Set(escolhidos)];
    }
    const dosLocais = new Set(corpo.locais.map((l) => l.projetoId).filter(Boolean));
    const lista = repos.filter((r) => dosLocais.has(r.projetoId)).map((r) => r.id);
    return lista.length ? lista : repos.map((r) => r.id);
  }

  listar(projetoId: string, status?: StatusTarefa, contaId?: string): Tarefa[] {
    const projeto = this.projeto(projetoId);
    const filtro = status
      ? and(eq(tarefas.projetoId, projetoId), eq(tarefas.status, status))
      : eq(tarefas.projetoId, projetoId);
    const rel = this.relacoes(projetoId);
    const lista = this.banco.select().from(tarefas).where(filtro).orderBy(asc(tarefas.numero)).all().map((l) => this.paraTarefa(l, rel));
    if (!contaId) return lista;
    return lista.filter((t) => this.contas.resolver(null, t.contaId, projeto.contaId ?? null) === contaId);
  }

  /** Conta da tarefa (`null` usa a do projeto); a conversa que já existe continua na conta dela. */
  mudarConta(projetoId: string, tarefaId: string, contaId: string | null): TarefaDetalhe {
    this.linha(projetoId, tarefaId);
    if (contaId && !this.contas.existe(contaId)) throw new BadRequestException({ mensagem: 'Conta não encontrada.' });
    this.banco.update(tarefas).set({ contaId, atualizadaEm: new Date().toISOString() }).where(eq(tarefas.id, tarefaId)).run();
    const detalhe = this.obter(projetoId, tarefaId);
    this.eventos.emitir({ tipo: 'tarefa.atualizada', projetoId, tarefa: detalhe.tarefa });
    return detalhe;
  }

  /**
   * Modelo, esforço e servidores MCP da tarefa (`null` = automático ou padrão do projeto). Vale para a
   * próxima conversa: a que já existe continua com o que foi fixado ao começar.
   */
  mudarEconomia(projetoId: string, tarefaId: string, corpo: MudarEconomiaTarefa): TarefaDetalhe {
    this.linha(projetoId, tarefaId);
    const mudancas: Partial<LinhaTarefa> = {};
    if (corpo.modelo !== undefined) mudancas.modelo = corpo.modelo;
    if (corpo.esforco !== undefined) mudancas.esforco = corpo.esforco;
    if (corpo.mcps !== undefined) mudancas.mcps = corpo.mcps === null ? null : JSON.stringify([...new Set(corpo.mcps)]);
    this.banco
      .update(tarefas)
      .set({ ...mudancas, atualizadaEm: new Date().toISOString() })
      .where(eq(tarefas.id, tarefaId))
      .run();
    const detalhe = this.obter(projetoId, tarefaId);
    this.eventos.emitir({ tipo: 'tarefa.atualizada', projetoId, tarefa: detalhe.tarefa });
    return detalhe;
  }

  obter(projetoId: string, tarefaId: string): TarefaDetalhe {
    const linha = this.linha(projetoId, tarefaId);
    const lista: Etapa[] = this.banco
      .select()
      .from(etapas)
      .where(eq(etapas.tarefaId, tarefaId))
      .all()
      .map((e) => ({
        etapa: NomeEtapa.parse(e.etapa),
        nome: e.nome ?? rotuloPadraoDaEtapa(e.etapa),
        tipo: e.tipo ? TipoEtapa.parse(e.tipo) : ehEtapaEmbutida(e.etapa) ? TIPO_DA_ETAPA[e.etapa] : 'escrita',
        ordem: e.ordem ?? ordemPadrao(e.etapa),
        arquivo: e.arquivo,
        status: StatusEtapa.parse(e.status),
        tentativas: e.tentativas,
        resultado: e.resultado === null ? null : ResultadoEtapa.parse(e.resultado),
        motivo: e.motivo,
        atualizadaEm: e.atualizadaEm,
      }))
      .sort((a, b) => a.ordem - b.ordem)
      .map(({ ordem: _ordem, ...e }) => e);
    return {
      tarefa: this.paraTarefa(linha),
      etapas: lista,
      historico: z.array(MudancaStatus).parse(JSON.parse(linha.historico)),
    };
  }

  /**
   * Qualquer status vai para qualquer outro (o usuário muda à mão; o agente, pelas ferramentas MCP).
   * Toda mudança fica no histórico com a origem.
   */
  mudarStatus(
    projetoId: string,
    tarefaId: string,
    status: StatusTarefa,
    origem: OrigemStatus = 'usuario',
    motivo?: string,
    /** Etapa que o status representa (com equipe, uma etapa própria de julgamento também é "Revisando"). */
    etapaDoStatus?: NomeEtapa,
  ): Promise<TarefaDetalhe> {
    this.linha(projetoId, tarefaId);
    return this.fila.rodar(projetoId, async () => {
      const linha = this.linha(projetoId, tarefaId);
      const de = StatusTarefa.parse(linha.status);
      if (de === status) return this.obter(projetoId, tarefaId);
      const em = new Date().toISOString();
      const mudanca: MudancaStatus = { de, para: status, em, origem, ...(motivo ? { motivo } : {}) };
      const historico = [...z.array(MudancaStatus).parse(JSON.parse(linha.historico)), mudanca];
      this.banco
        .update(tarefas)
        .set({ status, historico: JSON.stringify(historico), atualizadaEm: em })
        .where(eq(tarefas.id, tarefaId))
        .run();
      // Entrar numa etapa conta uma tentativa: mais de uma = a etapa foi refeita (v0.6).
      const etapa = etapaDoStatus ?? ETAPA_DO_STATUS[status];
      if (etapa) {
        this.banco
          .update(etapas)
          .set({ tentativas: sql`${etapas.tentativas} + 1` })
          .where(and(eq(etapas.tarefaId, tarefaId), eq(etapas.etapa, etapa)))
          .run();
      }
      const detalhe = this.obter(projetoId, tarefaId);
      this.eventos.emitir({ tipo: 'tarefa.status', projetoId, tarefaId, de, para: status, origem, ...(motivo ? { motivo } : {}) });
      this.eventos.emitir({ tipo: 'tarefa.atualizada', projetoId, tarefa: detalhe.tarefa });
      return detalhe;
    });
  }

  /**
   * Registra no histórico uma mudança que não mexe no estado (ex.: "Movida no board por @ana para Done", v0.13):
   * `de = para = status atual`. Emite `tarefa.atualizada`.
   */
  anotarNoHistorico(projetoId: string, tarefaId: string, origem: OrigemStatus, motivo: string): void {
    const linha = this.linha(projetoId, tarefaId);
    const status = StatusTarefa.parse(linha.status);
    const historico = [...z.array(MudancaStatus).parse(JSON.parse(linha.historico)), { de: status, para: status, em: new Date().toISOString(), origem, motivo }];
    this.banco.update(tarefas).set({ historico: JSON.stringify(historico) }).where(eq(tarefas.id, tarefaId)).run();
    this.eventos.emitir({ tipo: 'tarefa.atualizada', projetoId, tarefa: this.obter(projetoId, tarefaId).tarefa });
  }

  /**
   * Marca a etapa do entregável como concluída. O arquivo (só o nome, ex.: `estudo.md`) tem que ser
   * um entregável da tarefa e não pode estar vazio. Com `conteudo`, o daemon grava o entregável (agentes
   * só de leitura, v0.10). Com equipe, a sessão da etapa só conclui a própria etapa e, se ela julga
   * (`se_reprovar`/`se_falhar`), manda `resultado` e `motivo`.
   */
  concluirEtapa(
    projetoId: string,
    tarefaId: string,
    arquivo: string,
    extra: { conteudo?: string; resultado?: ResultadoEtapa; motivo?: string; etapaDaSessao?: NomeEtapa | null; julga?: boolean } = {},
  ): Promise<TarefaDetalhe> {
    const projeto = this.projeto(projetoId);
    const atual = this.linha(projetoId, tarefaId);
    // Entregáveis da tarefa: os das linhas de etapa (etapas próprias da equipe) e os das embutidas.
    const linhas = this.banco.select().from(etapas).where(eq(etapas.tarefaId, tarefaId)).all();
    const nomeArquivo = arquivo.replace(/^.*\//, '');
    const etapa =
      linhas.find((l) => l.arquivo === `${atual.pasta}/${nomeArquivo}`)?.etapa ?? ETAPAS.find((e) => ARQUIVO_DA_ETAPA[e] === nomeArquivo);
    if (!etapa) {
      const lista = [...new Set([...linhas.map((l) => l.arquivo.replace(/^.*\//, '')), ...ETAPAS_BASE.map((e) => ARQUIVO_DA_ETAPA[e])])];
      throw new BadRequestException({ mensagem: `${arquivo} não é um entregável. Use ${lista.join(', ')}.` });
    }
    arquivo = nomeArquivo;
    if (extra.etapaDaSessao && extra.etapaDaSessao !== etapa) {
      const daSessao = linhas.find((l) => l.etapa === extra.etapaDaSessao)?.arquivo.replace(/^.*\//, '') ?? `${extra.etapaDaSessao}.md`;
      throw new BadRequestException({ mensagem: `Você é o agente da etapa ${extra.etapaDaSessao}: conclua com ${daSessao}.` });
    }
    if (extra.julga && !extra.resultado) {
      throw new BadRequestException({
        mensagem: 'Informe `resultado` (`aprovado` ou `reprovado`) e, se reprovar, o `motivo` com o que precisa mudar.',
      });
    }
    if (extra.resultado === 'reprovado' && !extra.motivo?.trim()) {
      throw new BadRequestException({ mensagem: 'Ao reprovar, diga no `motivo` o que precisa mudar.' });
    }
    return this.fila.rodar(projetoId, async () => {
      const linha = this.linha(projetoId, tarefaId);
      const caminho = `${linha.pasta}/${arquivo}`;
      const raiz = raizDaTarefa(this.banco, tarefaId, projeto.caminho);
      if (extra.conteudo?.trim()) await gravar(raiz, caminho, extra.conteudo.endsWith('\n') ? extra.conteudo : `${extra.conteudo}\n`);
      const conteudo = await lerTexto(raiz, caminho);
      if (conteudo === null || conteudo.trim() === '') {
        throw new BadRequestException({ mensagem: `Escreva o entregável em ${caminho} (ou mande \`conteudo\`) antes de concluir a etapa.` });
      }
      const em = new Date().toISOString();
      this.garantirEtapa(tarefaId, linha.pasta, etapa, em);
      this.banco
        .update(etapas)
        .set({
          status: 'concluida',
          resultado: extra.julga || extra.resultado ? (extra.resultado ?? null) : null,
          motivo: extra.motivo?.trim() || null,
          atualizadaEm: em,
        })
        .where(and(eq(etapas.tarefaId, tarefaId), eq(etapas.etapa, etapa)))
        .run();
      this.banco.update(tarefas).set({ atualizadaEm: em }).where(eq(tarefas.id, tarefaId)).run();
      const detalhe = this.obter(projetoId, tarefaId);
      this.eventos.emitir({ tipo: 'tarefa.atualizada', projetoId, tarefa: detalhe.tarefa });
      return detalhe;
    });
  }

  /** A etapa existe na tarefa (`seguranca` e as próprias só aparecem quando a equipe as declara). */
  private garantirEtapa(tarefaId: string, pasta: string, etapa: NomeEtapa, em: string): void {
    if (!ehEtapaEmbutida(etapa)) {
      const existe = this.banco.select({ e: etapas.etapa }).from(etapas).where(and(eq(etapas.tarefaId, tarefaId), eq(etapas.etapa, etapa))).get();
      if (!existe) throw new BadRequestException({ mensagem: `A etapa "${etapa}" não é desta tarefa.` });
      return;
    }
    this.banco
      .insert(etapas)
      .values({ tarefaId, etapa, arquivo: `${pasta}/${ARQUIVO_DA_ETAPA[etapa]}`, status: 'pendente', atualizadaEm: em })
      .onConflictDoNothing()
      .run();
  }

  /**
   * Etapas da equipe na tarefa (ajuste da v0.10): cria as que faltam (próprias, com nome, tipo e entregável),
   * põe na ordem da equipe e marca como puladas as embutidas que a equipe não tem.
   */
  definirEtapas(
    projetoId: string,
    tarefaId: string,
    defs: { etapa: NomeEtapa; nome: string; tipo: TipoEtapa; entregavel: string }[],
  ): Promise<TarefaDetalhe> {
    return this.fila.rodar(projetoId, async () => {
      const linha = this.linha(projetoId, tarefaId);
      const em = new Date().toISOString();
      defs.forEach((d, i) => {
        const embutida = ehEtapaEmbutida(d.etapa);
        const valores = {
          nome: embutida && d.nome === rotuloPadraoDaEtapa(d.etapa) ? null : d.nome,
          tipo: embutida ? null : d.tipo,
          ordem: i * 10,
        };
        this.banco
          .insert(etapas)
          .values({ tarefaId, etapa: d.etapa, arquivo: `${linha.pasta}/${d.entregavel}`, status: 'pendente', atualizadaEm: em, ...valores })
          .onConflictDoUpdate({ target: [etapas.tarefaId, etapas.etapa], set: { ...valores, atualizadaEm: em } })
          .run();
      });
      const nomes = new Set(defs.map((d) => d.etapa));
      for (const l of this.banco.select().from(etapas).where(eq(etapas.tarefaId, tarefaId)).all()) {
        if (nomes.has(l.etapa) || l.status !== 'pendente') continue;
        // Tarefa com vários repositórios (v0.12): a etapa virou uma cópia por repositório.
        const motivo = defs.some((d) => etapaBase(d.etapa) === l.etapa) ? 'Roda uma vez por repositório.' : 'A equipe desta tarefa não tem esta etapa.';
        this.banco
          .update(etapas)
          .set({ status: 'pulada', motivo, ordem: 1000 + ordemPadrao(l.etapa), atualizadaEm: em })
          .where(and(eq(etapas.tarefaId, tarefaId), eq(etapas.etapa, l.etapa)))
          .run();
      }
      const detalhe = this.obter(projetoId, tarefaId);
      this.eventos.emitir({ tipo: 'tarefa.atualizada', projetoId, tarefa: detalhe.tarefa });
      return detalhe;
    });
  }

  /** A condição (`quando`) da etapa não bateu: ela fica pulada, com o motivo. */
  pularEtapa(projetoId: string, tarefaId: string, etapa: NomeEtapa, motivo: string): Promise<void> {
    return this.fila.rodar(projetoId, async () => {
      const linha = this.linha(projetoId, tarefaId);
      const em = new Date().toISOString();
      this.garantirEtapa(tarefaId, linha.pasta, etapa, em);
      this.banco
        .update(etapas)
        .set({ status: 'pulada', resultado: null, motivo, atualizadaEm: em })
        .where(and(eq(etapas.tarefaId, tarefaId), eq(etapas.etapa, etapa)))
        .run();
      const detalhe = this.obter(projetoId, tarefaId);
      this.eventos.emitir({ tipo: 'tarefa.atualizada', projetoId, tarefa: detalhe.tarefa });
    });
  }

  /** Nova rodada da etapa (v0.10): volta a pendente, sem julgamento, para o orquestrador ver quando o agente concluir. */
  reabrirEtapa(projetoId: string, tarefaId: string, etapa: NomeEtapa): Promise<void> {
    return this.fila.rodar(projetoId, async () => {
      const linha = this.linha(projetoId, tarefaId);
      const em = new Date().toISOString();
      this.garantirEtapa(tarefaId, linha.pasta, etapa, em);
      this.banco
        .update(etapas)
        .set({ status: 'pendente', resultado: null, motivo: null, atualizadaEm: em })
        .where(and(eq(etapas.tarefaId, tarefaId), eq(etapas.etapa, etapa)))
        .run();
      const detalhe = this.obter(projetoId, tarefaId);
      this.eventos.emitir({ tipo: 'tarefa.atualizada', projetoId, tarefa: detalhe.tarefa });
    });
  }

  /** Equipe e urgência da tarefa (v0.10); a equipe vale na próxima orquestração. */
  mudarEquipe(projetoId: string, tarefaId: string, corpo: MudarEquipeTarefa): TarefaDetalhe {
    this.linha(projetoId, tarefaId);
    const mudancas: Partial<LinhaTarefa> = {};
    if (corpo.equipe !== undefined) mudancas.equipe = corpo.equipe;
    if (corpo.urgente !== undefined) mudancas.urgente = corpo.urgente;
    this.banco
      .update(tarefas)
      .set({ ...mudancas, atualizadaEm: new Date().toISOString() })
      .where(eq(tarefas.id, tarefaId))
      .run();
    const detalhe = this.obter(projetoId, tarefaId);
    this.eventos.emitir({ tipo: 'tarefa.atualizada', projetoId, tarefa: detalhe.tarefa });
    return detalhe;
  }

  /** O usuário aprova a tarefa de uma issue de pessoa de fora: o agente pode iniciar. */
  aprovarOrigem(projetoId: string, tarefaId: string): TarefaDetalhe {
    const linha = this.linha(projetoId, tarefaId);
    const origem = linha.origem === null ? null : OrigemTarefa.parse(JSON.parse(linha.origem));
    if (!origem) throw new BadRequestException({ mensagem: 'Esta tarefa não veio de uma issue.' });
    if (origem.aprovadaEm) return this.obter(projetoId, tarefaId);
    const em = new Date().toISOString();
    this.banco
      .update(tarefas)
      .set({ origem: JSON.stringify({ ...origem, aprovadaEm: em }), atualizadaEm: em })
      .where(eq(tarefas.id, tarefaId))
      .run();
    const detalhe = this.obter(projetoId, tarefaId);
    this.eventos.emitir({ tipo: 'tarefa.atualizada', projetoId, tarefa: detalhe.tarefa });
    return detalhe;
  }

  /** Regrava o `pedido.md` e guarda a versão nova no histórico de prompts. */
  editarPrompt(projetoId: string, tarefaId: string, texto: string): Promise<TarefaDetalhe> {
    const projeto = this.projeto(projetoId);
    this.linha(projetoId, tarefaId);
    return this.fila.rodar(projetoId, async () => {
      const linha = this.linha(projetoId, tarefaId);
      const prompt = `${texto.replace(/\n+$/, '')}\n`;
      if (prompt === linha.prompt) return this.obter(projetoId, tarefaId);
      await gravarPedido(projeto.caminho, linha.pasta, prompt);
      // Com worktree, o agente lê o pedido de lá.
      const raiz = raizDaTarefa(this.banco, tarefaId, projeto.caminho);
      if (raiz !== projeto.caminho) await gravarPedido(raiz, linha.pasta, prompt);
      await registrarPrompt(projeto.caminho, dadosDe(this.banco, projeto).relativa, codigoDaTarefa(linha.numero), prompt);
      this.banco
        .update(tarefas)
        .set({ prompt, atualizadaEm: new Date().toISOString() })
        .where(eq(tarefas.id, tarefaId))
        .run();
      const detalhe = this.obter(projetoId, tarefaId);
      this.eventos.emitir({ tipo: 'tarefa.atualizada', projetoId, tarefa: detalhe.tarefa });
      return detalhe;
    });
  }

  // ── Internos ────────────────────────────────────────────────────────────────

  private sugestao(form: FormularioTarefa, contexto: ContextoLocais): SugestaoComplexidade {
    return sugerirComplexidade({
      detalhes: form.detalhes,
      locais: form.locais.length,
      arquivos: contexto.arquivos.length,
      vizinhos: contexto.vizinhos,
    });
  }

  /**
   * Projeto do grafo onde está o nó: no workspace (v0.12), o repositório do `projetoId` do local, que
   * precisa ser deste workspace; senão, o próprio projeto.
   */
  private donoDoLocal(projetoId: string, local: LocalTarefa): string {
    if (!local.projetoId || local.projetoId === projetoId) return projetoId;
    const repo = UUID.test(local.projetoId)
      ? this.banco.select({ workspaceId: projetos.workspaceId, tipo: projetos.tipo }).from(projetos).where(eq(projetos.id, local.projetoId)).get()
      : undefined;
    if (repo?.tipo !== 'repositorio' || repo.workspaceId !== projetoId)
      throw new BadRequestException({ mensagem: `"${local.nome}" não é de um repositório deste workspace.` });
    return local.projetoId;
  }

  /**
   * Notas e arquivos dos lugares escolhidos, conferidos no grafo. No workspace (v0.12), cada arquivo vem com o
   * id do repositório na frente (`wave-front/src/App.tsx`): o caminho do grafo é relativo ao repositório.
   */
  private async contexto(projetoId: string, locais: LocalTarefa[]): Promise<ContextoLocais> {
    const notas = new Set<string>();
    const arquivos = new Set<string>();
    let vizinhos = 0;
    const ehWorkspace = this.projeto(projetoId).tipo === 'workspace';
    const repoDe = new Map(ehWorkspace ? (await this.workspaces.repositorios(projetoId)).map((r) => [r.projetoId, r.id]) : []);
    for (const local of locais) {
      let detalhe;
      const dono = this.donoDoLocal(projetoId, local);
      const repo = repoDe.get(dono);
      const doArquivo = (caminho: string) => (repo ? `${repo}/${caminho}` : caminho);
      try {
        detalhe = await this.grafo.obterNo(dono, local.noId);
      } catch (erro) {
        if (erro instanceof NotFoundException) {
          throw new BadRequestException({ mensagem: `"${local.nome}" não está mais no grafo. Escolha o lugar de novo.` });
        }
        throw erro;
      }
      if (detalhe.nota) notas.add(detalhe.nota.caminho);
      vizinhos += detalhe.saida.length + detalhe.entrada.length;
      if (local.componente) {
        const simbolo = detalhe.no.simbolos.find((s) => s.nome === local.componente);
        if (!simbolo) {
          throw new BadRequestException({ mensagem: `O componente ${local.componente} não está mais em "${local.nome}".` });
        }
        arquivos.add(doArquivo(simbolo.arquivo));
      } else {
        for (const a of detalhe.no.arquivos) arquivos.add(doArquivo(a.caminho));
      }
    }
    return { notas: [...notas], arquivos: [...arquivos].slice(0, MAX_ARQUIVOS), vizinhos };
  }

  /** Docs da stack listadas no `bayeux.json` que existem em `.bayeux/docs/`. */
  private async docs(raiz: string, dados: DadosDoProjeto): Promise<string[]> {
    const manifesto = await this.manifestos.lerSeValido(dados);
    const saida: string[] = [];
    for (const doc of manifesto?.biblioteca.docs ?? []) {
      const caminho = `${dados.relativa}/docs/${doc}`;
      try {
        await verificarSemLinks(raiz, caminho);
        if ((await lstat(join(raiz, caminho))).isDirectory()) saida.push(caminho);
      } catch {
        // Caminho inválido, link simbólico ou doc ainda não instalada: fica fora do prompt.
      }
    }
    return saida;
  }

  /**
   * Maior número entre o banco e as pastas `.bayeux/tarefas/T-xxx-*` (que podem ter vindo
   * do git de outra máquina), mais um.
   */
  private async proximoNumero(projeto: LinhaProjeto): Promise<number> {
    const doBanco =
      this.banco.select({ n: max(tarefas.numero) }).from(tarefas).where(eq(tarefas.projetoId, projeto.id)).get()?.n ?? 0;
    let dasPastas = 0;
    for (const pasta of await listarPastas(projeto.caminho, dadosDe(this.banco, projeto).tarefas)) {
      const codigo = /^T-\d{3,}/.exec(pasta)?.[0];
      if (codigo && CODIGO_TAREFA.test(codigo)) dasPastas = Math.max(dasPastas, Number(codigo.slice(2)));
    }
    return Math.max(doBanco, dasPastas) + 1;
  }

  private linha(projetoId: string, tarefaId: string): LinhaTarefa {
    this.projeto(projetoId);
    const linha = UUID.test(tarefaId)
      ? this.banco
          .select()
          .from(tarefas)
          .where(and(eq(tarefas.projetoId, projetoId), eq(tarefas.id, tarefaId)))
          .get()
      : undefined;
    if (!linha) throw new NotFoundException({ mensagem: 'Tarefa não encontrada.' });
    return linha;
  }

  private projeto(id: string): LinhaProjeto {
    return buscarProjeto(this.banco, id);
  }
}
