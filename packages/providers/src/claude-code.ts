import {
  createSdkMcpServer,
  query,
  tool,
  type CanUseTool,
  type PermissionResult,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type { ConteudoPergunta, ItemEscolha, ModoPermissao, RespostaPergunta } from '@bayeux/core';
import { executarFerramenta, NOME_SERVIDOR, type FerramentaBayeux } from '@bayeux/mcp-server';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Canal } from './canal.js';
import { aplicarAmbiente } from './contas.js';
import { converterMensagem, mensagemDeErro, type EstadoConversao } from './conversao.js';
import { janelasDoEvento } from './limites.js';
import { diferencaUso, juntarAcumulado, somarUso, usoDoResultado, type UsoAcumulado, type UsoModelo } from './uso.js';
import { MODO_SDK, nomeVisivel, regraPara, resumirEntrada } from './permissoes.js';
import { ganchoGithub, negarEscritaGithub, regrasDaSessao } from './github-negado.js';
import { ambienteDaSessao, ambienteSemGithub } from './ambiente.js';
import {
  comandosForaDoIsolamento,
  configuracoesComVizinhos,
  faltaIsolamento,
  ganchoDosVizinhos,
  isolamentoDosVizinhos,
  MSG_SEM_ISOLAMENTO,
  negarNoVizinho,
  regraLembradaLibera,
  type Vizinhos,
} from './vizinhos.js';
import {
  ErroProvedor,
  type AIProvider,
  type Custo,
  type EventoAgente,
  type OpcoesResumo,
  type OpcoesSessao,
  type Resumo,
  type SessaoProvedor,
  type VerificacaoLimites,
} from './tipos.js';
import type { AmbienteConta } from './contas.js';

/** Identificação do Bayeux nas chamadas do Agent SDK. */
const CLIENTE = 'bayeux/0.7.0';

/** Uso de uma chamada avulsa (sem sessão salva): o acumulado dela inteiro. */
function usoAvulso(m: Extract<SDKMessage, { type: 'result' }>): UsoModelo[] {
  const { acumulado, estimados } = usoDoResultado(m);
  return diferencaUso({}, acumulado, estimados);
}

interface PerguntaAberta {
  conteudo: ConteudoPergunta;
  responder(resposta: RespostaPergunta): void;
}

interface Execucao {
  consulta: Query;
  abortar: AbortController;
  estado: EstadoConversao;
  perguntas: Map<string, PerguntaAberta>;
}

interface Registro {
  opts: OpcoesSessao;
  /** Já houve uma vez do agente: a próxima usa `resume`. */
  iniciada: boolean;
  custo: Custo;
  /** Último acumulado do Claude Code nesta sessão (o `result` é acumulado; só a diferença conta). */
  usoAcumulado: UsoAcumulado;
  execucao: Execucao | null;
}

/** Resposta às ferramentas que mexem no projeto enquanto o agente está no modo plano. */
export const MSG_PLANO = 'Modo plano: esta ferramenta mexe no projeto. Apresente o plano e espere a aprovação antes.';

/** Tempo para o `interrupt` responder antes de abortar o processo do Claude Code. */
const ESPERA_INTERRUPCAO_MS = 5_000;

function servidorMcp(ferramentas: FerramentaBayeux[]) {
  return createSdkMcpServer({
    name: NOME_SERVIDOR,
    version: '0.5.0',
    tools: ferramentas.map((f) =>
      tool(
        f.nome,
        f.descricao,
        f.entrada,
        async (args) => {
          const r = await executarFerramenta(f, args as Record<string, unknown>);
          return { content: [{ type: 'text' as const, text: r.texto }], isError: r.erro };
        },
        // As que não mexem nos arquivos do projeto (status, pergunta) funcionam também no modo plano.
        { annotations: { readOnlyHint: !f.alteraProjeto } },
      ),
    ),
  });
}

/**
 * Configurações da sessão: as do projeto sem arquivos gerados mais a lista de servidores MCP negados
 * da tarefa (`deniedMcpServers`, que vale em qualquer camada de configuração).
 */
