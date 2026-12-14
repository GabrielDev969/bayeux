import { describe, expect, it } from 'vitest';
import {
  AgenteNeutro,
  CabecalhoAgenteClaude,
  CabecalhoSkill,
  CaminhoRelativo,
  Evento,
  GerarInstrucoes,
  NomeItem,
} from '../src/index.js';

describe('formato neutro de agente', () => {
  it('preenche nível, esforço e ferramentas padrão', () => {
    expect(AgenteNeutro.parse({ papel: 'Revisa o diff' })).toEqual({
      papel: 'Revisa o diff',
      nivel_modelo: 'medio',
      esforco: 'medio',
      ferramentas: ['leitura'],
    });
  });

  it('recusa campo desconhecido e valores fora da lista', () => {
    expect(AgenteNeutro.safeParse({ papel: 'x', modelo: 'gpt-4' }).success).toBe(false);
    expect(AgenteNeutro.safeParse({ papel: 'x', nivel_modelo: 'enorme' }).success).toBe(false);
    expect(AgenteNeutro.safeParse({ papel: 'x', ferramentas: ['Bash'] }).success).toBe(false);
    expect(AgenteNeutro.safeParse({ papel: '  ' }).success).toBe(false);
  });
});

describe('cabeçalhos do Claude Code', () => {
  it('aceita subagente com campos extras', () => {
    const cab = { name: 'revisor', description: 'Revisa', tools: 'Read, Grep', model: 'sonnet', color: 'blue' };
    expect(CabecalhoAgenteClaude.parse(cab)).toEqual(cab);
  });

  it('exige nome válido e descrição', () => {
    expect(CabecalhoAgenteClaude.safeParse({ name: 'Explore', description: 'x' }).success).toBe(true);
    expect(CabecalhoAgenteClaude.safeParse({ name: 'plugin:x', description: 'x' }).success).toBe(false);
    expect(CabecalhoAgenteClaude.safeParse({ name: 'revisor' }).success).toBe(false);
    expect(CabecalhoSkill.safeParse({ name: 'mapa-do-projeto', description: 'x' }).success).toBe(true);
    expect(CabecalhoSkill.safeParse({ name: 'mapa_do_projeto', description: 'x' }).success).toBe(false);
  });

  it('nome de item', () => {
    expect(NomeItem.safeParse('a-b-1').success).toBe(true);
    for (const ruim of ['', '-a', 'a-', 'a--b', 'A', 'a b', '../x']) expect(NomeItem.safeParse(ruim).success).toBe(false);
  });
});

describe('API das instruções', () => {
  it('caminho relativo recusa absolutos, voltas e barras invertidas', () => {
    expect(CaminhoRelativo.safeParse('.bayeux/agentes/revisor.md').success).toBe(true);
    for (const ruim of ['/etc/passwd', '../x', 'a/../b', 'a\\b', 'a//b', './a', 'a/']) {
      expect(CaminhoRelativo.safeParse(ruim).success, ruim).toBe(false);
    }
  });

  it('gerar aceita corpo vazio', () => {
    expect(GerarInstrucoes.parse({})).toEqual({});
  });

  it('evento instrucoes.atualizadas', () => {
    const evento = { tipo: 'instrucoes.atualizadas', projetoId: '6f1c1f9e-4f7e-4b8e-9a51-2b2f5f0a8d11', caminhos: ['AGENTS.md'] };
    expect(Evento.parse(evento)).toEqual(evento);
  });
});
