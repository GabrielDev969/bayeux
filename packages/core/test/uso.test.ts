import { describe, expect, it } from 'vitest';
import {
  corDoUso,
  CUSTO_PADRAO,
  duracaoJanela,
  estimarTarefa,
  etapaDoStatus,
  fracaoPorUsd,
  janelaMaisPerto,
  limiaresCruzados,
  projecao,
  ritmo,
  rotear,
  rotuloJanela,
  rotuloRoteamento,
  tempoAte,
} from '../src/index.js';

const H = 3_600_000;
const agora = Date.parse('2026-12-13T12:00:00.000Z');
/** Janela de 5 h que renova daqui a `restam` horas (passou `5 - restam`). */
const cincoHoras = (utilizacao: number, restam: number) => ({
  janela: 'five_hour',
  utilizacao,
  renovaEm: new Date(agora + restam * H).toISOString(),
  status: 'allowed',
});

describe('roteamento de modelo e esforço', () => {
  it('segue a tabela da especificação pela complexidade', () => {
    expect(rotear('simples')).toEqual({ modelo: 'sonnet', esforco: 'baixo', automatico: true });
    expect(rotear('media')).toEqual({ modelo: 'sonnet', esforco: 'medio', automatico: true });
    expect(rotear('complexa')).toEqual({ modelo: 'opus', esforco: 'alto', automatico: true });
  });

  it('a escolha do usuário vale, campo a campo', () => {
    expect(rotear('simples', { modelo: 'opus', esforco: null })).toEqual({ modelo: 'opus', esforco: 'baixo', automatico: false });
    expect(rotear('complexa', { modelo: null, esforco: 'maximo' })).toEqual({ modelo: 'opus', esforco: 'maximo', automatico: false });
    expect(rotear('media', { modelo: null, esforco: null }).automatico).toBe(true);
  });

  it('rótulos', () => {
    expect(rotuloRoteamento('sonnet', 'baixo')).toBe('Sonnet · baixo');
    expect(rotuloRoteamento('opus', null)).toBe('Opus');
    expect(rotuloRoteamento(null, null)).toBe('Padrão do Claude Code');
    expect(rotuloRoteamento('claude-x', 'xhigh')).toBe('claude-x · xhigh');
  });
});

