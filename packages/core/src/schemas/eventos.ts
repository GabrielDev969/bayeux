import { z } from 'zod';
import { ListaContas } from './contas.js';
import { CriacaoDocs } from './docs.js';
import { ConexaoGithub, GitTarefa, Notificacao, NovidadePr } from './git.js';
import { AtividadeSessao, Mensagem, Pergunta, Sessao } from './agente.js';
import { Alterados, EstadoIndexacao, EstadoResumos } from './grafo.js';
import { Projeto } from './projeto.js';
import { CampoTarefaBoard } from './quadros.js';
import { OrigemColuna, OrigemStatus, StatusTarefa, Tarefa } from './tarefas.js';
import { LimitesConta } from './uso.js';
import { MensagemQuadro, Orquestracao } from './equipes.js';
import { EventoClone } from './workspace.js';
import { AndamentoProcesso } from './processo.js';
import { AcaoBay, EstadoFala, EstadoVoz, MensagemBay } from './bay.js';

export const StatusDaemon = z.enum(['iniciando', 'pronto', 'erro']);
export type StatusDaemon = z.infer<typeof StatusDaemon>;

export const Evento = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('projeto.aberto'), projeto: Projeto }),
  z.object({ tipo: z.literal('projeto.atualizado'), projeto: Projeto }),
  z.object({ tipo: z.literal('projeto.removido'), id: z.uuid() }),
  /** Lista de contas mudou (nova, verificada, renomeada, removida, padrão trocada). */
  z.object({ tipo: z.literal('contas.atualizadas'), lista: ListaContas }),
  z.object({ tipo: z.literal('daemon.status'), status: StatusDaemon, versao: z.string() }),
  z.object({ tipo: z.literal('grafo.indexacao.iniciada'), projetoId: z.uuid(), completo: z.boolean() }),
  z.object({
    tipo: z.literal('grafo.indexacao.progresso'),
    projetoId: z.uuid(),
    processados: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  }),
  z.object({
    tipo: z.literal('grafo.indexacao.concluida'),
    projetoId: z.uuid(),
    estado: EstadoIndexacao,
    alterados: Alterados,
  }),
  z.object({ tipo: z.literal('grafo.indexacao.falhou'), projetoId: z.uuid(), mensagem: z.string() }),
  /** Arquivos mudaram no disco: os nós ficam marcados até a reindexação terminar. */
  z.object({ tipo: z.literal('grafo.nos.desatualizados'), projetoId: z.uuid(), ids: z.array(z.string()) }),
  /** Resultado de uma reindexação: só os nós que mudaram. */
  z.object({ tipo: z.literal('grafo.nos.atualizados'), projetoId: z.uuid(), alterados: Alterados }),
  /** Progresso e fim dos resumos escritos por IA. */
  z.object({ tipo: z.literal('grafo.resumos.atualizados'), projetoId: z.uuid(), estado: EstadoResumos }),
  /** Instruções para IA geradas, salvas ou trazidas para a fonte. */
  z.object({ tipo: z.literal('instrucoes.atualizadas'), projetoId: z.uuid(), caminhos: z.array(z.string()) }),
  /** Itens da biblioteca de uma conta mudaram (com a biblioteca compartilhada, `contaId` é `null`). */
  z.object({ tipo: z.literal('biblioteca.atualizada'), contaId: z.uuid().nullable() }),
  /** Itens da biblioteca adicionados, atualizados ou removidos num projeto. */
  z.object({ tipo: z.literal('projeto.biblioteca'), projetoId: z.uuid() }),
  /** Pacotes de documentação instalados, removidos ou marcados como verificados (v0.8). */
  z.object({ tipo: z.literal('docs.atualizada') }),
  /** Conexão com o GitHub mudou (v0.9). */
  z.object({ tipo: z.literal('github.conexao'), conexao: ConexaoGithub }),
  /** Branch, worktree, PR ou CI de uma tarefa mudou (v0.9). */
  z.object({ tipo: z.literal('tarefa.git'), projetoId: z.uuid(), tarefaId: z.uuid(), git: GitTarefa }),
  /** Revisões e comentários novos no PR, de outras pessoas (o app recarrega a aba do PR). */
  z.object({ tipo: z.literal('tarefa.pr'), projetoId: z.uuid(), tarefaId: z.uuid(), numero: z.number().int(), novidades: z.array(NovidadePr) }),
  /**
   * Revisão ou comentário novo no PR de outra pessoa (v0.14): acorda o passo do processo com o gatilho `revisao-no-pr`.
   * O texto é de terceiros: vai ao agente citado, como dado.
   */
  z.object({
    tipo: z.literal('pr.revisao-nova'),
    projetoId: z.uuid(),
    tarefaId: z.uuid(),
    numero: z.number().int(),
    repo: z.string(),
    itens: z.array(z.object({ novidade: NovidadePr, corpo: z.string(), externo: z.boolean(), achados: z.boolean() })),
  }),
  /**
   * Revisão no PR que não acordou o passo do processo (v0.14): de pessoa de fora ou com trechos suspeitos de instrução.
   * O usuário lê na aba do PR e, se quiser, manda ao agente ("Mandar para o agente").
   */
  z.object({
    tipo: z.literal('processo.revisao-retida'),
    projetoId: z.uuid(),
    tarefaId: z.uuid(),
    passo: z.string(),
    numero: z.number().int(),
    itens: z.array(z.object({ tipo: z.enum(['revisao', 'conversa', 'linha']), id: z.number().int(), autor: z.string(), motivo: z.string() })),
  }),
  /** Notificação enviada aos canais (Telegram, ntfy); o desktop mostra as de PR e CI (v0.9). */
  z.object({ tipo: z.literal('notificacao'), notificacao: Notificacao }),
  /** Progresso de um pacote sendo criado a partir de link ou PDF. */
  z.object({ tipo: z.literal('docs.criacao'), criacao: CriacaoDocs }),
  /** Docs de um projeto mudaram (pacote adicionado, removido, dependência nova, busca sem pacote). */
  z.object({ tipo: z.literal('projeto.docs'), projetoId: z.uuid() }),
  /** Tarefa mudou de coluna num quadro (v0.13). */
  z.object({
    tipo: z.literal('tarefa.coluna'),
    projetoId: z.uuid(),
    tarefaId: z.uuid(),
    quadroId: z.uuid(),
    de: z.uuid().nullable(),
    para: z.uuid(),
    origem: OrigemColuna,
  }),
  /** Campos da tarefa mudaram (v0.13). */
  z.object({
    tipo: z.literal('tarefa.campos'),
    projetoId: z.uuid(),
    tarefaId: z.uuid(),
    campos: z.array(z.union([CampoTarefaBoard, z.literal('labels')])),
    origem: OrigemColuna,
  }),
  /** Mudança vinda do board do GitHub (v0.13). */
  z.object({
    tipo: z.literal('tarefa.board'),
    projetoId: z.uuid(),
    tarefaId: z.uuid(),
    quadroId: z.uuid(),
    colunaId: z.uuid().nullable(),
    campos: z.array(z.string()),
    por: z.string().nullable(),
    conflito: z.string().nullable(),
  }),
  /** Andamento do processo de entrega da tarefa mudou (v0.14). */
  z.object({ tipo: z.literal('tarefa.processo'), projetoId: z.uuid(), tarefaId: z.uuid(), andamento: AndamentoProcesso }),
  /** Issues novas atribuídas ao usuário nos quadros ligados (v0.14). */
  z.object({
    tipo: z.literal('board.issues-novas'),
    projetoId: z.uuid(),
    quadroId: z.uuid(),
    issues: z.array(z.object({ repo: z.string(), numero: z.number().int(), titulo: z.string(), url: z.string() })),
  }),
  z.object({ tipo: z.literal('tarefa.criada'), projetoId: z.uuid(), tarefa: Tarefa }),
  /** Qualquer mudança na tarefa (prompt, status...). Traz a tarefa inteira. */
  z.object({ tipo: z.literal('tarefa.atualizada'), projetoId: z.uuid(), tarefa: Tarefa }),
  z.object({
    tipo: z.literal('tarefa.status'),
    projetoId: z.uuid(),
    tarefaId: z.uuid(),
    de: StatusTarefa,
    para: StatusTarefa,
    origem: OrigemStatus.optional(),
    /** Por que mudou (orçamento estourado, bloqueio...), quando o Bayeux sabe. */
    motivo: z.string().optional(),
  }),
  /** Sessão criada ou mudou de estado/custo. */
  z.object({ tipo: z.literal('sessao.atualizada'), projetoId: z.uuid(), sessao: Sessao }),
  /** Mensagem gravada no histórico da conversa. */
  /** Mensagem nova, ou a mesma regravada (a ferramenta terminou): quem recebe troca pelo `id`. */
  z.object({ tipo: z.literal('sessao.mensagem'), projetoId: z.uuid(), tarefaId: z.uuid(), mensagem: Mensagem }),
  /** O que o agente está fazendo agora (ferramenta, tempo da vez, segundo plano). */
  z.object({ tipo: z.literal('sessao.atividade'), projetoId: z.uuid(), tarefaId: z.uuid(), atividade: AtividadeSessao }),
  /** Texto parcial do agente (streaming); não é gravado. A mensagem final chega em `sessao.mensagem`. */
  z.object({
    tipo: z.literal('sessao.delta'),
    projetoId: z.uuid(),
    tarefaId: z.uuid(),
    sessaoId: z.uuid(),
    texto: z.string(),
  }),
  /** Pergunta ou permissão nova; traz o código e o título da tarefa para a notificação. */
  z.object({
    tipo: z.literal('sessao.pergunta'),
    projetoId: z.uuid(),
    codigo: z.string(),
    titulo: z.string(),
    pergunta: Pergunta,
  }),
  /** Limites de uma conta mudaram (amostra nova de uma conversa ou do "Atualizar agora"). */
  z.object({ tipo: z.literal('limites.atualizados'), limites: LimitesConta }),
  /** Uma janela passou de 80% ou de 95% (uma vez por ciclo); o desktop mostra a notificação. */
  z.object({
    tipo: z.literal('limites.alerta'),
    contaId: z.string(),
    nome: z.string(),
    janela: z.string(),
    limiar: z.number().int(),
    utilizacao: z.number(),
    renovaEm: z.iso.datetime().nullable(),
  }),
  /** Pergunta respondida ou expirada. */
  z.object({ tipo: z.literal('sessao.pergunta.atualizada'), projetoId: z.uuid(), pergunta: Pergunta }),
  /** Orquestração da equipe mudou: etapa, agente, rodada, fila, bloqueio, pausa (v0.10). */
  z.object({ tipo: z.literal('orquestracao.atualizada'), projetoId: z.uuid(), orquestracao: Orquestracao }),
  /** Pergunta de um agente a outro, registrada no quadro (`enviar_mensagem`, v0.10). */
  z.object({ tipo: z.literal('quadro.mensagem'), projetoId: z.uuid(), mensagem: MensagemQuadro }),
  /** Ação do Bay mudou de estado (confirmada, cancelada, falhou, v0.11). */
  z.object({ tipo: z.literal('bay.acao'), conversaId: z.uuid(), acao: AcaoBay }),
  /** Modelo de voz: download e estado (v0.11). */
  z.object({ tipo: z.literal('bay.voz'), voz: EstadoVoz }),
  /** Download e estado da voz do Bay (faber, D-020). */
  z.object({ tipo: z.literal('bay.fala'), fala: EstadoFala }),
  /** O Bay anuncia algo (v0.11); `falar`: interruptor e categoria ligados e fora do horário de silêncio. */
  z.object({ tipo: z.literal('bay.aviso'), conversaId: z.uuid(), mensagem: MensagemBay, falar: z.boolean() }),
  /** Clone de um repositório para o workspace: andamento, fim e erro (v0.12). */
  EventoClone,
]);
export type Evento = z.infer<typeof Evento>;

/** Prefixo do subprotocolo WebSocket que carrega o token: `bayeux.<token>`. */
export const PREFIXO_SUBPROTOCOLO = 'bayeux.';
