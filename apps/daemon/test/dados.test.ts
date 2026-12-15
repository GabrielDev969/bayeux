import { describe, expect, it } from 'vitest';
import { dadosDoProjeto } from '../src/projetos/dados';

describe('dadosDoProjeto', () => {
  it('projeto comum: tudo em <caminho>/.bayeux', () => {
    expect(dadosDoProjeto({ caminho: '/p' })).toEqual({
      raiz: '/p',
      pasta: '/p/.bayeux',
      relativa: '.bayeux',
      tarefas: '.bayeux/tarefas',
      geraArquivos: true,
    });
  });

  it('aceita caminho com espaço', () => {
    expect(dadosDoProjeto({ caminho: '/Volumes/Volume 1TB/p', tipo: 'projeto' }).pasta).toBe('/Volumes/Volume 1TB/p/.bayeux');
  });

  it('workspace: pasta .bayeux-workspace e tarefas na raiz dela', () => {
    expect(dadosDoProjeto({ caminho: '/ws', tipo: 'workspace' })).toEqual({
      raiz: '/ws',
      pasta: '/ws/.bayeux-workspace',
      relativa: '.bayeux-workspace',
      tarefas: 'tarefas',
      geraArquivos: true,
    });
  });

  it('repositório de workspace: dentro do workspace, sem gerar arquivos', () => {
    expect(dadosDoProjeto({ caminho: '/ws/api', tipo: 'repositorio', repoId: 'r1' }, { caminho: '/ws' })).toEqual({
      raiz: null,
      pasta: '/ws/.bayeux-workspace/repos/r1',
      relativa: '.bayeux-workspace/repos/r1',
      tarefas: 'tarefas',
      geraArquivos: false,
    });
  });
});
