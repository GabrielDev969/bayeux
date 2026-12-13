import type { Esforco } from './schemas/instrucoes.js';
import type { Complexidade } from './schemas/tarefas.js';
import type { EconomiaTarefa, JanelaLimite, ModeloAgente, Roteamento } from './schemas/uso.js';

// ── Roteamento de modelo e esforço ───────────────────────────────────────────

/**
 * Tabela da especificação ("Economia de tokens e qualidade"): a complexidade escolhe a linha.
 * Fable só por escolha do usuário (trabalho longo que os outros não terminam).
 */
export const ROTEAMENTO: Record<Complexidade, { modelo: ModeloAgente; esforco: Esforco }> = {
  simples: { modelo: 'sonnet', esforco: 'baixo' },
  media: { modelo: 'sonnet', esforco: 'medio' },
  complexa: { modelo: 'opus', esforco: 'alto' },
};

/** Modelo e esforço da tarefa: o que o usuário escolheu ou, sem escolha, a linha da complexidade. */
export function rotear(complexidade: Complexidade, escolha?: Pick<EconomiaTarefa, 'modelo' | 'esforco'> | null): Roteamento {
  const linha = ROTEAMENTO[complexidade];
  const modelo = escolha?.modelo ?? linha.modelo;
  const esforco = escolha?.esforco ?? linha.esforco;
  return { modelo, esforco, automatico: !escolha?.modelo && !escolha?.esforco };
}

export const ROTULO_MODELO: Record<ModeloAgente, string> = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' };
export const ROTULO_ESFORCO: Record<Esforco, string> = {
  baixo: 'baixo',
  medio: 'médio',
  alto: 'alto',
  'muito-alto': 'muito alto',
  maximo: 'máximo',
};

/** "Sonnet · baixo"; modelo desconhecido aparece como veio. */
export function rotuloRoteamento(modelo: string | null | undefined, esforco: string | null | undefined): string {
  if (!modelo) return 'Padrão do Claude Code';
  const m = ROTULO_MODELO[modelo as ModeloAgente] ?? modelo;
  const e = esforco ? (ROTULO_ESFORCO[esforco as Esforco] ?? esforco) : null;
  return e ? `${m} · ${e}` : m;
}

// ── Janelas de limite ────────────────────────────────────────────────────────

const HORA = 3_600_000;

/** Duração de cada janela; as semanais (inclusive por modelo) têm 7 dias. Gasto extra não tem duração conhecida. */
export function duracaoJanela(janela: string): number | null {
  if (janela === 'five_hour') return 5 * HORA;
  if (janela.startsWith('seven_day') && janela !== 'seven_day_overage_included') return 7 * 24 * HORA;
  return null;
}

export function rotuloJanela(janela: string): string {
  if (janela === 'five_hour') return '5 horas';
  if (janela === 'seven_day') return 'Semanal';
  if (janela === 'seven_day_opus') return 'Semanal · Opus';
  if (janela === 'seven_day_sonnet') return 'Semanal · Sonnet';
  if (janela === 'overage' || janela === 'seven_day_overage_included') return 'Gasto extra';
  return janela;
}

/** Fração do tempo da janela que já passou (0 a 1), ou `null` sem duração ou renovação. */
function tempoPassado(j: Pick<JanelaLimite, 'janela' | 'renovaEm'>, agora: number): { inicio: number; fim: number; fracao: number } | null {
  const duracao = duracaoJanela(j.janela);
  if (!duracao || !j.renovaEm) return null;
  const fim = Date.parse(j.renovaEm);
  const inicio = fim - duracao;
  const fracao = Math.min(1, Math.max(0, (agora - inicio) / duracao));
  return { inicio, fim, fracao };
}

/**
 * Fração mínima da janela que precisa ter passado para o ritmo e a projeção valerem. No começo da
 * janela qualquer uso parece rápido demais (8% nas primeiras 8 horas da semana viraria "100% na quinta").
 * 10% = 30 min na janela de 5 horas, ~17 h na semanal.
 */
export const MINIMO_TEMPO_RITMO = 0.1;

/**
 * Ritmo: uso ÷ tempo passado. 60% usado com 30% do tempo passado = 2 (alto).
 * `null` sem duração conhecida ou antes de passar 10% da janela (número instável).
 */
export function ritmo(j: Pick<JanelaLimite, 'janela' | 'renovaEm' | 'utilizacao'>, agora = Date.now()): number | null {
  const t = tempoPassado(j, agora);
  if (!t || t.fracao < MINIMO_TEMPO_RITMO) return null;
  return j.utilizacao / t.fracao;
}

/** No ritmo atual, quando a janela chega a 100%; `null` se não chega antes de renovar (ou sem dados). */
export function projecao(j: Pick<JanelaLimite, 'janela' | 'renovaEm' | 'utilizacao'>, agora = Date.now()): string | null {
  const t = tempoPassado(j, agora);
  if (!t || agora <= t.inicio || j.utilizacao <= 0) return null;
  if (j.utilizacao >= 1) return new Date(agora).toISOString();
  if (t.fracao < MINIMO_TEMPO_RITMO) return null;
  const porMs = j.utilizacao / (agora - t.inicio);
  const acaba = agora + (1 - j.utilizacao) / porMs;
  return acaba < t.fim ? new Date(acaba).toISOString() : null;
}

