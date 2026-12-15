import type { PreviaIssue } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import {
  escolhasDoLink,
  filtroDasListas,
  gruposSugeridos,
  gruposParaEnvio,
  podeJuntar,
} from '@/git/filtros';

const issue = (
  repo: string,
  numero: number,
  pai: { repo: string; numero: number } | null,
): PreviaIssue => ({ repo, numero, pai }) as PreviaIssue;

describe('filtroDasListas', () => {
  it('não leva chaves vazias', () => {
    expect(filtroDasListas({ status: 'Ready', responsavel: 'eu' })).toEqual({
      status: 'Ready',
      responsavel: 'eu',
    });
    expect(filtroDasListas({ status: '', label: '  ', project: 'org/1' })).toEqual({
      project: 'org/1',
    });
  });

  it('leva os campos do board e da visão', () => {
    expect(
      filtroDasListas({
        prioridade: 'P1',
        itemType: 'Bug',
        tamanho: 'M',
        visao: 3,
        consulta: 'status:Ready',
      }),
    ).toEqual({
      prioridade: 'P1',
      itemType: 'Bug',
      tamanho: 'M',
      visao: 3,
      consulta: 'status:Ready',
    });
  });
});

describe('gruposSugeridos', () => {
  const pai = { repo: 'org/api', numero: 1 };
  it('junta as filhas do mesmo pai em repositórios diferentes', () => {
    const a = issue('org/api', 2, pai);
    const b = issue('org/web', 7, pai);
    expect(gruposSugeridos([a, b, issue('org/web', 9, null)])).toEqual([[a, b]]);
  });

  it('ignora grupos de um repositório só', () => {
    expect(gruposSugeridos([issue('org/web', 7, pai), issue('org/web', 8, pai)])).toEqual([]);
  });
});

describe('gruposParaEnvio', () => {
  it('vira a lista de repo e número', () => {
    expect(gruposParaEnvio([[issue('a/b', 1, null), issue('c/d', 2, null)]])).toEqual([
      [
        { repo: 'a/b', numero: 1 },
        { repo: 'c/d', numero: 2 },
      ],
    ]);
  });
});

describe('escolhasDoLink', () => {
  it('normaliza o Project e deixa só o resto da consulta editável', () => {
    const f = escolhasDoLink(
      'https://github.com/orgs/org/projects/12/views/3?filterQuery=status%3AReady+sprint%3A5',
      {
        status: 'Ready',
        consulta: 'sprint:5',
      },
    );
    expect(f).toEqual({ project: 'org/12', status: 'Ready', consulta: 'sprint:5' });
    expect(filtroDasListas({ ...f, status: 'Done' })).toEqual({
      project: 'org/12',
      status: 'Done',
      consulta: 'sprint:5',
    });
  });

  it('sem link, só o Project', () => {
    expect(escolhasDoLink('org/12', null)).toEqual({ project: 'org/12' });
  });
});

describe('juntar só o que o daemon aceita', () => {
  const pai = { repo: 'org/api', numero: 1 };
  const ligada = { id: 'x', codigo: 'T-001' };
  it('exclui issues já numa tarefa', () => {
    const a = { ...issue('org/api', 2, pai), tarefaLigada: ligada } as PreviaIssue;
    expect(gruposSugeridos([a, issue('org/web', 7, pai)])).toEqual([]);
    expect(podeJuntar([a, issue('org/web', 7, pai)])).toBe(false);
  });
  it('exige um repositório por issue', () => {
    expect(
      gruposSugeridos([
        issue('org/api', 2, pai),
        issue('org/api', 3, pai),
        issue('org/web', 7, pai),
      ]),
    ).toEqual([]);
    expect(podeJuntar([issue('org/api', 2, null), issue('org/web', 7, null)])).toBe(true);
  });
});