function configuracoesDaSessao(opts: OpcoesSessao): Record<string, unknown> | undefined {
  const comVizinhos = configuracoesComVizinhos(opts.configuracoes, opts.vizinhosSomenteLeitura);
  const negados = (opts.mcpsDesligados ?? []).filter((n) => n !== NOME_SERVIDOR);
  if (!negados.length) return comVizinhos;
  const base = comVizinhos ?? {};
  const atuais = Array.isArray(base.deniedMcpServers) ? (base.deniedMcpServers as unknown[]) : [];
  return { ...base, deniedMcpServers: [...atuais, ...negados.map((serverName) => ({ serverName }))] };
}

/** Reserva para servidores que a negação não pegou (de plugins, por exemplo): desliga depois do `init`. */
async function desligarMcps(consulta: Query, servidores: { name: string; status: string }[] | undefined, desligados: string[] | undefined) {
  const fora = new Set((desligados ?? []).filter((n) => n !== NOME_SERVIDOR));
  if (!fora.size) return;
  for (const s of servidores ?? []) {
    if (!fora.has(s.name) || s.status === 'disabled') continue;
    try {
      await consulta.toggleMcpServer(s.name, false);
    } catch {
      // Servidor que não aceita ser desligado continua ligado; o agente segue normalmente.
    }
  }
}

/**
 * Limites de uma chave de API pelos cabeçalhos `anthropic-ratelimit-*` de uma contagem de tokens
 * (gratuita). Sem os cabeçalhos, a conta fica só com o custo estimado (D-011).
 */
async function limitesDaChave(chave: string): Promise<VerificacaoLimites['janelas']> {
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages/count_tokens', {
      method: 'POST',
      headers: { 'x-api-key': chave, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'claude-haiku-5-5', messages: [{ role: 'user', content: 'ok' }] }),
      signal: AbortSignal.timeout(15_000),
    });
    const janelas: VerificacaoLimites['janelas'] = [];
    for (const tipo of ['requests', 'input-tokens', 'output-tokens', 'tokens']) {
      const limite = Number(r.headers.get(`anthropic-ratelimit-${tipo}-limit`));
      const restante = Number(r.headers.get(`anthropic-ratelimit-${tipo}-remaining`));
      if (!Number.isFinite(limite) || limite <= 0 || !Number.isFinite(restante)) continue;
      const reset = r.headers.get(`anthropic-ratelimit-${tipo}-reset`);
      janelas.push({
        janela: `api_${tipo.replace(/-/g, '_')}`,
        utilizacao: Math.max(0, 1 - restante / limite),
        renovaEm: reset && !Number.isNaN(Date.parse(reset)) ? new Date(reset).toISOString() : null,
        status: restante > 0 ? 'allowed' : 'rejected',
      });
    }
    return janelas;
  } catch {
    return [];
  }
}

/** Lê o `AskUserQuestion` do Claude Code como uma pergunta de escolha. */
function itensDeEscolha(entrada: Record<string, unknown>): ItemEscolha[] {
  const perguntas = Array.isArray(entrada.questions) ? (entrada.questions as Record<string, unknown>[]) : [];
  return perguntas.map((p) => ({
    pergunta: String(p.question ?? ''),
    titulo: String(p.header ?? ''),
    multipla: p.multiSelect === true,
    opcoes: (Array.isArray(p.options) ? (p.options as Record<string, unknown>[]) : []).map((o) => ({
      rotulo: String(o.label ?? ''),
      descricao: String(o.description ?? ''),
    })),
  }));
}

/**
 * Provedor do Claude Code pelo Agent SDK, com o login padrão já feito na máquina: o ambiente do processo
 * segue intacto (sem `CLAUDE_CONFIG_DIR`, sem chave) e o Bayeux nunca lê, copia ou envia a credencial.
 */
export class ClaudeCodeProvider implements AIProvider {
  readonly id = 'claude-code' as const;
  private readonly sessoes = new Map<string, Registro>();

