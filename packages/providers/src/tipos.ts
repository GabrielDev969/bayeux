import type { ConteudoPergunta, ProvedorId, RespostaPergunta } from '@bayeux/core';
import type { FerramentaBayeux } from '@bayeux/mcp-server';

/** "Permitir sempre nesta tarefa": ferramenta e, opcionalmente, o conteúdo (ex.: `pnpm test:*` para o Bash). */
export interface RegraPermissao {
  ferramenta: string;
  conteudo?: string;
}

export interface OpcoesSessao {
  /** Pasta do projeto: o agente trabalha nela. */
  cwd: string;
  /** Pasta dos entregáveis da tarefa, relativa ao `cwd`. */
  pastaTarefa: string;
  /** Instruções acrescentadas ao prompt de sistema do provedor. */
  promptSistema: string;
  /** Ferramentas MCP do Bayeux, ligadas em toda sessão. */
  ferramentas: FerramentaBayeux[];
  /** Regras "permitir sempre" já dadas nesta tarefa. */
  regrasPermissao: RegraPermissao[];
  /** Sem modelo, vale o padrão do provedor (o roteamento por complexidade chega na v0.6). */
  modelo?: string;
}

export interface Custo {
  tokensEntrada: number;
  tokensSaida: number;
  usd: number;
}

export interface SessaoProvedor {
  /** ID da sessão no provedor; guardado pelo daemon para retomar. */
  id: string;
}

/** O que o agente faz durante um `enviar`, na ordem em que acontece. */
export type EventoAgente =
  /** Texto parcial (streaming). */
  | { tipo: 'delta'; texto: string }
  /** Bloco de texto completo do agente. */
  | { tipo: 'texto'; texto: string }
  | { tipo: 'ferramenta'; nome: string; resumo: string }
  /** O agente espera a resposta: o daemon chama `responderPergunta` com o mesmo `id`. */
  | { tipo: 'pergunta'; id: string; conteudo: ConteudoPergunta }
  /** A pergunta deixou de valer (o agente foi interrompido antes da resposta). */
  | { tipo: 'pergunta-cancelada'; id: string }
  /** O usuário escolheu "permitir sempre": o daemon guarda a regra na sessão. */
  | { tipo: 'regra-permissao'; regra: RegraPermissao }
  /** Custo deste `enviar` (não acumulado). */
  | { tipo: 'custo'; custo: Custo }
  | { tipo: 'fim'; resultado: 'sucesso' | 'erro' | 'interrompida'; mensagem?: string };

/**
 * Interface de provedor da especificação ("Provedores de IA e roadmap").
 * `retomarSessao` recebe as opções de novo porque o daemon pode ter reiniciado: o provedor não guarda nada em disco.
 */
export interface AIProvider {
  readonly id: ProvedorId;
  iniciarSessao(opts: OpcoesSessao): Promise<SessaoProvedor>;
  retomarSessao(sessaoId: string, opts: OpcoesSessao): Promise<SessaoProvedor>;
  /** Uma vez do agente: roda até ele terminar, ser interrompido ou falhar. Uma vez por sessão ao mesmo tempo. */
  enviar(sessaoId: string, mensagem: string): AsyncIterable<EventoAgente>;
  responderPergunta(sessaoId: string, perguntaId: string, resposta: RespostaPergunta): Promise<void>;
  interromper(sessaoId: string): Promise<void>;
  custo(sessaoId: string): Promise<Custo>;
  /** Esquece a sessão (fechamento do daemon); interrompe se estiver rodando. */
  encerrar(sessaoId: string): Promise<void>;
}

export class ErroProvedor extends Error {}