/** Porcentagem mostrada (inteira, 0 a 100). */
export function porcentagem(utilizacao: number): number {
  return Math.min(100, Math.max(0, Math.round(utilizacao * 100)));
}

export type CorUso = 'ok' | 'atencao' | 'critico';

/** Azul até 69%, âmbar de 70% a 89%, vermelho a partir de 90% (pela porcentagem mostrada). */
export function corDoUso(utilizacao: number): CorUso {
  const p = porcentagem(utilizacao);
  return p >= 90 ? 'critico' : p >= 70 ? 'atencao' : 'ok';
}

/** Janelas que contam para "perto de acabar" (gasto extra fica de fora). */
function contaParaLimite(janela: string): boolean {
  return duracaoJanela(janela) !== null;
}

/** A janela mais perto de acabar: a mais usada; no empate, a que renova primeiro. */
export function janelaMaisPerto<T extends Pick<JanelaLimite, 'janela' | 'utilizacao' | 'renovaEm'>>(janelas: T[]): T | null {
  const candidatas = janelas.filter((j) => contaParaLimite(j.janela));
  if (candidatas.length === 0) return null;
  return candidatas.reduce((melhor, j) => {
    if (j.utilizacao !== melhor.utilizacao) return j.utilizacao > melhor.utilizacao ? j : melhor;
    const a = j.renovaEm ? Date.parse(j.renovaEm) : Infinity;
    const b = melhor.renovaEm ? Date.parse(melhor.renovaEm) : Infinity;
    return a < b ? j : melhor;
  });
}

/** "2h14", "35 min", "3 dias". */
export function tempoAte(iso: string, agora = Date.now()): string {
  const ms = Date.parse(iso) - agora;
  if (ms <= 0) return 'agora';
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h${String(min % 60).padStart(2, '0')}`;
  const d = Math.round(h / 24);
  return d === 1 ? '1 dia' : `${d} dias`;
}

/** Limiares que viram notificação. */
export const LIMIARES_ALERTA = [80, 95] as const;

/** Limiares cruzados ao passar de `antes` para `agora` (frações). */
export function limiaresCruzados(antes: number | null, agora: number): number[] {
  const a = antes === null ? -1 : porcentagem(antes);
  const b = porcentagem(agora);
  return LIMIARES_ALERTA.filter((l) => a < l && b >= l);
}

// ── Estimativa de tarefa ─────────────────────────────────────────────────────

/** Custo padrão (US$) por complexidade enquanto não há tarefas concluídas para tirar a média. */
export const CUSTO_PADRAO: Record<Complexidade, number> = { simples: 0.5, media: 1.5, complexa: 5 };

/** Mínimo de tarefas concluídas para usar a média do histórico. */
export const MINIMO_HISTORICO = 3;

/**
 * Quanto da janela cada dólar consome, a partir de pontos (uso da janela, custo acumulado) do mesmo ciclo.
 * Soma os aumentos de uso e de custo entre pontos seguidos; `null` sem aumento de custo.
 */
export function fracaoPorUsd(pontos: { utilizacao: number; custo: number }[]): number | null {
  let du = 0;
  let dc = 0;
  for (let i = 1; i < pontos.length; i++) {
    const u = pontos[i]!.utilizacao - pontos[i - 1]!.utilizacao;
    const c = pontos[i]!.custo - pontos[i - 1]!.custo;
    if (c > 0 && u >= 0) {
      du += u;
      dc += c;
    }
  }
  return dc > 0 && du > 0 ? du / dc : null;
}

export interface EntradaEstimativa {
  complexidade: Complexidade;
  /** Custo total de cada tarefa concluída da mesma complexidade. */
  historico: number[];
  /** Janela mais perto de acabar na conta da tarefa. */
  janela: Pick<JanelaLimite, 'janela' | 'utilizacao'> | null;
  fracaoPorUsd: number | null;
}

/** Custo provável da tarefa e se o limite restante provavelmente basta. */
export function estimarTarefa(e: EntradaEstimativa): {
  custoUsd: number;
  baseadoEm: number;
  janela: string | null;
  utilizacao: number | null;
  fracao: number | null;
  basta: boolean | null;
} {
  const usarHistorico = e.historico.length >= MINIMO_HISTORICO;
  const custoUsd = usarHistorico ? e.historico.reduce((a, b) => a + b, 0) / e.historico.length : CUSTO_PADRAO[e.complexidade];
  const fracao = e.fracaoPorUsd !== null ? custoUsd * e.fracaoPorUsd : null;
  const basta = fracao !== null && e.janela ? e.janela.utilizacao + fracao <= 1 : null;
  return {
    custoUsd,
    baseadoEm: usarHistorico ? e.historico.length : 0,
    janela: e.janela?.janela ?? null,
    utilizacao: e.janela?.utilizacao ?? null,
    fracao,
    basta,
  };
}

/** Etapa do registro de uso pelo status da tarefa no momento. */
export function etapaDoStatus(status: string): 'estudo' | 'execucao' | 'revisao' | 'testes' | 'conversa' {
  switch (status) {
    case 'estudando':
      return 'estudo';
    case 'trabalhando':
      return 'execucao';
    case 'revisando':
      return 'revisao';
    case 'testando':
      return 'testes';
    default:
      return 'conversa';
  }
}