  async resumir(opts: OpcoesResumo): Promise<Resumo> {
    const abortar = new AbortController();
    const aoAbortar = () => abortar.abort();
    opts.sinal?.addEventListener('abort', aoAbortar, { once: true });
    try {
      const consulta = query({
        prompt: opts.prompt,
        options: {
          cwd: opts.cwd,
          abortController: abortar,
          model: opts.modelo,
          maxTurns: 1,
          // Sem ferramentas, sem CLAUDE.md, plugins ou MCPs: só o material do prompt (anti-alucinação e custo).
          tools: [],
          settingSources: [],
          persistSession: false,
          systemPrompt: opts.sistema,
          env: { ...ambienteSemGithub(process.env, opts.ambiente), CLAUDE_AGENT_SDK_CLIENT_APP: CLIENTE },
        },
      });
      for await (const m of consulta) {
        if (m.type !== 'result') continue;
        if (m.subtype !== 'success' || m.is_error) throw new ErroProvedor(`O resumo falhou (${m.subtype}).`);
        return { texto: m.result.trim(), usd: m.total_cost_usd ?? 0, uso: usoAvulso(m) };
      }
      throw new ErroProvedor(opts.sinal?.aborted ? 'Resumo cancelado.' : 'O Claude Code encerrou sem resposta.');
    } finally {
      opts.sinal?.removeEventListener('abort', aoAbortar);
    }
  }

  /**
   * "Atualizar agora": uma resposta mínima do Haiku, sem ferramentas, configurações nem sessão salva,
   * só para receber o `rate_limit_event` (D-008). Na conta de API, lê os cabeçalhos de rate limit (D-011).
   */
  async verificarLimites(opts: { cwd: string; ambiente?: AmbienteConta }): Promise<VerificacaoLimites> {
    const chave = opts.ambiente?.ANTHROPIC_API_KEY;
    if (chave) return { janelas: await limitesDaChave(chave), uso: [], semLimites: true };
    const consulta = query({
      prompt: 'Responda apenas: ok',
      options: {
        cwd: opts.cwd,
        model: 'haiku',
        maxTurns: 1,
        tools: [],
        settingSources: [],
        persistSession: false,
        env: { ...ambienteSemGithub(process.env, opts.ambiente), CLAUDE_AGENT_SDK_CLIENT_APP: CLIENTE },
      },
    });
    let janelas: VerificacaoLimites['janelas'] = [];
    for await (const m of consulta) {
      if (m.type === 'rate_limit_event') janelas = janelasDoEvento(m.rate_limit_info);
      if (m.type === 'assistant' && m.error) throw new ErroProvedor(mensagemDeErro(m.error) ?? 'O Claude Code falhou.');
      if (m.type === 'result') return { janelas, uso: usoAvulso(m), semLimites: false };
    }
    throw new ErroProvedor('O Claude Code encerrou sem resposta.');
  }

  /** Compacta a conversa parada com `/compact` e devolve o resumo (hook `PostCompact`). */
  async compactar(sessaoId: string): Promise<{ resumo: string; uso: UsoModelo[]; acumulado: UsoAcumulado }> {
    const registro = this.registro(sessaoId);
    if (registro.execucao) throw new ErroProvedor('O agente está trabalhando: interrompa antes de compactar.');
    if (!registro.iniciada) throw new ErroProvedor('A conversa ainda não começou: não há o que compactar.');
    const { opts } = registro;
    const ganchoCompactar = ganchoGithub(regrasDaSessao(opts));
    let resumo = '';
    const consulta = query({
      prompt: '/compact',
      options: {
        cwd: opts.cwd,
        resume: sessaoId,
        settingSources: ['user', 'project', 'local'],
        ...(opts.modelo ? { model: opts.modelo } : {}),
        ...(configuracoesDaSessao(opts) ? { settings: configuracoesDaSessao(opts) } : {}),
        ...(opts.ferramentasPermitidas ? { tools: opts.ferramentasPermitidas } : {}),
        ...(opts.maxTurnos ? { maxTurns: opts.maxTurnos } : {}),
        hooks: {
          // A negação do GitHub e da credencial vale também na compactação.
          ...(ganchoCompactar ? { PreToolUse: [{ hooks: [ganchoCompactar] }] } : {}),
          PostCompact: [
            {
              hooks: [
                (entrada) => {
                  if (entrada.hook_event_name === 'PostCompact') resumo = entrada.compact_summary;
                  return Promise.resolve({});
                },
              ],
            },
          ],
        },
        // A mesma sessão do agente: o mesmo ambiente (sem credencial do GitHub, com o gh do Bayeux).
        env: { ...ambienteDaSessao(opts, process.env), CLAUDE_AGENT_SDK_CLIENT_APP: CLIENTE },
      },
    });
    for await (const m of consulta) {
      if (m.type !== 'result') continue;
      const { acumulado, estimados } = usoDoResultado(m);
      const uso = diferencaUso(registro.usoAcumulado, acumulado, estimados);
      registro.usoAcumulado = juntarAcumulado(registro.usoAcumulado, acumulado);
      this.somarCusto(registro, somarUso(uso));
      if (!resumo.trim()) throw new ErroProvedor('O Claude Code não devolveu o resumo da compactação.');
      return { resumo: resumo.trim(), uso, acumulado: registro.usoAcumulado };
    }
    throw new ErroProvedor('O Claude Code encerrou sem compactar.');
  }

