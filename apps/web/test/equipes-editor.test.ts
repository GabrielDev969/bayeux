import { MODELOS_EQUIPE } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import {
  AGENTE_NOVO,
  destinosDeRetorno,
  diffLinhas,
  lerAgente,
  lerEquipe,
  moverEtapa,
  novaEtapa,
  textoDaEquipe,
  textoDoAgente,
} from '@/equipes/modelo';

const padrao = MODELOS_EQUIPE.padrao.equipe;

describe('editor de equipe', () => {
  it('formulário e YAML mostram a mesma equipe (ida e volta)', () => {
    const texto = textoDaEquipe(padrao);
    const lida = lerEquipe(texto);
    expect(lida.erros).toEqual([]);
    expect(lida.equipe).toEqual(padrao);
    expect(textoDaEquipe(lida.equipe!)).toBe(texto);
  });

  it('erros do YAML e do schema aparecem na hora; agentes só conferidos com a lista do projeto', () => {
    expect(lerEquipe('nome: [').erros[0]).toMatch(/YAML inválido/);
    expect(
      lerEquipe('nome: x\netapas:\n  - estudo: { agente: analista }\n').erros.join(' '),
    ).toMatch(/escrita/);
    const ok = 'nome: x\netapas:\n  - execucao: { agente: ninguem }\n';
    expect(lerEquipe(ok).erros).toEqual([]);
    expect(lerEquipe(ok, ['dev']).erros[0]).toMatch(/"ninguem" não existe/);
  });

  it('etapa nova: própria com tipo, retorno para a última escrita; embutida com o tipo dela', () => {
    const ux = novaEtapa(padrao, 'ux', 'julgamento', 'revisor-ux');
    expect(ux).toMatchObject({
      etapa: 'ux',
      tipo: 'julgamento',
      entregavel: 'ux.md',
      seReprovar: 'execucao',
    });
    const seg = novaEtapa(padrao, 'seguranca', 'leitura', 'revisor-seguranca');
    expect(seg.tipo).toBe('julgamento');
    const com = {
      ...padrao,
      etapas: [...padrao.etapas.slice(0, 2), ux, ...padrao.etapas.slice(2)],
    };
    expect(lerEquipe(textoDaEquipe(com)).erros).toEqual([]);
  });

  it('mover etapas e destinos de retorno', () => {
    const movida = moverEtapa(padrao, 3, 2);
    expect(movida.etapas.map((e) => e.etapa)).toEqual(['estudo', 'execucao', 'testes', 'revisao']);
    expect(moverEtapa(padrao, 0, -1)).toBe(padrao);
    expect(destinosDeRetorno(padrao, 2)).toEqual(['execucao']);
    expect(destinosDeRetorno(padrao, 1)).toEqual([]);
  });
});

describe('editor de agente', () => {
  it('lê e escreve o formato neutro, sem campos vazios', () => {
    const lido = lerAgente(AGENTE_NOVO);
    expect(lido.erros).toEqual([]);
    const texto = textoDoAgente(
      { ...lido.cabecalho!, max_voltas: 8, skills: ['padroes-ui'], recebe: { diff: true } },
      'Faça X.',
    );
    expect(texto).toMatch(/max_voltas: 8/);
    expect(texto).toMatch(/skills:\n {2}- padroes-ui|skills: \[padroes-ui\]/);
    expect(texto).not.toMatch(/^modelo:/m);
    expect(lerAgente(texto)).toMatchObject({ erros: [], corpo: 'Faça X.\n' });
  });

  it('erros do cabeçalho', () => {
    expect(lerAgente('sem cabeçalho').erros[0]).toMatch(/cabeçalho/);
    expect(lerAgente('---\nfoo: 1\n---\n').erros.join(' ')).toMatch(/papel|foo/);
    expect(lerAgente('---\npapel: x\nmodelo: gpt-4\n---\n').erros.join(' ')).toMatch(/modelo/);
  });
});

describe('diferenças da proposta', () => {
  it('marca linhas novas e removidas', () => {
    expect(diffLinhas('a\nb\nc\n', 'a\nx\nc\n')).toEqual([
      { tipo: 'igual', texto: 'a' },
      { tipo: 'menos', texto: 'b' },
      { tipo: 'mais', texto: 'x' },
      { tipo: 'igual', texto: 'c' },
    ]);
    expect(diffLinhas('', 'novo')).toEqual([{ tipo: 'mais', texto: 'novo' }]);
  });
});
