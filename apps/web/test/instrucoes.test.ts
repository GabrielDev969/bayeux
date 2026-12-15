import { describe, expect, it } from 'vitest';
import { agruparArquivos, linguagemDe, nomeNaLista, resumirRelatorio, statusDoArquivo } from '@/instrucoes/modelos';

describe('instruções na interface', () => {
  it('nomes curtos na lista', () => {
    expect(nomeNaLista({ caminho: '.bayeux/agentes/revisor.md', grupo: 'agentes' }, '.bayeux')).toBe('revisor');
    expect(nomeNaLista({ caminho: '.bayeux/skills/mapa-do-projeto/SKILL.md', grupo: 'skills' }, '.bayeux')).toBe('mapa-do-projeto');
    expect(nomeNaLista({ caminho: '.bayeux/adaptadores/claude-code/settings.json', grupo: 'extras' }, '.bayeux')).toBe('settings.json');
    expect(nomeNaLista({ caminho: '.claude/agents/revisor.md', grupo: 'gerados' }, '.bayeux')).toBe('.claude/agents/revisor.md');
  });

  it('nomes curtos na pasta de dados do workspace', () => {
    expect(nomeNaLista({ caminho: '.bayeux-workspace/agentes/revisor.md', grupo: 'agentes' }, '.bayeux-workspace')).toBe('revisor');
    expect(nomeNaLista({ caminho: '.bayeux-workspace/projeto.md', grupo: 'projeto' as never }, '.bayeux-workspace')).toBe('Descrição do projeto');
  });

  it('estado vira cor de status', () => {
    expect(statusDoArquivo({ estado: 'ok' })).toBeNull();
    expect(statusDoArquivo({ estado: 'de-fora' })).toBeNull();
    expect(statusDoArquivo({ estado: 'editado-a-mao' })).toBe('aguardando');
    expect(statusDoArquivo({ estado: 'ok', erro: 'x' })).toBe('falhou');
  });

  it('linguagem pelo nome', () => {
    expect(linguagemDe('AGENTS.md')).toBe('markdown');
    expect(linguagemDe('.claude/settings.json')).toBe('json');
    expect(linguagemDe('.claudeignore')).toBe('texto');
  });

  it('agrupa mantendo agentes, skills e regras mesmo vazios', () => {
    const grupos = agruparArquivos([{ caminho: 'AGENTS.md', papel: 'fonte', grupo: 'projeto', estado: 'ok' }]).map(([g]) => g);
    expect(grupos).toEqual(['projeto', 'agentes', 'skills', 'regras']);
  });

  it('resume o relatório', () => {
    const vazio = { criados: [], atualizados: [], removidos: [], importados: [], pulados: [], preservados: [], erros: [] };
    expect(resumirRelatorio(vazio)).toBe('Tudo já estava em dia.');
    expect(resumirRelatorio({ ...vazio, criados: ['a', 'b'], pulados: ['c'] })).toBe('2 criados, 1 editado à mão mantido.');
    expect(resumirRelatorio({ ...vazio, preservados: ['a', 'b'] })).toContain('2 arquivos seus mantidos');
  });
});