  iniciarSessao(opts: OpcoesSessao): Promise<SessaoProvedor> {
    const id = randomUUID();
    this.sessoes.set(id, { opts, iniciada: false, custo: { tokensEntrada: 0, tokensSaida: 0, usd: 0 }, usoAcumulado: {}, execucao: null });
    return Promise.resolve({ id });
  }

  retomarSessao(sessaoId: string, opts: OpcoesSessao): Promise<SessaoProvedor> {
    const atual = this.sessoes.get(sessaoId);
    if (atual) atual.opts = opts;
    else {
      this.sessoes.set(sessaoId, {
        opts,
        iniciada: true,
        custo: { tokensEntrada: 0, tokensSaida: 0, usd: 0 },
        usoAcumulado: opts.usoAcumulado ?? {},
        execucao: null,
      });
    }
    return Promise.resolve({ id: sessaoId });
  }

  async *enviar(sessaoId: string, mensagem: string): AsyncIterable<EventoAgente> {
    const registro = this.registro(sessaoId);
    if (registro.execucao) throw new ErroProvedor('O agente já está trabalhando nesta sessão.');

    const canal = new Canal<EventoAgente>();
    const abortar = new AbortController();
    const perguntas = new Map<string, PerguntaAberta>();
    const estado: EstadoConversao = { interrompido: false, usoAnterior: registro.usoAcumulado };
    const { opts } = registro;

    // Entrada em streaming (o `interrupt` só funciona assim): uma mensagem, e a entrada fica aberta até o fim da vez.
    let fimDaVez!: () => void;
    const terminou = new Promise<void>((r) => (fimDaVez = r));
    async function* entrada(): AsyncIterable<SDKUserMessage> {
      yield { type: 'user', message: { role: 'user', content: mensagem }, parent_tool_use_id: null };
      await terminou;
    }

    const perguntar = (conteudo: ConteudoPergunta, sinal: AbortSignal): Promise<RespostaPergunta | null> => {
      const id = randomUUID();
      return new Promise((resolver) => {
        const cancelar = () => {
          if (!perguntas.delete(id)) return;
          canal.enviar({ tipo: 'pergunta-cancelada', id });
          resolver(null);
        };
        perguntas.set(id, {
          conteudo,
          responder: (r) => {
            sinal.removeEventListener('abort', cancelar);
            perguntas.delete(id);
            resolver(r);
          },
        });
        sinal.addEventListener('abort', cancelar, { once: true });
        canal.enviar({ tipo: 'pergunta', id, conteudo });
      });
    };

    const ambiente = aplicarAmbiente(process.env, opts.ambiente);
    const vizinhos: Vizinhos | undefined = opts.vizinhosSomenteLeitura?.length
      ? {
          pastas: opts.vizinhosSomenteLeitura,
          cwd: opts.cwd,
          foraDoIsolamento: comandosForaDoIsolamento(ambiente.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), { cwd: opts.cwd }),
        }
      : undefined;
    const ganchoVizinhos = ganchoDosVizinhos(vizinhos);
    const regrasGithub = regrasDaSessao(opts);
    const ganchoNegacao = ganchoGithub(regrasGithub);
    // Um gancho só: a negação do GitHub primeiro (vale em todo modo), depois a dos vizinhos.
    const gancho =
      ganchoNegacao && ganchoVizinhos
        ? async (entrada: Parameters<typeof ganchoNegacao>[0]) => {
            const r = await ganchoNegacao(entrada);
            return 'hookSpecificOutput' in r ? r : ganchoVizinhos(entrada);
          }
        : (ganchoNegacao ?? ganchoVizinhos);
    const isolamento = isolamentoDosVizinhos(vizinhos?.pastas);
    const canUseTool: CanUseTool = async (ferramenta, input, { signal, decisionReason, blockedPath, mcpServer }): Promise<PermissionResult> => {
      // As ferramentas do Bayeux (servidor em processo, `source: 'sdk'`) não pedem permissão; no modo plano,
      // as que mexem no projeto são negadas aqui, sem depender de o Claude Code respeitar o `readOnlyHint`.
      if (mcpServer?.source === 'sdk' && mcpServer.name === NOME_SERVIDOR) {
        const f = opts.ferramentas.find((x) => ferramenta === `mcp__${NOME_SERVIDOR}__${x.nome}` || ferramenta === x.nome);
        if (!f) return { behavior: 'deny', message: 'Ferramenta do Bayeux desconhecida.' };
        if (opts.modo === 'plano' && f.alteraProjeto) return { behavior: 'deny', message: MSG_PLANO };
        return { behavior: 'allow' };
      }
      // Push, PR e escrita no GitHub são do Bayeux: negados sem perguntar, antes de qualquer regra (v0.14, D-026).
      const doBayeux = regrasGithub ? negarEscritaGithub(ferramenta, input, regrasGithub) : null;
      if (doBayeux) return { behavior: 'deny', message: doBayeux };
      const negadoPorInterrupcao: PermissionResult = { behavior: 'deny', message: 'Interrompido pelo usuário.', interrupt: true };
      // Vizinho só para leitura: escrever ou rodar comando nele é negado sem perguntar.
      const noVizinho = negarNoVizinho(ferramenta, input, vizinhos, blockedPath);
      if (noVizinho) return { behavior: 'deny', message: noVizinho };

      // Fim do modo plano: aprovar passa a "aceitar edições"; negar, com o motivo, continua planejando.
      if (ferramenta === 'ExitPlanMode') {
        const r = await perguntar({ tipo: 'plano', plano: typeof input.plan === 'string' ? input.plan : '' }, signal);
        if (!r) return negadoPorInterrupcao;
        if (r.tipo !== 'permissao' || r.decisao === 'negar') {
          const porque = r.tipo === 'permissao' && r.motivo ? ` Ajuste pedido: ${r.motivo}` : '';
          return { behavior: 'deny', message: `O usuário quer continuar planejando.${porque}` };
        }
        opts.modo = 'aceitar-edicoes';
        canal.enviar({ tipo: 'modo', modo: opts.modo });
        return { behavior: 'allow', updatedPermissions: [{ type: 'setMode', mode: MODO_SDK[opts.modo], destination: 'session' }] };
      }

      if (ferramenta === 'AskUserQuestion') {
        const itens = itensDeEscolha(input);
        if (itens.length === 0) return { behavior: 'allow' };
        const r = await perguntar({ tipo: 'escolha', itens }, signal);
        if (!r) return negadoPorInterrupcao;
        if (r.tipo !== 'escolha') return { behavior: 'deny', message: 'Resposta inválida.' };
        return { behavior: 'allow', updatedInput: { ...input, answers: r.respostas } };
      }

      // Caminho fora do projeto sempre pergunta, mesmo com regra guardada.
      if (regraLembradaLibera(opts.regrasPermissao, ferramenta, input, vizinhos, blockedPath)) return { behavior: 'allow' };

      const regra = regraPara(ferramenta, input, blockedPath);
      const motivo = blockedPath ? `Fora da pasta do projeto: ${blockedPath}` : (decisionReason ?? '');
      const r = await perguntar(
        {
          tipo: 'permissao',
          ferramenta: nomeVisivel(ferramenta),
          resumo: resumirEntrada(ferramenta, input),
          motivo,
          podeLembrar: regra !== null,
          regra,
        },
        signal,
      );
      if (!r) return negadoPorInterrupcao;
      if (r.tipo !== 'permissao' || r.decisao === 'negar') {
        const porque = r.tipo === 'permissao' && r.motivo ? ` Motivo: ${r.motivo}` : '';
        return { behavior: 'deny', message: `O usuário negou a permissão.${porque}` };
      }
      if (r.decisao === 'permitir-sempre' && regra) {
        opts.regrasPermissao.push(regra);
        canal.enviar({ tipo: 'regra-permissao', regra });
      }
      return { behavior: 'allow' };
    };

