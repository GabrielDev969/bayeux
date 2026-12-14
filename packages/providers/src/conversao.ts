import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { modoDoSdk, nomeVisivel, resumirEntrada } from './permissoes.js';
import type { EventoAgente } from './tipos.js';
import { contextoDaResposta, janelasDoEvento, pesoDaResposta } from './limites.js';
import { diferencaUso, juntarAcumulado, usoDoResultado, type UsoAcumulado } from './uso.js';

/** Mensagens de erro do Claude Code, em português e com a próxima ação. */
const ERROS_ASSISTENTE: Record<string, string> = {
  authentication_failed: 'O Claude Code não está logado nesta máquina. Rode `claude` no terminal e faça o login (/login).',
  oauth_org_not_allowed: 'A organização desta conta não permite o uso pelo Claude Code.',
  account_on_hold: 'A conta do Claude está suspensa.',
  verification_required: 'A conta do Claude precisa de verificação. Abra o Claude Code no terminal.',
  billing_error: 'Problema de cobrança na conta do Claude.',
  rate_limit: 'O limite de uso da conta foi atingido. Tente de novo quando ele renovar.',
  overloaded: 'O serviço da Anthropic está sobrecarregado. Tente de novo em instantes.',
  model_not_found: 'O modelo pedido não está disponível nesta conta.',
};

export function mensagemDeErro(codigo: string | undefined): string | undefined {
  return codigo ? (ERROS_ASSISTENTE[codigo] ?? `Erro do Claude Code (${codigo}).`) : undefined;
}

/** Quanto do fim da saída de uma ferramenta vai para o chat. */
export const LIMITE_SAIDA = 4000;

/** Texto do `tool_result` (string ou blocos), só a parte de texto, com o fim preservado. */
export function textoDoResultado(conteudo: unknown): string {
  let texto = '';
  if (typeof conteudo === 'string') texto = conteudo;
  else if (Array.isArray(conteudo)) {
    texto = conteudo
      .map((b: unknown) => {
        const bloco = b as { type?: string; text?: unknown };
        return bloco.type === 'text' && typeof bloco.text === 'string' ? bloco.text : bloco.type === 'image' ? '[imagem]' : '';
      })
      .filter(Boolean)
      .join('\n');
  }
  // Sem sequências de escape do terminal: a tela mostra texto puro.
  // eslint-disable-next-line no-control-regex
  texto = texto.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').trimEnd();
  return texto.length > LIMITE_SAIDA ? `…${texto.slice(-LIMITE_SAIDA)}` : texto;
}

/** Estado de uma vez do agente, para a conversão saber o que já foi dito. */
export interface EstadoConversao {
  /** Erro do Claude Code visto numa mensagem do assistente (ex.: sem login). */
  erro?: string;
  interrompido: boolean;
  /** Acumulado de uso já contado na sessão; o `result` traz o novo acumulado e vira a diferença. */
  usoAnterior?: UsoAcumulado;
  /** Respostas do laço principal já contadas (o SDK repete a mensagem por bloco de conteúdo). */
  respostasVistas?: Set<string>;
  /** Modelo da conversa principal e o contexto da última resposta. */
  modelo?: string;
  contexto?: number;
}

/** Tamanho da janela de contexto do modelo principal, pelo `modelUsage` do resultado. */
function janelaDeContexto(m: Extract<SDKMessage, { type: 'result' }>, modelo: string | undefined): number {
  const porModelo = (m as { modelUsage?: Record<string, { contextWindow?: unknown }> }).modelUsage ?? {};
  const entrada = (modelo ? porModelo[modelo] : undefined) ?? Object.values(porModelo)[0];
  const janela = entrada?.contextWindow;
  return typeof janela === 'number' && Number.isFinite(janela) && janela > 0 ? janela : 0;
}

/** Evento de uso do `result`: diferença em relação ao que já foi contado. Resultado zerado (falha na partida) não mexe no acumulado. */
function eventoDeUso(m: Extract<SDKMessage, { type: 'result' }>, estado: EstadoConversao): EventoAgente {
  const anterior = estado.usoAnterior ?? {};
  const { acumulado, estimados } = usoDoResultado(m);
  const vazio = Object.values(acumulado).every((t) => Object.values(t).every((v) => v === 0));
  if (vazio) return { tipo: 'uso', uso: [], acumulado: anterior };
  const novo = juntarAcumulado(anterior, acumulado);
  estado.usoAnterior = novo;
  return { tipo: 'uso', uso: diferencaUso(anterior, acumulado, estimados), acumulado: novo };
}

/**
 * Converte uma mensagem do Agent SDK nos eventos do Bayeux. Só a conversa principal entra:
 * mensagens de subagentes (`parent_tool_use_id`) ficam de fora do chat.
 */
