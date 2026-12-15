import { describe, expect, it } from 'vitest';
import { FiltroIssues } from '../src/schemas/git.js';

describe('filtro de issues: GitHub Project', () => {
  it('aceita o link do Project colado do navegador', () => {
    expect(
      FiltroIssues.parse({ project: 'https://github.com/orgs/GroupWave-Painel-3-0/projects/1' })
        .project,
    ).toBe('GroupWave-Painel-3-0/1');
    expect(
      FiltroIssues.parse({
        project: 'https://github.com/orgs/org/projects/12/views/3?filterQuery=x',
      }).project,
    ).toBe('org/12');
    expect(
      FiltroIssues.parse({ project: ' https://github.com/users/gabriel/projects/4 ' }).project,
    ).toBe('gabriel/4');
  });

  it('continua aceitando dono/número e recusa o resto', () => {
    expect(FiltroIssues.parse({ project: 'org/12' }).project).toBe('org/12');
    expect(FiltroIssues.parse({}).project).toBeUndefined();
    expect(
      FiltroIssues.safeParse({ project: 'https://example.com/orgs/x/projects/1' }).success,
    ).toBe(false);
    expect(FiltroIssues.safeParse({ project: 'org' }).success).toBe(false);
  });

  it('o link de uma visão preenche visao e consulta, sem passar por cima do que veio', () => {
    const url = 'https://github.com/orgs/org/projects/12/views/3?filterQuery=status%3AReady';
    expect(FiltroIssues.parse({ project: url })).toMatchObject({
      project: 'org/12',
      visao: 3,
      consulta: 'status:Ready',
    });
    expect(FiltroIssues.parse({ project: url, consulta: 'label:bug' })).toMatchObject({
      consulta: 'label:bug',
    });
    expect(FiltroIssues.parse({ project: 'org/12', visao: '3' }).visao).toBe(3);
  });
});