    const consulta = query({
      prompt: entrada(),
      options: {
        cwd: opts.cwd,
        abortController: abortar,
        includePartialMessages: true,
        permissionMode: MODO_SDK[opts.modo],
        systemPrompt: { type: 'preset', preset: 'claude_code', append: opts.promptSistema },
        // Mesmo comportamento do terminal: CLAUDE.md, agentes e skills do projeto e as configurações do usuário.
        settingSources: ['user', 'project', 'local'],
        mcpServers: { [NOME_SERVIDOR]: servidorMcp(opts.ferramentas) },
        canUseTool,
        ...(registro.iniciada ? { resume: sessaoId } : { sessionId: sessaoId }),
        ...(opts.modelo ? { model: opts.modelo } : {}),
        ...(opts.esforco ? { effort: opts.esforco } : {}),
        ...(opts.agentes && Object.keys(opts.agentes).length ? { agents: opts.agentes } : {}),
        ...(opts.plugins?.length ? { plugins: opts.plugins.map((path) => ({ type: 'local' as const, path })) } : {}),
        ...(opts.diretoriosAdicionais?.length ? { additionalDirectories: opts.diretoriosAdicionais } : {}),
        ...(configuracoesDaSessao(opts) ? { settings: configuracoesDaSessao(opts) } : {}),
        ...(opts.ferramentasPermitidas ? { tools: opts.ferramentasPermitidas } : {}),
        ...(opts.maxTurnos ? { maxTurns: opts.maxTurnos } : {}),
        // O `canUseTool` só é chamado quando o Claude Code pergunta: o gancho nega o vizinho e faz perguntar os comandos
        // com alcance indireto em todo modo (inclusive os que o "aceitar edições" ou o "auto" liberariam sozinhos).
        // Com `negarGithub`, o gancho também nega push e `gh` que escreve (as regras "permitir" das configurações não valem).
        ...(gancho ? { hooks: { PreToolUse: [{ hooks: [gancho] }] } } : {}),
        // Com vizinhos, a fronteira é o isolamento do sistema; sem ele disponível, o Claude Code recusa começar e
        // escreve o motivo num `result` de erro (`CLAUDE_CODE_STARTUP_FAILURE_RESULTS`), mostrado pelo `MSG_SEM_ISOLAMENTO`.
        ...(isolamento ? { sandbox: isolamento } : {}),
        env: {
          // Sem credencial do GitHub; barreira do push e o `gh` só de leitura do Bayeux (`ambienteDaSessao`).
          ...ambienteDaSessao(opts, process.env),
          CLAUDE_AGENT_SDK_CLIENT_APP: CLIENTE,
          ...(isolamento ? { CLAUDE_CODE_STARTUP_FAILURE_RESULTS: '1' } : {}),
        },
      },
    });
    registro.execucao = { consulta, abortar, estado, perguntas };

