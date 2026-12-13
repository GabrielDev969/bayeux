import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';

/** Tokens e custo de um modelo. Os campos de tokens são separados para o registro de uso (v0.6). */
export interface TotaisUso {
  tokensEntrada: number;
  tokensSaida: number;
  tokensCacheLido: number;
  tokensCacheCriado: number;
  usd: number;
}

/** Uso de uma vez do agente, por modelo (diferença em relação ao que já tinha sido contado). */
export interface UsoModelo extends TotaisUso {
  modelo: string;
  /** O provedor não sabia o preço do modelo (o custo é um chute) ou não informou o uso. */
  estimado: boolean;
}

/**
 * Totais acumulados da sessão no Claude Code, por modelo. O `result` do Agent SDK traz o acumulado
 * (inclusive das vezes anteriores, numa sessão retomada); o daemon guarda o último para tirar a diferença.
 */
export type UsoAcumulado = Record<string, TotaisUso>;

/** Modelo usado quando o resultado não traz `modelUsage` (versões antigas ou erro na partida). */
export const MODELO_DESCONHECIDO = 'desconhecido';

const CAMPOS = ['tokensEntrada', 'tokensSaida', 'tokensCacheLido', 'tokensCacheCriado', 'usd'] as const;

const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

export function zerado(): TotaisUso {
  return { tokensEntrada: 0, tokensSaida: 0, tokensCacheLido: 0, tokensCacheCriado: 0, usd: 0 };
}

/** Lê os totais do `result`: `modelUsage` (inclui subagentes e compactação); sem ele, `usage` e `total_cost_usd`. */
export function usoDoResultado(m: Extract<SDKMessage, { type: 'result' }>): { acumulado: UsoAcumulado; estimados: Set<string> } {
  const acumulado: UsoAcumulado = {};
  const estimados = new Set<string>();
  const porModelo = (m as { modelUsage?: Record<string, Record<string, unknown>> }).modelUsage;
  if (porModelo && Object.keys(porModelo).length > 0) {
    for (const [modelo, u] of Object.entries(porModelo)) {
      acumulado[modelo] = {
        tokensEntrada: n(u.inputTokens),
        tokensSaida: n(u.outputTokens),
        tokensCacheLido: n(u.cacheReadInputTokens),
        tokensCacheCriado: n(u.cacheCreationInputTokens),
        usd: n(u.costUSD),
      };
      if (u.costBasis === 'unknown') estimados.add(modelo);
    }
    return { acumulado, estimados };
  }
  const u = (m.usage ?? {}) as Partial<Record<string, unknown>>;
  acumulado[MODELO_DESCONHECIDO] = {
    tokensEntrada: n(u.input_tokens),
    tokensSaida: n(u.output_tokens),
    tokensCacheLido: n(u.cache_read_input_tokens),
    tokensCacheCriado: n(u.cache_creation_input_tokens),
    usd: n(m.total_cost_usd),
  };
  estimados.add(MODELO_DESCONHECIDO);
  return { acumulado, estimados };
}

/**
 * Diferença entre dois acumulados, por modelo. Se um total diminuiu (a sessão recomeçou a contar:
 * `/clear`, transcrição sem totais), o acumulado novo inteiro conta como uso desta vez.
 * Modelos sem nenhuma diferença ficam de fora.
 */
export function diferencaUso(anterior: UsoAcumulado, atual: UsoAcumulado, estimados: Set<string> = new Set()): UsoModelo[] {
  const saida: UsoModelo[] = [];
  for (const [modelo, agora] of Object.entries(atual)) {
    const antes = anterior[modelo] ?? zerado();
    const recomecou = CAMPOS.some((c) => agora[c] < antes[c]);
    const base = recomecou ? zerado() : antes;
    const d = Object.fromEntries(CAMPOS.map((c) => [c, agora[c] - base[c]])) as unknown as TotaisUso;
    if (CAMPOS.every((c) => d[c] === 0)) continue;
    saida.push({ modelo, ...d, estimado: estimados.has(modelo) });
  }
  return saida;
}

/** Soma os modelos: o `custo` da sessão (entrada conta o cache, como na v0.5). */
export function somarUso(usos: UsoModelo[]): { tokensEntrada: number; tokensSaida: number; usd: number } {
  return usos.reduce(
    (t, u) => ({
      tokensEntrada: t.tokensEntrada + u.tokensEntrada + u.tokensCacheLido + u.tokensCacheCriado,
      tokensSaida: t.tokensSaida + u.tokensSaida,
      usd: t.usd + u.usd,
    }),
    { tokensEntrada: 0, tokensSaida: 0, usd: 0 },
  );
}

/** Junta o acumulado anterior com o atual (modelos que não apareceram agora continuam). */
export function juntarAcumulado(anterior: UsoAcumulado, atual: UsoAcumulado): UsoAcumulado {
  return { ...anterior, ...atual };
}
