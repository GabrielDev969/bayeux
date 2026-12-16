import type { ConteudoPergunta, JanelaLimite, ModoPermissao, ProvedorId, RegraPermissao, RespostaPergunta } from '@bayeux/core';
import type { FerramentaBayeux } from '@bayeux/mcp-server';

export type { RegraPermissao } from '@bayeux/core';
import type { AmbienteConta } from './contas.js';
import type { UsoAcumulado, UsoModelo } from './uso.js';

/** Esforço do Claude Code (`effort`). */
export type EsforcoProvedor = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface OpcoesSessao {
  /** Pasta do projeto (ou o worktree da tarefa, v0.9): o agente trabalha nela. */
  cwd: string;
  /** Pastas extras que o agente pode ler (a pasta do projeto, quando trabalha num worktree). */
  diretoriosAdicionais?: string[];
  /**
   * Repositórios vizinhos só para leitura (v0.12, projeto aberto sozinho que é repositório de um workspace): não
   * são diretórios de trabalho; o agente os lê por regras `Read` e nunca escreve nem roda comando neles.
   */
  vizinhosSomenteLeitura?: string[];
  /**
   * Negação dura do que é do Bayeux (v0.14, D-026): `git push`, `gh` que escreve no GitHub e, com `comProcesso`,
   * `git commit`, `git worktree add` e branch nova. Vale antes de qualquer pergunta, em todo modo.
   */
  negarGithub?: { comProcesso: boolean };
  /**
   * `gh` só de leitura (v0.15): a sessão não recebe credencial do GitHub. O `gh` do PATH dela é o script do Bayeux
   * (`bin`), que repassa o `argv` ao daemon (`url` + `/agente/gh`, com o `token` desta sessão); o daemon só roda o que
   * é leitura, com a conexão do Bayeux. `configVazia` é o `GH_CONFIG_DIR` da sessão (sem `hosts.yml`) e
   * `configDoDaemon` o do gh do daemon, que o agente nunca lê, como o `tokenDoDaemon` (o `daemon.json`, com o token da
   * API do daemon). O provedor lê este objeto a cada vez: o daemon troca o
   * `token` nele no começo de cada vez (o token só vale durante a vez).
   */
  ghLeitura?: { bin: string; configVazia: string; url: string; token: string; configDoDaemon?: string; tokenDoDaemon?: string };
  /** Pasta dos entregáveis da tarefa, relativa ao `cwd`. */
  pastaTarefa: string;
  /** Instruções acrescentadas ao prompt de sistema do provedor. */
  promptSistema: string;
  /** Ferramentas MCP do Bayeux, ligadas em toda sessão. */
  ferramentas: FerramentaBayeux[];
  /** Regras "permitir sempre" já dadas nesta tarefa. */
  regrasPermissao: RegraPermissao[];
  /** Modo de permissão (como o Shift+Tab do Claude Code). */
  modo: ModoPermissao;
  /** Apelido do modelo (`sonnet`, `opus`), fixado no início da sessão; sem ele, vale o padrão do provedor. */
  modelo?: string;
  /** Esforço, fixado no início da sessão junto com o modelo (trocar no meio invalida o cache). */
  esforco?: EsforcoProvedor;
  /** Último acumulado de uso visto nesta sessão (retomada): o provedor emite só a diferença. */
  usoAcumulado?: UsoAcumulado;
  /**
   * Servidores MCP a desligar nesta sessão (os vistos no projeto que a tarefa não liga). O servidor do
   * Bayeux nunca é desligado. Ausente = todos ligados.
   */
  mcpsDesligados?: string[];
  /** Variáveis da conta da sessão (`CLAUDE_CONFIG_DIR`, chave de API); ver `ambienteDaConta`. */
  ambiente?: AmbienteConta;
  /** Agentes passados na hora (projeto sem arquivos gerados; opção `agents` do Agent SDK). */
  agentes?: Record<string, { description: string; prompt: string; tools?: string[]; model?: string }>;
  /** Pastas de plugins locais (as skills do projeto sem arquivos gerados). */
  plugins?: string[];
  /** Configurações extras da sessão (o `settings.json` do projeto sem arquivos gerados: regras de negação e hook). */
  configuracoes?: Record<string, unknown>;
  /**
   * Ferramentas embutidas disponíveis (opção `tools` do Agent SDK), para permissão mínima por etapa (v0.10):
   * estudo e revisão só com `Read, Grep, Glob`. Ausente = todas. As ferramentas MCP do Bayeux ficam sempre.
   */
  ferramentasPermitidas?: string[];
  /** Limite de turnos do agente nesta sessão (`maxTurns`). */
  maxTurnos?: number;
  /** Etapa e agente da equipe (v0.10); só metadados (o agente simulado escolhe o roteiro por eles). */
  etapa?: string;
  agente?: string;
  /** Passo `agente` do processo de entrega (v0.14); só metadado (o agente simulado escolhe o roteiro por ele). */
  passo?: string;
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
  /** `id` liga o uso ao resultado (`ferramenta-fim`); provedores sem id mandam só nome e resumo. */
  | { tipo: 'ferramenta'; nome: string; resumo: string; id?: string }
  /** A ferramenta terminou: `saida` é o fim do que ela devolveu (texto puro, cortado). */
  | { tipo: 'ferramenta-fim'; id: string; erro: boolean; saida: string }
  /** Tarefas em segundo plano vivas agora (lista inteira: troca a anterior). */
  | { tipo: 'fundo'; tarefas: { id: string; tipo: string; descricao: string }[] }
  /** O agente espera a resposta: o daemon chama `responderPergunta` com o mesmo `id`. */
  | { tipo: 'pergunta'; id: string; conteudo: ConteudoPergunta }
  /** A pergunta deixou de valer (o agente foi interrompido antes da resposta). */
  | { tipo: 'pergunta-cancelada'; id: string }
  /** O usuário escolheu "permitir sempre": o daemon guarda a regra na sessão. */
  | { tipo: 'regra-permissao'; regra: RegraPermissao }
  /** O modo mudou pelo próprio agente (plano aprovado) ou o provedor confirmou outro modo ao começar. */
  | { tipo: 'modo'; modo: ModoPermissao }
  /** Uso deste `enviar` por modelo (diferença) e o novo acumulado da sessão, para o daemon guardar. */
  | { tipo: 'uso'; uso: UsoModelo[]; acumulado: UsoAcumulado }
  /** Uma resposta do laço principal: o peso dela, para dividir o uso da vez entre as etapas. */
  | { tipo: 'resposta'; peso: number }
  /** Limites da conta informados pelo provedor (`rate_limit_event`). */
  | { tipo: 'limites'; janelas: JanelaLimite[] }
  /** Contexto ocupado; `janela` 0 = tamanho ainda não informado. */
  | { tipo: 'contexto'; tokens: number; janela: number }
  /** Servidores MCP da sessão, como o provedor os carregou. */
  | { tipo: 'mcps'; servidores: string[] }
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
  /** Para uma tarefa em segundo plano da vez atual (comando ou subagente); sem vez rodando, não faz nada. */
  pararFundo(sessaoId: string, tarefaId: string): Promise<void>;
  /** Troca o modo de permissão; com o agente trabalhando, vale a partir da próxima ação. */
  mudarModo(sessaoId: string, modo: ModoPermissao): Promise<void>;
  custo(sessaoId: string): Promise<Custo>;
  /** Esquece a sessão (fechamento do daemon); interrompe se estiver rodando. */
  encerrar(sessaoId: string): Promise<void>;
  /** Uma resposta só, sem ferramentas nem sessão salva (resumos do grafo). */
  resumir(opts: OpcoesResumo): Promise<Resumo>;
  /** Chamada mínima só para ler os limites da conta ("Atualizar agora"). */
  verificarLimites(opts: { cwd: string; ambiente?: AmbienteConta }): Promise<VerificacaoLimites>;
  /**
   * Compacta a conversa (`/compact`) e devolve o resumo que o provedor escreveu. Só com o agente parado.
   * Também emite o uso da compactação pelo retorno.
   */
  compactar(sessaoId: string): Promise<{ resumo: string; uso: UsoModelo[]; acumulado: UsoAcumulado }>;
}

export interface OpcoesResumo {
  /** Instruções fixas (formato e regras). */
  sistema: string;
  /** O pedido com o material a resumir. */
  prompt: string;
  /** Apelido do modelo (`haiku`, `sonnet`). */
  modelo: string;
  /** Pasta onde o Claude Code roda (sem ler nada dela: sem ferramentas e sem configurações). */
  cwd: string;
  ambiente?: AmbienteConta;
  sinal?: AbortSignal;
}

export interface Resumo {
  texto: string;
  usd: number;
  /** Uso por modelo da chamada (registro de uso). */
  uso?: UsoModelo[];
}

/** Resultado do "Atualizar agora": os limites lidos e o uso da chamada mínima. */
export interface VerificacaoLimites {
  janelas: JanelaLimite[];
  uso: UsoModelo[];
  /** A conta não informa limites (chave de API): só o custo estimado vale. */
  semLimites: boolean;
}

export class ErroProvedor extends Error {}