    // Lê o SDK em paralelo: o `canUseTool` também escreve no canal enquanto a consulta roda.
    let viuFim = false;
    const bombear = (async () => {
      try {
        for await (const m of consulta) {
          if (isolamento && m.type === 'result' && m.subtype !== 'success' && faltaIsolamento(m)) estado.erro = MSG_SEM_ISOLAMENTO;
          if (m.type === 'system' && m.subtype === 'init') {
            registro.iniciada = true;
            void desligarMcps(consulta, m.mcp_servers, opts.mcpsDesligados);
          }
          for (const evento of converterMensagem(m, estado)) {
            if (evento.tipo === 'uso') {
              registro.usoAcumulado = evento.acumulado;
              this.somarCusto(registro, somarUso(evento.uso));
            }
            if (evento.tipo === 'fim') viuFim = true;
            canal.enviar(evento);
          }
          if (m.type === 'result') fimDaVez();
        }
        if (!viuFim) {
          canal.enviar(
            estado.interrompido
              ? { tipo: 'fim', resultado: 'interrompida' }
              : { tipo: 'fim', resultado: 'erro', mensagem: estado.erro ?? 'O Claude Code encerrou sem resposta.' },
          );
        }
      } catch (erro) {
        if (!viuFim) {
          canal.enviar(
            estado.interrompido || abortar.signal.aborted
              ? { tipo: 'fim', resultado: 'interrompida' }
              : {
                  tipo: 'fim',
                  resultado: 'erro',
                  mensagem:
                    estado.erro ??
                    (isolamento && faltaIsolamento((erro as Error).message) ? MSG_SEM_ISOLAMENTO : `Falha ao rodar o Claude Code: ${(erro as Error).message}`),
                },
          );
        }
      } finally {
        fimDaVez();
        registro.execucao = null;
        canal.fechar();
      }
    })();