export function converterMensagem(m: SDKMessage, estado: EstadoConversao): EventoAgente[] {
  switch (m.type) {
    case 'system': {
      if (m.subtype === 'background_tasks_changed') {
        const tarefas = (m as { tasks?: { task_id: string; task_type: string; description: string; ambient?: boolean }[] }).tasks ?? [];
        return [
          {
            tipo: 'fundo',
            tarefas: tarefas.filter((t) => !t.ambient).map((t) => ({ id: t.task_id, tipo: t.task_type, descricao: t.description })),
          },
        ];
      }
      // O Claude Code confirma o modo ao começar (ex.: "auto" indisponível na conta vira "perguntar").
      if (m.subtype !== 'init') return [];
      const eventos: EventoAgente[] = [];
      const modo = modoDoSdk(m.permissionMode);
      if (modo) eventos.push({ tipo: 'modo', modo });
      const servidores = Array.isArray(m.mcp_servers) ? m.mcp_servers.map((s) => s.name).filter((n) => typeof n === 'string') : [];
      eventos.push({ tipo: 'mcps', servidores });
      return eventos;
    }
    case 'rate_limit_event': {
      const janelas = janelasDoEvento(m.rate_limit_info);
      return janelas.length ? [{ tipo: 'limites', janelas }] : [];
    }
    case 'stream_event': {
      if (m.parent_tool_use_id) return [];
      const e = m.event;
      if (e.type === 'content_block_delta' && e.delta.type === 'text_delta' && e.delta.text) {
        return [{ tipo: 'delta', texto: e.delta.text }];
      }
      return [];
    }
    case 'assistant': {
      if (m.parent_tool_use_id) return [];
      if (m.error) estado.erro = mensagemDeErro(m.error);
      const eventos: EventoAgente[] = [];
      const id = m.message.id;
      estado.respostasVistas ??= new Set();
      if (!m.error && id && !estado.respostasVistas.has(id)) {
        estado.respostasVistas.add(id);
        const usage = m.message.usage as unknown as Partial<Record<string, unknown>> | undefined;
        estado.modelo = m.message.model || estado.modelo;
        estado.contexto = contextoDaResposta(usage);
        eventos.push({ tipo: 'resposta', peso: pesoDaResposta(usage) });
        eventos.push({ tipo: 'contexto', tokens: estado.contexto, janela: 0 });
      }
      for (const bloco of m.message.content) {
        if (bloco.type === 'text' && bloco.text.trim() !== '' && !m.error) {
          eventos.push({ tipo: 'texto', texto: bloco.text });
        } else if (bloco.type === 'tool_use') {
          const entrada = (bloco.input ?? {}) as Record<string, unknown>;
          eventos.push({ tipo: 'ferramenta', id: bloco.id, nome: nomeVisivel(bloco.name), resumo: resumirEntrada(bloco.name, entrada) });
        }
      }
      return eventos;
    }
    case 'user': {
      // Resultados das ferramentas da conversa principal: ligam ao uso pelo id.
      if (m.parent_tool_use_id) return [];
      const conteudo = (m.message as { content?: unknown }).content;
      if (!Array.isArray(conteudo)) return [];
      const eventos: EventoAgente[] = [];
      for (const b of conteudo as { type?: string; tool_use_id?: string; is_error?: boolean; content?: unknown }[]) {
        if (b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
          eventos.push({ tipo: 'ferramenta-fim', id: b.tool_use_id, erro: b.is_error === true, saida: textoDoResultado(b.content) });
        }
      }
      return eventos;
    }
    case 'result': {
      const eventos: EventoAgente[] = [eventoDeUso(m, estado)];
      const janela = janelaDeContexto(m, estado.modelo);
      if (estado.contexto !== undefined && janela > 0) eventos.push({ tipo: 'contexto', tokens: estado.contexto, janela });
      if (estado.interrompido) {
        eventos.push({ tipo: 'fim', resultado: 'interrompida' });
      } else if (m.subtype === 'success' && !m.is_error) {
        eventos.push({ tipo: 'fim', resultado: 'sucesso' });
      } else {
        const motivo =
          estado.erro ??
          (m.subtype === 'success'
            ? m.result || 'O Claude Code terminou com erro.'
            : m.subtype === 'error_max_turns'
              ? 'O agente atingiu o limite de turnos.'
              : m.subtype === 'error_max_budget_usd'
                ? 'O agente atingiu o limite de gasto.'
                : 'O Claude Code falhou durante a execução.');
        eventos.push({ tipo: 'fim', resultado: 'erro', mensagem: motivo });
      }
      return eventos;
    }
    default:
      return [];
  }
}
