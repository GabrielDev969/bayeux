import type { JanelaLimite } from '@bayeux/core';
import { z } from 'zod';

/**
 * `rate_limit_info` do `rate_limit_event` (D-008). `unifiedWindows` não está nas tipagens do SDK:
 * verificado em 2026-12-13 com o Claude Code 2.1.346 como objeto por janela
 * (`{ five_hour: { utilization, resetsAt, status }, seven_day: {...} }`, `resetsAt` em segundos).
 */
const Janela = z.object({
  utilization: z.number().nonnegative().optional(),
  resetsAt: z.number().optional(),
  status: z.string().optional(),
});

const InfoLimite = z.object({
  status: z.string().optional(),
  resetsAt: z.number().optional(),
  rateLimitType: z.string().optional(),
  utilization: z.number().nonnegative().optional(),
  unifiedWindows: z.record(z.string(), z.unknown()).optional(),
});

const paraIso = (segundos: number | undefined) =>
  segundos !== undefined && Number.isFinite(segundos) && segundos > 0 ? new Date(segundos * 1000).toISOString() : null;

/**
 * Converte o `rate_limit_info` nas janelas do Bayeux. Campos faltando viram "sem dado": a janela sem
 * `utilization` fica de fora. Sem `unifiedWindows`, usa a janela principal quando ela traz a utilização.
 */
export function janelasDoEvento(info: unknown): JanelaLimite[] {
  const r = InfoLimite.safeParse(info);
  if (!r.success) return [];
  const janelas = new Map<string, JanelaLimite>();
  for (const [nome, bruto] of Object.entries(r.data.unifiedWindows ?? {})) {
    const j = Janela.safeParse(bruto);
    if (!j.success || j.data.utilization === undefined) continue;
    janelas.set(nome, { janela: nome, utilizacao: j.data.utilization, renovaEm: paraIso(j.data.resetsAt), status: j.data.status ?? 'desconhecido' });
  }
  const { rateLimitType, utilization } = r.data;
  if (rateLimitType && utilization !== undefined && !janelas.has(rateLimitType)) {
    janelas.set(rateLimitType, {
      janela: rateLimitType,
      utilizacao: utilization,
      renovaEm: paraIso(r.data.resetsAt),
      status: r.data.status ?? 'desconhecido',
    });
  }
  return [...janelas.values()];
}

/** Peso de uma resposta para dividir o custo da vez entre as etapas (proporção aproximada dos preços). */
export function pesoDaResposta(u: Partial<Record<string, unknown>> | undefined): number {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  return n(u?.input_tokens) + 1.25 * n(u?.cache_creation_input_tokens) + 0.1 * n(u?.cache_read_input_tokens) + 5 * n(u?.output_tokens);
}

/** Contexto ocupado depois de uma resposta: tudo o que entrou (com cache) mais o que saiu. */
export function contextoDaResposta(u: Partial<Record<string, unknown>> | undefined): number {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  return n(u?.input_tokens) + n(u?.cache_creation_input_tokens) + n(u?.cache_read_input_tokens) + n(u?.output_tokens);
}