    try {
      yield* canal;
    } finally {
      // Quem consome parou de ler antes do fim: interrompe para não deixar o processo do Claude Code rodando.
      if (registro.execucao?.consulta === consulta) await this.interromper(sessaoId);
      await bombear;
    }
  }

  responderPergunta(sessaoId: string, perguntaId: string, resposta: RespostaPergunta): Promise<void> {
    const pergunta = this.sessoes.get(sessaoId)?.execucao?.perguntas.get(perguntaId);
    if (!pergunta) return Promise.reject(new ErroProvedor('A pergunta não está mais aberta.'));
    pergunta.responder(resposta);
    return Promise.resolve();
  }

  async interromper(sessaoId: string): Promise<void> {
    const execucao = this.sessoes.get(sessaoId)?.execucao;
    if (!execucao) return;
    execucao.estado.interrompido = true;
    const tempo = new Promise<'tempo'>((r) => setTimeout(() => r('tempo'), ESPERA_INTERRUPCAO_MS).unref());
    try {
      const r = await Promise.race([execucao.consulta.interrupt().then(() => 'ok' as const), tempo]);
      if (r === 'tempo') execucao.abortar.abort();
    } catch {
      execucao.abortar.abort();
    }
  }

  async pararFundo(sessaoId: string, tarefaId: string): Promise<void> {
    const execucao = this.sessoes.get(sessaoId)?.execucao;
    if (!execucao) return;
    try {
      await execucao.consulta.stopTask(tarefaId);
    } catch (erro) {
      throw new ErroProvedor(`O Claude Code não parou a tarefa: ${(erro as Error).message}`);
    }
  }

  async mudarModo(sessaoId: string, modo: ModoPermissao): Promise<void> {
    const registro = this.registro(sessaoId);
    registro.opts.modo = modo;
    try {
      await registro.execucao?.consulta.setPermissionMode(MODO_SDK[modo]);
    } catch (erro) {
      throw new ErroProvedor(`O Claude Code não aceitou o modo: ${(erro as Error).message}`);
    }
  }

  custo(sessaoId: string): Promise<Custo> {
    return Promise.resolve({ ...this.registro(sessaoId).custo });
  }

  async encerrar(sessaoId: string): Promise<void> {
    const registro = this.sessoes.get(sessaoId);
    if (!registro) return;
    if (registro.execucao) {
      registro.execucao.estado.interrompido = true;
      registro.execucao.abortar.abort();
    }
    this.sessoes.delete(sessaoId);
  }

  private registro(sessaoId: string): Registro {
    const r = this.sessoes.get(sessaoId);
    if (!r) throw new ErroProvedor('Sessão desconhecida: inicie ou retome antes de enviar.');
    return r;
  }

  private somarCusto(registro: Registro, c: Custo): void {
    registro.custo = {
      tokensEntrada: registro.custo.tokensEntrada + c.tokensEntrada,
      tokensSaida: registro.custo.tokensSaida + c.tokensSaida,
      usd: registro.custo.usd + c.usd,
    };
  }
}
