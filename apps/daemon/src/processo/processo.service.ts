import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import {
  AGENTE_EXECUTOR_SKILL,
  EntradaEntrega,
  AGENTE_UNICO,
  AndamentoProcesso,
  ConflitosDaSkill,
  ID_EQUIPE_PADRAO,
  MODELOS_EQUIPE,
  PROCESSO_PADRAO,
  Processo,
  lerProcessoYaml,
  processoParaYaml,
  validarProcesso,
  type ContextoProcesso,
  type ModoPermissao,
} from '@bayeux/core';
import { asc, eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../banco/banco';
import { colunas, quadros, tarefasProcesso } from '../banco/schema';
import { apagar, gravar as gravarArquivo, lerTexto, listarArquivos } from '../comum/arquivos';
import { FilaPorChave } from '../comum/fila';
import { buscarProjeto, dadosDe, projetoQueGrava } from '../comum/projeto';
import { EventosService } from '../eventos/eventos.service';
import { AGENTES_EMBUTIDOS } from '../agentes/agentes-equipe';
import { trechosQueConflitam } from './conflitos';
import { skillsConhecidas } from './skills';

const ARQUIVO = 'processo.yaml';
const ANTERIOR = '.processo-anterior.yaml';
/** Guardado em `ANTERIOR` quando não havia arquivo: desfazer apaga o `processo.yaml` e volta ao padrão. */
const SEM_ARQUIVO = '# sem processo.yaml: valia o processo padrão\n';
const NOME_ITEM = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface ProcessoDoProjeto {
  processo: Processo;
  padrao: boolean;
  avisos: string[];
  /** Trechos das skills usadas pelo processo que o Bayeux faz no lugar delas (só as skills com trechos). */
  conflitos: ConflitosDaSkill[];
}

/** Como o usuário iniciou a tarefa: o passo `equipe` que vem depois de outro passo começa assim. */
export interface InicioDaTarefa {
  equipe?: string;
  modo: ModoPermissao;
  contaId?: string;
}

/** Processo de entrega do projeto (`processo.yaml` em `<dados>`), a cópia congelada na tarefa e o andamento dos passos. */
@Injectable()
export class ProcessoService {
  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly eventos: EventosService,
  ) {}

  private readonly fila = new FilaPorChave();

  /** Contexto da validação: o que o projeto tem (skills do projeto e as globais; agentes e equipes do projeto e embutidos). */
  async contexto(projetoId: string): Promise<ContextoProcesso> {
    const projeto = buscarProjeto(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    const nomes = async (pasta: string, ext: RegExp): Promise<string[]> =>
      dados.raiz
        ? (await listarArquivos(dados.raiz, `${dados.relativa}/${pasta}`, 1).catch(() => [] as string[]))
            .map((a) => ext.exec(a)?.[1])
            .filter((x): x is string => !!x && NOME_ITEM.test(x))
        : [];
    const skills = (await skillsConhecidas(dados)).map((k) => k.nome);
    const agentes = [...Object.keys(AGENTES_EMBUTIDOS), AGENTE_EXECUTOR_SKILL, ...(await nomes('agentes', /([^/]+)\.md$/))];
    const equipes = [AGENTE_UNICO, ID_EQUIPE_PADRAO, ...Object.keys(MODELOS_EQUIPE), ...(await nomes('equipes', /([^/]+)\.yaml$/))];
    return { skills: [...new Set(skills)], agentes: [...new Set(agentes)], equipes: [...new Set(equipes)], colunas: this.colunasDoQuadro(projetoId) };
  }

  /** Colunas do quadro do GitHub ligado ao projeto; `null` se não houver. */
  private colunasDoQuadro(projetoId: string): string[] | null {
    const quadro = this.banco.select().from(quadros).where(eq(quadros.projetoId, projetoId)).orderBy(asc(quadros.ordem)).all().find((q) => q.tipo === 'github');
    if (!quadro) return null;
    return this.banco.select().from(colunas).where(eq(colunas.quadroId, quadro.id)).orderBy(asc(colunas.ordem)).all().map((c) => c.nome);
  }

  /** Processo do projeto: o do arquivo, ou o padrão. Arquivo inválido: 422 com a mensagem da leitura. */
  async doProjeto(projetoId: string): Promise<{ processo: Processo; padrao: boolean; caminho: string }> {
    const projeto = buscarProjeto(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    const caminho = `${dados.pasta}/${ARQUIVO}`;
    const texto = await lerTexto(dados.pasta, ARQUIVO);
    if (texto === null) return { processo: PROCESSO_PADRAO, padrao: true, caminho };
    try {
      return { processo: lerProcessoYaml(texto), padrao: false, caminho };
    } catch (e) {
      throw new UnprocessableEntityException({ mensagem: `processo.yaml inválido: ${(e as Error).message}` });
    }
  }

  /** Resposta da rota GET: o processo, se é o padrão e os avisos do arquivo atual. */
  async estado(projetoId: string): Promise<ProcessoDoProjeto> {
    const { processo, padrao } = await this.doProjeto(projetoId);
    const avisos = padrao ? [] : validarProcesso(processo, await this.contexto(projetoId)).avisos;
    return { processo, padrao, avisos, conflitos: await this.conflitosDe(projetoId, processo) };
  }

  /** Erros e avisos de um processo para este projeto (a mesma conferência do `PUT`). */
  async validar(projetoId: string, p: Processo): Promise<{ erros: string[]; avisos: string[] }> {
    return validarProcesso(p, await this.contexto(projetoId));
  }

  /** Texto do `processo.yaml` atual; `null` se não há arquivo (vale o padrão). */
  textoAtual(projetoId: string): Promise<string | null> {
    return lerTexto(dadosDe(this.banco, buscarProjeto(this.banco, projetoId)).pasta, ARQUIVO);
  }

  /** Trechos que conflitam em cada skill usada pelo processo (D-023: só marca, nunca reescreve a skill). */
  async conflitosDe(projetoId: string, processo: Processo): Promise<ConflitosDaSkill[]> {
    const usadas = [...new Set(processo.passos.map((s) => s.skill).filter((x): x is string => !!x))];
    if (!usadas.length) return [];
    const conhecidas = await skillsConhecidas(dadosDe(this.banco, buscarProjeto(this.banco, projetoId)));
    return usadas.flatMap((nome) => {
      const trechos = trechosQueConflitam(conhecidas.find((k) => k.nome === nome)?.texto ?? '');
      return trechos.length ? [{ skill: nome, trechos }] : [];
    });
  }

  /** Valida e grava o `processo.yaml`, guardando a versão anterior para `desfazer`. */
  async gravar(projetoId: string, p: Processo): Promise<{ processo: Processo; avisos: string[] }> {
    const projeto = projetoQueGrava(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    const { erros, avisos } = validarProcesso(p, await this.contexto(projetoId));
    if (erros.length) throw new UnprocessableEntityException({ mensagem: `O processo tem erros: ${erros.join(' ')}`, detalhes: { erros } });
    await this.fila.rodar(projetoId, async () => {
      const atual = await lerTexto(dados.pasta, ARQUIVO);
      await gravarArquivo(dados.pasta, ANTERIOR, atual ?? SEM_ARQUIVO);
      await gravarArquivo(dados.pasta, ARQUIVO, processoParaYaml(p));
    });
    return { processo: p, avisos };
  }

  /** Volta o `processo.yaml` para a versão guardada antes da última gravação. */
  async desfazer(projetoId: string): Promise<void> {
    const projeto = projetoQueGrava(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    await this.fila.rodar(projetoId, async () => {
      const anterior = await lerTexto(dados.pasta, ANTERIOR);
      if (anterior === null) throw new ConflictException({ mensagem: 'Não há versão anterior do processo para voltar.' });
      if (anterior === SEM_ARQUIVO) await apagar(dados.pasta, ARQUIVO, '.');
      else await gravarArquivo(dados.pasta, ARQUIVO, anterior);
      await apagar(dados.pasta, ANTERIOR, '.');
    });
  }

  /** Congela o processo atual do projeto na tarefa (uma vez só: chamar de novo devolve o que já está). */
  congelar(projetoId: string, tarefaId: string): Promise<AndamentoProcesso> {
    return this.fila.rodar(`tarefa:${tarefaId}`, async () => this.andamento(tarefaId) ?? this.inserir(projetoId, tarefaId));
  }

  /** Começo de novo (tarefa iniciada outra vez): apaga o andamento e congela o processo atual do projeto. */
  recongelar(projetoId: string, tarefaId: string): Promise<AndamentoProcesso> {
    return this.fila.rodar(`tarefa:${tarefaId}`, async () => {
      const lido = await this.lerParaCongelar(projetoId);
      this.banco.delete(tarefasProcesso).where(eq(tarefasProcesso.tarefaId, tarefaId)).run();
      return this.inserir(projetoId, tarefaId, lido);
    });
  }

  /** Processo do projeto para congelar; arquivo inválido vira 409 (a tarefa não começa). */
  private async lerParaCongelar(projetoId: string): Promise<{ processo: Processo; padrao: boolean }> {
    try {
      return await this.doProjeto(projetoId);
    } catch (e) {
      if (e instanceof UnprocessableEntityException) throw new ConflictException({ mensagem: (e.getResponse() as { mensagem: string }).mensagem });
      throw e;
    }
  }

  private async inserir(projetoId: string, tarefaId: string, lido?: { processo: Processo; padrao: boolean }): Promise<AndamentoProcesso> {
    const { processo, padrao } = lido ?? (await this.lerParaCongelar(projetoId));
    const agora = new Date().toISOString();
    const passos = processo.passos.map((s) => ({ id: s.id, estado: 'pendente' as const, rodadas: 0, iniciadoEm: null, terminadoEm: null, aviso: null }));
    this.banco
      .insert(tarefasProcesso)
      .values({
        tarefaId,
        projetoId,
        processo: JSON.stringify(processo),
        padrao,
        passoAtual: null,
        passos: JSON.stringify(passos),
        aprovacao: null,
        criadoEm: agora,
        atualizadoEm: agora,
      })
      .run();
    const novo: AndamentoProcesso = { processo, padrao, passoAtual: null, passos };
    this.eventos.emitir({ tipo: 'tarefa.processo', projetoId, tarefaId, andamento: novo });
    return novo;
  }

  /** Guarda a entrega estruturada da tarefa (a ferramenta `entregar_para_revisao`), no banco. */
  gravarEntrega(tarefaId: string, entrega: EntradaEntrega): void {
    this.banco.update(tarefasProcesso).set({ entrega: JSON.stringify(entrega), atualizadoEm: new Date().toISOString() }).where(eq(tarefasProcesso.tarefaId, tarefaId)).run();
  }

  /** A última entrega guardada; `null` se não houver. */
  entrega(tarefaId: string): EntradaEntrega | null {
    const l = this.banco.select({ entrega: tarefasProcesso.entrega }).from(tarefasProcesso).where(eq(tarefasProcesso.tarefaId, tarefaId)).get();
    return l?.entrega ? EntradaEntrega.parse(JSON.parse(l.entrega)) : null;
  }

  private lerAprovacao(tarefaId: string): { previa?: unknown; cabecas?: unknown; em?: unknown; assinatura?: unknown } {
    const l = this.banco.select({ aprovacao: tarefasProcesso.aprovacao }).from(tarefasProcesso).where(eq(tarefasProcesso.tarefaId, tarefaId)).get();
    return l?.aprovacao ? (JSON.parse(l.aprovacao) as { previa?: unknown; cabecas?: unknown; em?: unknown; assinatura?: unknown }) : {};
  }

  private escreverAprovacao(tarefaId: string, valor: object | null): void {
    this.banco
      .update(tarefasProcesso)
      .set({ aprovacao: valor ? JSON.stringify(valor) : null, atualizadoEm: new Date().toISOString() })
      .where(eq(tarefasProcesso.tarefaId, tarefaId))
      .run();
  }

  private static cabecasDe(v: unknown): Record<string, string> | null {
    if (!v || typeof v !== 'object') return null;
    const r: Record<string, string> = {};
    for (const [k, x] of Object.entries(v)) if (typeof x === 'string') r[k] = x;
    return r;
  }

  /**
   * A aprovação do usuário guardada: a `assinatura` do que a prévia mostrou e o `HEAD` de cada worktree na prévia
   * (`cabecas`); `null` sem aprovação.
   */
  aprovacao(tarefaId: string): { em: string; assinatura: string; cabecas: Record<string, string> | null } | null {
    const a = this.lerAprovacao(tarefaId);
    return typeof a.em === 'string' && typeof a.assinatura === 'string' ? { em: a.em, assinatura: a.assinatura, cabecas: ProcessoService.cabecasDe(a.cabecas) } : null;
  }

  /** Guarda a aprovação (com as cabeças dadas ou as da prévia) ou a consome, com `null` (a prévia sai junto). */
  gravarAprovacao(tarefaId: string, aprovacao: { em: string; assinatura: string; cabecas?: Record<string, string> } | null): void {
    if (!aprovacao) return this.escreverAprovacao(tarefaId, null);
    const { previa, cabecas } = this.lerAprovacao(tarefaId);
    this.escreverAprovacao(tarefaId, {
      ...(typeof previa === 'string' ? { previa } : {}),
      cabecas: aprovacao.cabecas ?? ProcessoService.cabecasDe(cabecas) ?? {},
      em: aprovacao.em,
      assinatura: aprovacao.assinatura,
    });
  }

  /** `HEAD` de cada worktree gravado com a prévia; `null` se não há. */
  cabecasDaPrevia(tarefaId: string): Record<string, string> | null {
    return ProcessoService.cabecasDe(this.lerAprovacao(tarefaId).cabecas);
  }

  /** Assinatura do que a pergunta da entrega mostrou (gravada ao abrir a pergunta); `null` se não há. */
  previa(tarefaId: string): string | null {
    const { previa } = this.lerAprovacao(tarefaId);
    return typeof previa === 'string' ? previa : null;
  }

  /** Uma prévia nova (pergunta da entrega aberta): grava a assinatura e o `HEAD` de cada worktree e descarta a aprovação. */
  gravarPrevia(tarefaId: string, assinatura: string, cabecas: Record<string, string>): void {
    this.escreverAprovacao(tarefaId, { previa: assinatura, cabecas });
  }

  /** Guarda como a tarefa foi iniciada (para começar o passo `equipe` quando o processo chegar nele). */
  gravarInicio(tarefaId: string, inicio: InicioDaTarefa): void {
    this.banco.update(tarefasProcesso).set({ inicio: JSON.stringify(inicio) }).where(eq(tarefasProcesso.tarefaId, tarefaId)).run();
  }

  /** Como a tarefa foi iniciada; sem registro, o modo padrão e a equipe da tarefa. */
  inicio(tarefaId: string): InicioDaTarefa {
    const l = this.banco.select({ inicio: tarefasProcesso.inicio }).from(tarefasProcesso).where(eq(tarefasProcesso.tarefaId, tarefaId)).get();
    return l?.inicio ? (JSON.parse(l.inicio) as InicioDaTarefa) : { modo: 'aceitar-edicoes' };
  }

  /** Marca (ou limpa) que a equipe entregou sem pergunta e o fim da vez ainda vai fechar o passo. */
  marcarEntregaGravada(tarefaId: string, sim: boolean): void {
    this.banco
      .update(tarefasProcesso)
      .set({ entregaGravadaEm: sim ? new Date().toISOString() : null })
      .where(eq(tarefasProcesso.tarefaId, tarefaId))
      .run();
  }

  temEntregaGravada(tarefaId: string): boolean {
    return !!this.banco.select({ em: tarefasProcesso.entregaGravadaEm }).from(tarefasProcesso).where(eq(tarefasProcesso.tarefaId, tarefaId)).get()?.em;
  }

  /** Tarefas com entrega gravada à espera do fim da vez (para conciliar depois de reiniciar). */
  comEntregaGravada(): string[] {
    return this.banco
      .select({ id: tarefasProcesso.tarefaId, em: tarefasProcesso.entregaGravadaEm })
      .from(tarefasProcesso)
      .all()
      .filter((l) => l.em)
      .map((l) => l.id);
  }

  /** Todas as tarefas com processo congelado (para conciliar depois de reiniciar). */
  tarefasComProcesso(): string[] {
    return this.banco.select({ id: tarefasProcesso.tarefaId }).from(tarefasProcesso).all().map((l) => l.id);
  }

  /** Andamento da tarefa; `null` se o processo ainda não foi congelado. */
  andamento(tarefaId: string): AndamentoProcesso | null {
    const l = this.banco.select().from(tarefasProcesso).where(eq(tarefasProcesso.tarefaId, tarefaId)).get();
    if (!l) return null;
    return AndamentoProcesso.parse({ processo: JSON.parse(l.processo), padrao: l.padrao, passoAtual: l.passoAtual, passos: JSON.parse(l.passos) });
  }

  /** Muda um passo do andamento, guarda o passo atual e avisa a tela (`tarefa.processo`). */
  marcar(tarefaId: string, passoId: string, mudanca: Partial<AndamentoProcesso['passos'][number]>): AndamentoProcesso {
    const l = this.banco.select().from(tarefasProcesso).where(eq(tarefasProcesso.tarefaId, tarefaId)).get();
    const atual = this.andamento(tarefaId);
    if (!l || !atual) throw new NotFoundException({ mensagem: 'Esta tarefa ainda não tem processo de entrega.' });
    const i = atual.passos.findIndex((p) => p.id === passoId);
    if (i < 0) throw new NotFoundException({ mensagem: `O passo "${passoId}" não existe no processo desta tarefa.` });
    const { id: _id, ...resto } = mudanca;
    const passos = atual.passos.map((p, n) => (n === i ? { ...p, ...resto } : p));
    const estado = passos[i]!.estado;
    const passoAtual = ['rodando', 'aguardando-usuario', 'esperando-gatilho'].includes(estado) ? passoId : atual.passoAtual === passoId ? null : atual.passoAtual;
    const novo = AndamentoProcesso.parse({ ...atual, passoAtual, passos });
    this.banco
      .update(tarefasProcesso)
      .set({ passos: JSON.stringify(novo.passos), passoAtual, atualizadoEm: new Date().toISOString() })
      .where(eq(tarefasProcesso.tarefaId, tarefaId))
      .run();
    this.eventos.emitir({ tipo: 'tarefa.processo', projetoId: l.projetoId, tarefaId, andamento: novo });
    return novo;
  }
}
