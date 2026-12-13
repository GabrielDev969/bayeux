import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { modoDoSdk, nomeVisivel, resumirEntrada } from './permissoes.js';
import type { Custo, EventoAgente } from './tipos.js';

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

function custoDoResultado(m: Extract<SDKMessage, { type: 'result' }>): Custo {
  const u = m.usage as Partial<Record<string, unknown>> | undefined;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    tokensEntrada: n(u?.input_tokens) + n(u?.cache_creation_input_tokens) + n(u?.cache_read_input_tokens),
    tokensSaida: n(u?.output_tokens),
    usd: m.total_cost_usd ?? 0,
  };
}

/** Estado de uma vez do agente, para a conversão saber o que já foi dito. */
export interface EstadoConversao {
  /** Erro do Claude Code visto numa mensagem do assistente (ex.: sem login). */
  erro?: string;
  interrompido: boolean;
}

/**
 * Converte uma mensagem do Agent SDK nos eventos do Bayeux. Só a conversa principal entra:
 * mensagens de subagentes (`parent_tool_use_id`) ficam de fora do chat.
 */
export function converterMensagem(m: SDKMessage, estado: EstadoConversao): EventoAgente[] {
  switch (m.type) {
    case 'system': {
      // O Claude Code confirma o modo ao começar (ex.: "auto" indisponível na conta vira "perguntar").
      if (m.subtype !== 'init') return [];
      const modo = modoDoSdk(m.permissionMode);
      return modo ? [{ tipo: 'modo', modo }] : [];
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
      for (const bloco of m.message.content) {
        if (bloco.type === 'text' && bloco.text.trim() !== '' && !m.error) {
          eventos.push({ tipo: 'texto', texto: bloco.text });
        } else if (bloco.type === 'tool_use') {
          const entrada = (bloco.input ?? {}) as Record<string, unknown>;
          eventos.push({ tipo: 'ferramenta', nome: nomeVisivel(bloco.name), resumo: resumirEntrada(bloco.name, entrada) });
        }
      }
      return eventos;
    }
    case 'result': {
      const eventos: EventoAgente[] = [{ tipo: 'custo', custo: custoDoResultado(m) }];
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
