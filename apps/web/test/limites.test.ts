import type { EstimativaTarefa, JanelaPainel, LimitesConta } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import { agruparMcps, idDoConjunto } from '../src/telas/conjuntos';
import {
  formatarUsd,
  fracaoContexto,
  idadeDoDado,
  linhaJanela,
  mcpsLigados,
  resumoDaConta,
  rotuloDoAnel,
  textoAvisoEstimativa,
} from '@/limites/textos';

const AGORA = Date.parse('2026-12-13T12:00:00.000Z');
const daqui = (min: number) => new Date(AGORA + min * 60_000).toISOString();

const janela = (j: string, utilizacao: number, renovaMin: number): JanelaPainel => ({
  janela: j,
  utilizacao,
  renovaEm: daqui(renovaMin),
  status: 'allowed',
  origem: 'sessao',
  vistoEm: daqui(-3),
  ritmo: null,
  projecao: null,
});

const conta = (janelas: JanelaPainel[], temLimites = true): LimitesConta => ({
  contaId: 'c1',
  nome: 'Pessoal',
  tipo: 'claude-assinatura',
  janelas,
  temLimites,
  custo5h: 0.42,
  custo7d: 3.1,
});

describe('textos dos limites', () => {
  it('linha da janela com porcentagem e renovação', () => {
    expect(linhaJanela(janela('five_hour', 0.42, 134), AGORA)).toBe(
      '5 horas: 42% · renova em 2h14',
    );
    expect(linhaJanela(janela('seven_day', 0.1, 3 * 24 * 60), AGORA)).toBe(
      'Semanal: 10% · renova em 3 dias',
    );
  });

  it('o anel mostra a janela mais perto de acabar, com a cor da faixa', () => {
    const r = resumoDaConta(
      conta([janela('five_hour', 0.42, 120), janela('seven_day', 0.91, 3000)]),
    );
    expect(r.janela?.janela).toBe('seven_day');
    expect(r.porcentagem).toBe(91);
    expect(r.cor).toBe('critico');
    expect(resumoDaConta(conta([]))).toEqual({ janela: null, porcentagem: null, cor: 'ok' });
    expect(resumoDaConta(undefined).porcentagem).toBeNull();
  });

  it('rótulo acessível do anel', () => {
    expect(rotuloDoAnel('Pessoal', undefined)).toBe('Pessoal: limites ainda não lidos');
    expect(rotuloDoAnel('API', conta([], false))).toMatch(
      /chave de API, custo estimado de US\$ 0,42/,
    );
    expect(rotuloDoAnel('Pessoal', conta([janela('five_hour', 0.42, 134)]), AGORA)).toBe(
      'Pessoal: 5 horas: 42% · renova em 2h14',
    );
  });

  it('dinheiro e idade do dado', () => {
    expect(formatarUsd(1.5)).toBe('US$ 1,50');
    expect(formatarUsd(0.004)).toBe('< US$ 0,01');
    expect(formatarUsd(0)).toBe('US$ 0,00');
    expect(idadeDoDado(daqui(0), AGORA)).toBe('agora');
    expect(idadeDoDado(daqui(-35), AGORA)).toBe('há 35 min');
  });

  it('contexto ocupado da conversa', () => {
    expect(fracaoContexto({ contextoTokens: 50_000, contextoJanela: 200_000 })).toBe(0.25);
    expect(fracaoContexto({ contextoTokens: 10, contextoJanela: 0 })).toBeNull();
  });
});

describe('aviso de tarefa grande', () => {
  const base: EstimativaTarefa = {
    custoUsd: 1.5,
    baseadoEm: 4,
    janela: 'five_hour',
    utilizacao: 0.78,
    fracao: 0.15,
    basta: false,
  };

  it('diz o uso da janela, quanto a tarefa costuma usar e de onde vem a média', () => {
    expect(textoAvisoEstimativa(base)).toBe(
      'O limite de 5 horas está em 78%; esta tarefa costuma usar ~15% (média de 4 tarefas parecidas). Ela provavelmente não termina antes de o limite renovar.',
    );
  });

  it('sem histórico nem conversão em %, mostra o custo', () => {
    expect(textoAvisoEstimativa({ ...base, baseadoEm: 0, fracao: null })).toMatch(
      /custa ~US\$ 1,50 \(estimativa inicial, sem histórico ainda\)/,
    );
  });
});

describe('servidores MCP da tarefa', () => {
  it('os da tarefa, senão o padrão do projeto, senão o conjunto padrão, senão todos os vistos', () => {
    const mcps = { vistos: ['github', 'playwright'], padrao: ['github'], conjuntoPadrao: null };
    expect(mcpsLigados({ mcps: ['playwright'] }, mcps)).toEqual(['playwright']);
    expect(mcpsLigados({ mcps: null }, mcps)).toEqual(['github']);
    expect(mcpsLigados({ mcps: null }, { ...mcps, padrao: null })).toEqual([
      'github',
      'playwright',
    ]);
    const conjuntoPadrao = { id: 'front', nome: 'Front', mcps: ['playwright'] };
    expect(mcpsLigados({ mcps: null }, { ...mcps, padrao: null, conjuntoPadrao })).toEqual([
      'playwright',
    ]);
  });
  it('id do conjunto a partir do nome, sem repetir', () => {
    expect(idDoConjunto('Front com navegador', [])).toBe('front-com-navegador');
    expect(idDoConjunto('Só backend', ['so-backend'])).toBe('so-backend-2');
    expect(idDoConjunto('!!!', [])).toBe('conjunto');
  });
});

describe('lista de servidores MCP', () => {
  it('agrupa conectores do claude.ai, plugins e os demais, sem o prefixo repetido', () => {
    expect(
      agruparMcps([
        'claude.ai Slack',
        'plugin:playwright:playwright',
        'github',
        'plugin:chrome-devtools-mcp:chrome-devtools',
        'claude.ai Asana',
      ]),
    ).toEqual([
      { grupo: 'Outros', itens: [{ nome: 'github', rotulo: 'github' }] },
      {
        grupo: 'Plugins',
        itens: [
          {
            nome: 'plugin:chrome-devtools-mcp:chrome-devtools',
            rotulo: 'chrome-devtools-mcp · chrome-devtools',
          },
          { nome: 'plugin:playwright:playwright', rotulo: 'playwright' },
        ],
      },
      {
        grupo: 'Conectores do claude.ai',
        itens: [
          { nome: 'claude.ai Asana', rotulo: 'Asana' },
          { nome: 'claude.ai Slack', rotulo: 'Slack' },
        ],
      },
    ]);
  });
});