describe('janelas de limite', () => {
  it('duração e rótulo', () => {
    expect(duracaoJanela('five_hour')).toBe(5 * H);
    expect(duracaoJanela('seven_day')).toBe(7 * 24 * H);
    expect(duracaoJanela('seven_day_opus')).toBe(7 * 24 * H);
    expect(duracaoJanela('overage')).toBeNull();
    expect(rotuloJanela('five_hour')).toBe('5 horas');
    expect(rotuloJanela('seven_day')).toBe('Semanal');
  });

  it('ritmo: uso dividido pelo tempo passado', () => {
    // 60% usado com 1,5 h de 5 h passadas (30%) = ritmo 2.
    expect(ritmo(cincoHoras(0.6, 3.5), agora)).toBeCloseTo(2);
    expect(ritmo(cincoHoras(0.25, 2.5), agora)).toBeCloseTo(0.5);
    // Começo da janela (menos de 1% do tempo) e janela sem duração: sem número.
    expect(ritmo(cincoHoras(0.1, 4.99), agora)).toBeNull();
    // Começo da janela (menos de 10% do tempo): sem ritmo nem projeção.
    expect(ritmo(cincoHoras(0.3, 4.6), agora)).toBeNull();
    expect(projecao(cincoHoras(0.3, 4.6), agora)).toBeNull();
    // O caso do print: semanal com 8% depois de ~8 h de 7 dias.
    const semanal = { janela: 'seven_day', utilizacao: 0.08, renovaEm: new Date(agora + (168 - 8.4) * H).toISOString() };
    expect(ritmo(semanal, agora)).toBeNull();
    expect(projecao(semanal, agora)).toBeNull();
    expect(ritmo({ janela: 'overage', utilizacao: 0.5, renovaEm: null }, agora)).toBeNull();
  });

  it('projeção: quando chega a 100% no ritmo atual, se for antes de renovar', () => {
    // 50% em 2 h → 100% em mais 2 h; renova daqui a 3 h.
    expect(projecao(cincoHoras(0.5, 3), agora)).toBe(new Date(agora + 2 * H).toISOString());
    // 20% em 2 h → acabaria em 8 h, depois de renovar.
    expect(projecao(cincoHoras(0.2, 3), agora)).toBeNull();
    expect(projecao(cincoHoras(0, 3), agora)).toBeNull();
    expect(projecao(cincoHoras(1, 3), agora)).toBe(new Date(agora).toISOString());
  });

  it('cores: azul até 69%, âmbar de 70% a 89%, vermelho a partir de 90%', () => {
    expect(corDoUso(0)).toBe('ok');
    expect(corDoUso(0.69)).toBe('ok');
    expect(corDoUso(0.7)).toBe('atencao');
    expect(corDoUso(0.89)).toBe('atencao');
    expect(corDoUso(0.9)).toBe('critico');
    expect(corDoUso(1.2)).toBe('critico');
    // Pela porcentagem mostrada: 69,6% aparece como 70%.
    expect(corDoUso(0.696)).toBe('atencao');
  });

  it('janela mais perto de acabar: a mais usada, sem contar o gasto extra', () => {
    const semanal = { janela: 'seven_day', utilizacao: 0.4, renovaEm: new Date(agora + 48 * H).toISOString() };
    const cinco = { janela: 'five_hour', utilizacao: 0.7, renovaEm: new Date(agora + H).toISOString() };
    const extra = { janela: 'overage', utilizacao: 0.99, renovaEm: null };
    expect(janelaMaisPerto([semanal, cinco, extra])).toBe(cinco);
    expect(janelaMaisPerto([{ ...semanal, utilizacao: 0.7 }, cinco])).toBe(cinco);
    expect(janelaMaisPerto([extra])).toBeNull();
  });

  it('limiares cruzados para notificação', () => {
    expect(limiaresCruzados(0.5, 0.81)).toEqual([80]);
    expect(limiaresCruzados(0.79, 0.96)).toEqual([80, 95]);
    expect(limiaresCruzados(0.85, 0.9)).toEqual([]);
    expect(limiaresCruzados(null, 0.8)).toEqual([80]);
  });

  it('tempo até renovar', () => {
    expect(tempoAte(new Date(agora + 2 * H + 14 * 60_000).toISOString(), agora)).toBe('2h14');
    expect(tempoAte(new Date(agora + 35 * 60_000).toISOString(), agora)).toBe('35 min');
    expect(tempoAte(new Date(agora + 72 * H).toISOString(), agora)).toBe('3 dias');
    expect(tempoAte(new Date(agora - H).toISOString(), agora)).toBe('agora');
  });
});

describe('estimativa de tarefa', () => {
  it('fração da janela por dólar a partir das amostras', () => {
    expect(
      fracaoPorUsd([
        { utilizacao: 0.1, custo: 0 },
        { utilizacao: 0.2, custo: 1 },
        { utilizacao: 0.2, custo: 1 },
        { utilizacao: 0.4, custo: 3 },
      ]),
    ).toBeCloseTo(0.1);
    expect(fracaoPorUsd([{ utilizacao: 0.1, custo: 1 }])).toBeNull();
  });

  it('usa o histórico com tarefas suficientes e avisa quando o limite não basta', () => {
    const janela = { janela: 'five_hour', utilizacao: 0.78 };
    const e = estimarTarefa({ complexidade: 'complexa', historico: [1, 2, 3], janela, fracaoPorUsd: 0.1 });
    expect(e).toEqual({ custoUsd: 2, baseadoEm: 3, janela: 'five_hour', utilizacao: 0.78, fracao: expect.closeTo(0.2) as number, basta: true });
    const grande = estimarTarefa({ complexidade: 'complexa', historico: [3, 3, 3], janela, fracaoPorUsd: 0.1 });
    expect(grande.basta).toBe(false);
  });

  it('sem histórico usa o padrão; sem conversão de custo em limite, não decide', () => {
    const e = estimarTarefa({ complexidade: 'simples', historico: [9], janela: null, fracaoPorUsd: null });
    expect(e).toMatchObject({ custoUsd: CUSTO_PADRAO.simples, baseadoEm: 0, fracao: null, basta: null });
  });

  it('etapa do registro pelo status', () => {
    expect(etapaDoStatus('estudando')).toBe('estudo');
    expect(etapaDoStatus('trabalhando')).toBe('execucao');
    expect(etapaDoStatus('revisando')).toBe('revisao');
    expect(etapaDoStatus('testando')).toBe('testes');
    expect(etapaDoStatus('aguardando')).toBe('conversa');
  });
});
