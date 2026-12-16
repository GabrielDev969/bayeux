import { ConflictException, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { travaDoPasso, type AndamentoProcesso, type ConteudoPergunta, type GitTarefa, type PassoProcesso, type Tarefa } from '@bayeux/core';
import { eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../banco/banco';
import { tarefas as tabelaTarefas } from '../banco/schema';
import { ConteudoMudouNoCommit, GitService, type TravaDaPublicacao } from '../git/git.service';
import { IssuesService } from '../git/issues.service';
import { TarefasService } from '../tarefas/tarefas.service';
import { ProcessoService } from './processo.service';

/** O que a porta pede às sessões (registrado pelo `SessoesService`, pela execução: evita o ciclo entre os serviços). */
export interface PontePorta {
  avisar(sessaoId: string, texto: string, nivel?: 'info' | 'erro'): void;
  sessaoDaVez(projetoId: string, tarefaId: string): string | null;
  abrirEntrega(projetoId: string, tarefaId: string): Promise<void>;
  /** Pergunta `github` na conversa da vez, sem mudar o status da tarefa; `null` se a tarefa não tem conversa. */
  perguntarGithub(projetoId: string, tarefaId: string, conteudo: Extract<ConteudoPergunta, { tipo: 'github' }>): Promise<string | null>;
}

export type AcaoEscrita = 'comentario' | 'campos';

/** O worktree (ou o texto do PR) mudou depois do sim, ou da prévia: a aprovação não vale (a pergunta da entrega volta). */
export class EntregaMudou extends ConflictException {
  constructor(mensagem = 'A entrega mudou depois da aprovação.') {
    super({ mensagem });
  }
}

const SEM_APROVACAO = 'A entrega precisa ser aprovada antes de publicar.';

/**
 * Porta única para o GitHub (v0.14, D-026): toda escrita visível ao time que vem da orquestração ou do agente passa
 * por aqui. Com a trava ligada, `publicar` e `tirarRascunho` exigem a aprovação da entrega com o worktree igual ao
 * do sim (a aprovação é consumida por uma publicação); comentário e campo não declarado viram a pergunta `github` e
 * só seguem com o sim. Com a trava desligada, seguem direto e a conversa da tarefa registra cada escrita. O que o
 * usuário faz na tela não passa por aqui. Tarefa sem processo (de antes da v0.14) e o processo padrão seguem como
 * na v0.13: a aprovação é a da pergunta da entrega e os comentários de status saem direto.
 */
@Injectable()
export class PortaGithubService implements OnModuleInit {
  private readonly logger = new Logger('PortaGithub');
  private ponte: PontePorta | null = null;
  /** Escritas esperando o sim, pela pergunta `github` (só em memória: ao reiniciar, a pergunta expira). */
  private readonly pendentes = new Map<string, { tarefaId: string; descricao: string; fazer: () => Promise<void> }>();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly processo: ProcessoService,
    private readonly git: GitService,
    private readonly tarefas: TarefasService,
    private readonly issues: IssuesService,
  ) {}

  onModuleInit(): void {
    // O status na issue (comentário ou label `bayeux:*`) vindo da orquestração ou do agente passa pela porta.
    // É o caminho da v0.13: no processo padrão e sem processo, segue direto (`legado`).
    this.issues.definirPorta((tarefaId, acao, alvo, previa, fazer, campos) => this.escreverNaVez(tarefaId, acao, alvo, previa, fazer, campos, { legado: true }));
  }

  definirPonte(p: PontePorta): void {
    this.ponte = p;
  }

  // ── Publicar e tirar de rascunho ────────────────────────────────────────────

  /**
   * Push e PR (em rascunho, se o passo disser). Com a trava ligada, exige a aprovação guardada com a assinatura de
   * agora, conferida dentro da vez da fila do commit (`TravaDaPublicacao`); se mudou, lança 409 e a pergunta da
   * entrega volta. A aprovação é consumida na mesma vez, depois do sucesso: falhou o push, "Tentar de novo" ainda a
   * usa (a assinatura é do conteúdo, não do `HEAD`). `tentarDeNovo` no processo padrão segue como na v0.13.
   */
  async publicar(tarefa: Tarefa, passo: PassoProcesso | null, opcoes: { tentarDeNovo?: boolean } = {}): Promise<GitTarefa[]> {
    const { trava, semTrava } = this.travaDe(tarefa, passo, opcoes.tentarDeNovo ?? false);
    let gits: GitTarefa[];
    try {
      gits = await this.git.publicar(tarefa, { ...(passo?.rascunho ? { rascunho: true } : {}), ...(trava ? { trava } : {}) });
    } catch (erro) {
      // Mudou entre a conferência e o commit: o commit foi desfeito, nada saiu; a aprovação volta.
      if (erro instanceof ConteudoMudouNoCommit) {
        this.processo.gravarAprovacao(tarefa.id, null);
        const a = this.processo.andamento(tarefa.id);
        if (a) await this.reabrirAprovacao(tarefa, a, passo);
        throw new EntregaMudou();
      }
      throw erro;
    }
    if (semTrava) this.registrar(tarefa, `Publicado sem aprovação (${semTrava}).`);
    return gits;
  }

  /** "Ready for review" do PR, pela mesma regra do `publicar`. */
  async tirarRascunho(tarefa: Tarefa, passo: PassoProcesso | null): Promise<GitTarefa[]> {
    const { trava, semTrava } = this.travaDe(tarefa, passo, false);
    const gits = await this.git.tirarRascunho(tarefa, trava ?? undefined);
    if (semTrava) this.registrar(tarefa, `PR tirado de rascunho sem aprovação (${semTrava}).`);
    return gits;
  }

  /** A trava que vale para esta publicação (`null` se não confere) e, desligada, onde. */
  private travaDe(tarefa: Tarefa, passo: PassoProcesso | null, tentarDeNovo: boolean): { trava: TravaDaPublicacao | null; semTrava: string | null } {
    const a = this.processo.andamento(tarefa.id);
    // Sem processo (tarefa de antes da v0.14): a aprovação é a da pergunta da entrega, que acabou de acontecer.
    if (!a) return { trava: null, semTrava: null };
    const ligada = passo ? travaDoPasso(a.processo, passo) : a.processo.trava;
    if (!ligada) return { trava: null, semTrava: this.ondeDesligada(passo) };
    if (tentarDeNovo && a.padrao) return { trava: null, semTrava: null };
    return {
      semTrava: null,
      trava: {
        conferir: async () => {
          const aprovacao = this.processo.aprovacao(tarefa.id);
          if (!aprovacao) throw new ConflictException({ mensagem: SEM_APROVACAO });
          // O conteúdo (árvore e texto do PR) e o histórico (`HEAD` da prévia, ou um commit do Bayeux em cima) têm de bater.
          const historico = aprovacao.cabecas ? await this.git.historicoConfere(tarefa, aprovacao.cabecas) : false;
          const estado = historico ? await this.git.estadoDaEntrega(tarefa) : null;
          if (!estado || estado.assinatura !== aprovacao.assinatura) {
            this.processo.gravarAprovacao(tarefa.id, null);
            await this.reabrirAprovacao(tarefa, this.processo.andamento(tarefa.id) ?? a, passo);
            throw new EntregaMudou();
          }
          // O commit tem de levar exatamente estas árvores (o `GitService` confere antes do push).
          return estado.arvoresPorRepo;
        },
        consumir: () => this.processo.gravarAprovacao(tarefa.id, null),
      },
    };
  }

  /** O passo `aprovar-entrega` antes de `passo` volta a esperar o usuário (os seguintes a pendente) e a pergunta volta. */
  private async reabrirAprovacao(tarefa: Tarefa, a: AndamentoProcesso, passo: PassoProcesso | null): Promise<void> {
    const passos = a.processo.passos;
    const ate = passo ? passos.findIndex((p) => p.id === passo.id) : passos.length;
    const i = passos.slice(0, ate < 0 ? passos.length : ate).map((p) => p.acao).lastIndexOf('aprovar-entrega');
    if (i < 0) return;
    for (const p of passos.slice(i + 1)) {
      if (a.passos.find((x) => x.id === p.id)?.estado !== 'pendente') this.processo.marcar(tarefa.id, p.id, { estado: 'pendente', terminadoEm: null, aviso: null });
    }
    const aprovar = a.passos.find((x) => x.id === passos[i]!.id)!;
    this.processo.marcar(tarefa.id, aprovar.id, { estado: 'aguardando-usuario', rodadas: aprovar.rodadas + 1, iniciadoEm: new Date().toISOString(), terminadoEm: null, aviso: null });
    await this.ponte?.abrirEntrega(tarefa.projetoId, tarefa.id);
  }

  // ── Comentários e campos ────────────────────────────────────────────────────

  /**
   * Comentário ou campos da issue. Segue direto com a trava desligada (registrando na conversa) ou, para campos,
   * quando todos estão em `passo.campos`; senão cria a pergunta `github` e só chama `fazer` com o sim. Só as
   * escritas que já existiam na v0.13 (`legado`: comentário/label do status e `mover_coluna`) seguem direto no
   * processo padrão e sem processo; as novas (`atualizar_campos_issue`) passam pela trava em todo processo — o
   * padrão tem a trava ligada e não declara campos, e a tarefa de antes da v0.14 vale como o padrão.
   */
  async escrever(
    tarefa: Tarefa,
    passo: PassoProcesso | null,
    acao: AcaoEscrita,
    alvo: string,
    previa: string,
    fazer: () => Promise<void>,
    campos: string[] = [],
    opcoes: { legado?: boolean } = {},
  ): Promise<'feito' | 'pergunta' | 'sem-conversa'> {
    const a = this.processo.andamento(tarefa.id);
    if (opcoes.legado && (!a || a.padrao)) {
      await fazer();
      return 'feito';
    }
    const trava = !a ? true : passo ? travaDoPasso(a.processo, passo) : a.processo.trava;
    const descricao = acao === 'comentario' ? `Comentário em ${alvo}` : `Campos de ${alvo}`;
    if (!trava) {
      await fazer();
      this.registrar(tarefa, `${descricao} sem aprovação (${this.ondeDesligada(passo)}): ${previa}`);
      return 'feito';
    }
    if (acao === 'campos' && passo && campos.length && campos.every((c) => (passo.campos as string[]).includes(c))) {
      await fazer();
      return 'feito';
    }
    const id = await this.ponte?.perguntarGithub(tarefa.projetoId, tarefa.id, { tipo: 'github', acao, alvo, previa });
    if (!id) {
      this.logger.warn(`${tarefa.codigo}: ${descricao} não foi escrito (trava ligada e a tarefa não tem conversa para perguntar).`);
      return 'sem-conversa';
    }
    this.pendentes.set(id, { tarefaId: tarefa.id, descricao, fazer });
    return 'pergunta';
  }

  /** Como `escrever`, com o passo da vez da tarefa (ou nenhum: vale a trava do processo). */
  async escreverNaVez(
    tarefaId: string,
    acao: AcaoEscrita,
    alvo: string,
    previa: string,
    fazer: () => Promise<void>,
    campos: string[] = [],
    opcoes: { legado?: boolean } = {},
  ) {
    const tarefa = this.tarefaDe(tarefaId);
    const a = this.processo.andamento(tarefaId);
    const passo = a?.passoAtual ? (a.processo.passos.find((p) => p.id === a.passoAtual) ?? null) : null;
    return this.escrever(tarefa, passo, acao, alvo, previa, fazer, campos, opcoes);
  }

  /**
   * `mover_coluna` do agente (v0.14): a coluna que o passo da vez declara (`coluna` ou `colunaAoTerminar`) segue
   * direto, porque aprovar o processo a autorizou; qualquer outra passa pela trava como campo (`coluna`).
   */
  async moverColuna(tarefaId: string, coluna: string, alvo: string, fazer: () => Promise<void>) {
    const a = this.processo.andamento(tarefaId);
    const passo = a?.passoAtual ? (a.processo.passos.find((p) => p.id === a.passoAtual) ?? null) : null;
    const igual = (c: string | undefined) => !!c && c.trim().toLowerCase() === coluna.trim().toLowerCase();
    if (passo && (igual(passo.coluna) || igual(passo.colunaAoTerminar))) {
      await fazer();
      return 'feito' as const;
    }
    return this.escrever(this.tarefaDe(tarefaId), passo, 'campos', alvo, `vai mover para a coluna ${coluna}`, fazer, ['coluna'], { legado: true });
  }

  /** Há uma escrita esperando a resposta desta pergunta `github`? */
  temPendente(perguntaId: string): boolean {
    return this.pendentes.has(perguntaId);
  }

  /** Resposta à pergunta `github`: com o sim, a escrita acontece agora (erro vai para a conversa). */
  async responder(perguntaId: string, permitir: boolean): Promise<void> {
    const p = this.pendentes.get(perguntaId);
    if (!p) return;
    this.pendentes.delete(perguntaId);
    if (!permitir) return;
    try {
      await p.fazer();
    } catch (erro) {
      this.registrar(this.tarefaDe(p.tarefaId), `${p.descricao} falhou: ${(erro as Error).message}`, 'erro');
    }
  }

  // ── Apoio ───────────────────────────────────────────────────────────────────

  private tarefaDe(tarefaId: string): Tarefa {
    const l = this.banco.select({ projetoId: tabelaTarefas.projetoId }).from(tabelaTarefas).where(eq(tabelaTarefas.id, tarefaId)).get();
    if (!l) throw new Error(`Tarefa ${tarefaId} não encontrada.`);
    return this.tarefas.obter(l.projetoId, tarefaId).tarefa;
  }

  private ondeDesligada(passo: PassoProcesso | null): string {
    return passo ? `trava desligada no passo ${passo.nome}` : 'trava desligada no processo';
  }

  /** Registra no histórico da tarefa e na conversa uma escrita feita sem pergunta (ou a falha de uma escrita). */
  private registrar(tarefa: Tarefa, texto: string, nivel: 'info' | 'erro' = 'info'): void {
    try {
      this.tarefas.anotarNoHistorico(tarefa.projetoId, tarefa.id, 'sistema', texto);
    } catch (erro) {
      this.logger.warn(`${tarefa.codigo}: histórico: ${(erro as Error).message}`);
    }
    const sessaoId = this.ponte?.sessaoDaVez(tarefa.projetoId, tarefa.id) ?? null;
    if (sessaoId) this.ponte!.avisar(sessaoId, texto, nivel);
    this.logger.log(`${tarefa.codigo}: ${texto}`);
  }
}
