import { describe, expect, it } from 'vitest';
import {
  chaveFiltroImportar,
  escolhasAposLeitura,
  filtroParaGuardar,
  lerFiltroGuardado,
} from '@/git/filtros';

describe('escolhas do Importar guardadas por projeto', () => {
  it('guarda e lê de volta as escolhas, sem a visão e sem vazios', () => {
    const texto = filtroParaGuardar({
      project: 'org/1',
      status: 'Ready',
      responsavel: 'GabrielDev969',
      label: '',
      visao: 3,
    });
    expect(lerFiltroGuardado(texto)).toEqual({
      project: 'org/1',
      status: 'Ready',
      responsavel: 'GabrielDev969',
    });
    expect(chaveFiltroImportar('p1')).toBe('bayeux.importar.p1');
  });

  it('texto quebrado ou com chaves estranhas não passa', () => {
    expect(lerFiltroGuardado(null)).toEqual({});
    expect(lerFiltroGuardado('{oops')).toEqual({});
    expect(lerFiltroGuardado('[1]')).toEqual({});
    expect(lerFiltroGuardado('{"status":5,"outra":"x","label":"bug"}')).toEqual({ label: 'bug' });
  });

  it('ao abrir, a leitura do board não apaga o que o usuário escolheu', () => {
    const atuais = { project: 'org/1', status: 'Ready', responsavel: 'GabrielDev969' };
    expect(escolhasAposLeitura(atuais, 'org/1', null, true)).toEqual(atuais);
    // Sem escolhas ainda: o filtro do link preenche.
    expect(escolhasAposLeitura({}, 'org/1', { status: 'Ready' }, true)).toEqual({
      project: 'org/1',
      status: 'Ready',
    });
  });

  it('"Ler o board" com um link aplica o link lido', () => {
    const atuais = { project: 'org/1', status: 'Ready' };
    expect(escolhasAposLeitura(atuais, 'org/1', { status: 'Backlog' }, false)).toEqual({
      project: 'org/1',
      status: 'Backlog',
    });
  });
});
