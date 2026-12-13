import {
  createSdkMcpServer,
  query,
  tool,
  type CanUseTool,
  type PermissionResult,
  type Query,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type { ConteudoPergunta, ItemEscolha, ModoPermissao, RespostaPergunta } from '@bayeux/core';
import { executarFerramenta, NOME_SERVIDOR, type FerramentaBayeux } from '@bayeux/mcp-server';
import { randomUUID } from 'node:crypto';
import { Canal } from './canal.js';
import { aplicarAmbiente } from './contas.js';
import { converterMensagem, type EstadoConversao } from './conversao.js';
import { MODO_SDK, nomeVisivel, regraCobre, regraPara, resumirEntrada } from './permissoes.js';
import {
  ErroProvedor,
  type AIProvider,
  type Custo,
  type EventoAgente,
  type OpcoesResumo,
  type OpcoesSessao,
  type Resumo,
  type SessaoProvedor,
} from './tipos.js';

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
          env: { ...aplicarAmbiente(process.env, opts.ambiente), CLAUDE_AGENT_SDK_CLIENT_APP: 'bayeux/0.5.1' },
        },
      });
      for await (const m of consulta) {
        if (m.type !== 'result') continue;
        if (m.subtype !== 'success' || m.is_error) throw new ErroProvedor(`O resumo falhou (${m.subtype}).`);
        return { texto: m.result.trim(), usd: m.total_cost_usd ?? 0 };
      }
      throw new ErroProvedor(opts.sinal?.aborted ? 'Resumo cancelado.' : 'O Claude Code encerrou sem resposta.');
    } finally {
      opts.sinal?.removeEventListener('abort', aoAbortar);
    }
  }

  iniciarSessao(opts: OpcoesSessao): Promise<SessaoProvedor> {
    const id = randomUUID();
    this.sessoes.set(id, { opts, iniciada: false, custo: { tokensEntrada: 0, tokensSaida: 0, usd: 0 }, execucao: null });
    return Promise.resolve({ id });
  }

  retomarSessao(sessaoId: string, opts: OpcoesSessao): Promise<SessaoProvedor> {
    const atual = this.sessoes.get(sessaoId);
    if (atual) atual.opts = opts;
    else this.sessoes.set(sessaoId, { opts, iniciada: true, custo: { tokensEntrada: 0, tokensSaida: 0, usd: 0 }, execucao: null });
    return Promise.resolve({ id: sessaoId });
  }

  async *enviar(sessaoId: string, mensagem: string): AsyncIterable<EventoAgente> {
    const registro = this.registro(sessaoId);
    if (registro.execucao) throw new ErroProvedor('O agente já está trabalhando nesta sessão.');

    const canal = new Canal<EventoAgente>();
    const abortar = new AbortController();
    const perguntas = new Map<string, PerguntaAberta>();
    const estado: EstadoConversao = { interrompido: false };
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

    const canUseTool: CanUseTool = async (ferramenta, input, { signal, decisionReason, blockedPath, mcpServer }): Promise<PermissionResult> => {
      // As ferramentas do Bayeux (servidor em processo, `source: 'sdk'`) não pedem permissão; no modo plano,
      // as que mexem no projeto são negadas aqui, sem depender de o Claude Code respeitar o `readOnlyHint`.
      if (mcpServer?.source === 'sdk' && mcpServer.name === NOME_SERVIDOR) {
        const f = opts.ferramentas.find((x) => ferramenta === `mcp__${NOME_SERVIDOR}__${x.nome}` || ferramenta === x.nome);
        if (!f) return { behavior: 'deny', message: 'Ferramenta do Bayeux desconhecida.' };
        if (opts.modo === 'plano' && f.alteraProjeto) return { behavior: 'deny', message: MSG_PLANO };
        return { behavior: 'allow' };
      }
      const negadoPorInterrupcao: PermissionResult = { behavior: 'deny', message: 'Interrompido pelo usuário.', interrupt: true };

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
      if (!blockedPath && opts.regrasPermissao.some((regra) => regraCobre(regra, ferramenta, input))) return { behavior: 'allow' };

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
        ...(opts.agentes && Object.keys(opts.agentes).length ? { agents: opts.agentes } : {}),
        ...(opts.plugins?.length ? { plugins: opts.plugins.map((path) => ({ type: 'local' as const, path })) } : {}),
        ...(opts.configuracoes ? { settings: opts.configuracoes } : {}),
        env: { ...aplicarAmbiente(process.env, opts.ambiente), CLAUDE_AGENT_SDK_CLIENT_APP: 'bayeux/0.5.1' },
      },
    });
    registro.execucao = { consulta, abortar, estado, perguntas };

    // Lê o SDK em paralelo: o `canUseTool` também escreve no canal enquanto a consulta roda.
    let viuFim = false;
    const bombear = (async () => {
      try {
        for await (const m of consulta) {
          if (m.type === 'system' && m.subtype === 'init') registro.iniciada = true;
          for (const evento of converterMensagem(m, estado)) {
            if (evento.tipo === 'custo') this.somarCusto(registro, evento.custo);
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
              : { tipo: 'fim', resultado: 'erro', mensagem: estado.erro ?? `Falha ao rodar o Claude Code: ${(erro as Error).message}` },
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
