import {
  corDoUso,
  janelaMaisPerto,
  porcentagem,
  rotuloJanela,
  tempoAte,
  type CorUso,
  type JanelaPainel,
  type EstimativaTarefa,
  type LimitesConta,
  type McpsProjeto,
  type EconomiaTarefa,
  type Sessao,
} from '@bayeux/core';

/** Classes Tailwind de cada faixa de uso (tokens `--uso-*`). */
export const CLASSE_TEXTO_USO: Record<CorUso, string> = {
  ok: 'text-uso-ok',
  atencao: 'text-uso-atencao',
  critico: 'text-uso-critico',
};
export const CLASSE_FUNDO_USO: Record<CorUso, string> = {
  ok: 'bg-uso-ok',
  atencao: 'bg-uso-atencao',
  critico: 'bg-uso-critico',
};

/** "US$ 0,42" (centavos de dólar; abaixo de 1 centavo, "< US$ 0,01"). */
export function formatarUsd(valor: number): string {
  if (valor > 0 && valor < 0.01) return '< US$ 0,01';
  return `US$ ${valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "há 3 min", "há 2h05", "agora". */
export function idadeDoDado(iso: string, agora = Date.now()): string {
  const ms = agora - Date.parse(iso);
  if (ms < 60_000) return 'agora';
  return `há ${tempoAte(new Date(agora + ms).toISOString(), agora)}`;
}

/** "16h40" ou "seg., 16h40" quando não é hoje. */
export function horario(iso: string, agora = Date.now()): string {
  const d = new Date(iso);
  const hora = `${d.getHours()}h${String(d.getMinutes()).padStart(2, '0')}`;
  const hoje = new Date(agora);
  if (d.toDateString() === hoje.toDateString()) return hora;
  return `${d.toLocaleDateString('pt-BR', { weekday: 'short' })} ${hora}`;
}

/** Uma linha por janela: "5 horas: 42% · renova em 2h14". */
export function linhaJanela(j: JanelaPainel, agora = Date.now()): string {
  const partes = [`${rotuloJanela(j.janela)}: ${porcentagem(j.utilizacao)}%`];
  if (j.renovaEm) partes.push(`renova em ${tempoAte(j.renovaEm, agora)}`);
  return partes.join(' · ');
}

export interface ResumoAnel {
  /** Janela mostrada no anel (a mais perto de acabar). */
  janela: JanelaPainel | null;
  porcentagem: number | null;
  cor: CorUso;
}

/** O que o anel de uma conta mostra: a janela mais perto de acabar. */
export function resumoDaConta(conta: LimitesConta | null | undefined): ResumoAnel {
  const janela = conta ? janelaMaisPerto(conta.janelas) : null;
  if (!janela) return { janela: null, porcentagem: null, cor: 'ok' };
  return { janela, porcentagem: porcentagem(janela.utilizacao), cor: corDoUso(janela.utilizacao) };
}

/** Rótulo acessível do anel de uma conta. */
export function rotuloDoAnel(nome: string, conta: LimitesConta | null | undefined, agora = Date.now()): string {
  if (!conta) return `${nome}: limites ainda não lidos`;
  if (!conta.temLimites) return `${nome}: chave de API, custo estimado de ${formatarUsd(conta.custo5h)} nas últimas 5 horas`;
  if (conta.janelas.length === 0) return `${nome}: limites ainda não lidos`;
  return `${nome}: ${conta.janelas.filter((j) => j.renovaEm || j.utilizacao > 0).map((j) => linhaJanela(j, agora)).join('; ')}`;
}

/** Fração do contexto ocupada; `null` sem janela conhecida. */
export function fracaoContexto(sessao: Pick<Sessao, 'contextoTokens' | 'contextoJanela'>): number | null {
  return sessao.contextoJanela > 0 ? sessao.contextoTokens / sessao.contextoJanela : null;
}

/** Texto do aviso de tarefa grande: "o limite de 5 horas está em 78%; esta tarefa costuma usar ~15%". */
export function textoAvisoEstimativa(e: EstimativaTarefa): string {
  const janela = e.janela ? rotuloJanela(e.janela).toLowerCase() : 'da conta';
  const uso = e.utilizacao === null ? '' : `O limite de ${janela} está em ${porcentagem(e.utilizacao)}%`;
  const gasto = e.fracao === null ? `custa ~${formatarUsd(e.custoUsd)}` : `costuma usar ~${Math.max(1, porcentagem(e.fracao))}%`;
  const base = e.baseadoEm > 0 ? ` (média de ${e.baseadoEm} tarefas parecidas)` : ' (estimativa inicial, sem histórico ainda)';
  return `${uso}${uso ? '; esta' : 'Esta'} tarefa ${gasto}${base}. Ela provavelmente não termina antes de o limite renovar.`;
}

/** Servidores ligados numa tarefa: os dela, senão o padrão do projeto, senão todos os vistos. */
export function mcpsLigados(economia: Pick<EconomiaTarefa, 'mcps'>, mcps: McpsProjeto): string[] {
  return economia.mcps ?? mcps.padrao ?? mcps.conjuntoPadrao?.mcps ?? mcps.vistos;
}
