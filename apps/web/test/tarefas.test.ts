import type { Tarefa } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import { tituloDaTarefa } from '@/estado/tarefas';
import { filtrarComandos, type Comando } from '@/layout/comandos';
import { RASCUNHO_INICIAL, alternarLocal, criteriosDe, erroDoPasso, paraFormulario } from '@/tarefas/formulario';
import { agruparPorStatus, juntarTarefa, moverTarefa } from '@/tarefas/quadro';

const tarefa = (n: number, status: Tarefa['status'] = 'na-fila'): Tarefa => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  projetoId: '00000000-0000-4000-8000-0000000000aa',
  numero: n,
  codigo: `T-00${n}`,
  titulo: `Tarefa ${n}`,
  tipo: 'bug',
  status,
  complexidade: 'media',
  complexidadeSugerida: 'media',
  locais: [],
  detalhes: { tipo: 'bug', atual: 'a', esperado: 'b', passos: '', logs: '', criterios: [] },
  prompt: '# Tarefa',
  pasta: `.bayeux/tarefas/T-00${n}`,
  contaId: null,
  modelo: null,
  esforco: null,
  mcps: null,
  origem: null,
  equipe: null,
  urgente: false,
  repositorios: [],
  campos: { labels: [], inicio: null, entrega: null, prioridade: null, tamanho: null, pontos: null, tipoNoBoard: null },
  colunas: [],
  issues: [],
  camposDoBoard: [],
  avisoBoard: null,
  criadaEm: '2026-12-13T10:00:00.000Z',
  atualizadaEm: '2026-12-13T10:00:00.000Z',
});

describe('título da tarefa', () => {
  it('código e status', () => {
    expect(tituloDaTarefa(tarefa(1, 'trabalhando'))).toBe('T-001 · Trabalhando');
  });
});

describe('formulário de tarefa', () => {
  it('título é obrigatório no primeiro passo; campos obrigatórios nos detalhes', () => {
    expect(erroDoPasso('tipo', RASCUNHO_INICIAL)).toMatch(/título/);
    const r = { ...RASCUNHO_INICIAL, titulo: 'Bug' };
    expect(erroDoPasso('tipo', r)).toBeNull();
    expect(erroDoPasso('detalhes', r)).toBe('Preencha "O que acontece".');
    expect(erroDoPasso('detalhes', { ...r, campos: { atual: 'x', esperado: 'y' } })).toBeNull();
    expect(erroDoPasso('onde', r)).toBeNull();
  });

  it('marca e desmarca lugares, distinguindo componentes', () => {
    const tela = { noId: 'tela-checkout', tipo: 'tela' as const, nome: '/checkout' };
    const comp = { ...tela, componente: 'BotaoPagar' };
    let l = alternarLocal([], tela);
    l = alternarLocal(l, comp);
    expect(l).toHaveLength(2);
    expect(alternarLocal(l, tela)).toEqual([comp]);
  });

  it('critérios: um por linha, sem marcadores', () => {
    expect(criteriosDe('- [ ] Total certo\n\n* Teste novo\n[] Sem regressão')).toEqual(['Total certo', 'Teste novo', 'Sem regressão']);
  });

  it('monta o corpo só com os campos do tipo', () => {
    const f = paraFormulario({
      ...RASCUNHO_INICIAL,
      tipo: 'feature',
      titulo: 'Parcelar',
      campos: { esperado: ' Parcelar em 12x ', atual: 'sobra de outro tipo' },
      criterios: 'Mostra parcelas',
      complexidade: 'complexa',
    });
    expect(f.detalhes).toEqual({ tipo: 'feature', ondeEntra: '', esperado: 'Parcelar em 12x', regras: '', criterios: ['Mostra parcelas'] });
    expect(f.complexidade).toBe('complexa');
    expect(paraFormulario({ ...RASCUNHO_INICIAL, titulo: 'x', campos: { atual: 'a', esperado: 'b' }, complexidade: 'simples' }, false).complexidade).toBeUndefined();
  });
});

describe('quadro', () => {
  it('agrupa por status em ordem de número', () => {
    const g = agruparPorStatus([tarefa(3), tarefa(1), tarefa(2, 'pronto')]);
    expect(g['na-fila'].map((t) => t.numero)).toEqual([1, 3]);
    expect(g.pronto.map((t) => t.numero)).toEqual([2]);
    expect(Object.keys(g)).toHaveLength(10);
  });

  it('move de forma otimista e junta a resposta do daemon', () => {
    const lista = [tarefa(1), tarefa(2)];
    expect(moverTarefa(lista, tarefa(1).id, 'na-fila')).toBe(lista);
    const movida = moverTarefa(lista, tarefa(1).id, 'bloqueado');
    expect(movida[0]?.status).toBe('bloqueado');
    expect(juntarTarefa(movida, tarefa(3)).map((t) => t.numero)).toEqual([1, 2, 3]);
    expect(juntarTarefa(movida, tarefa(1, 'pronto'))[0]?.status).toBe('pronto');
  });
});

describe('paleta de comandos', () => {
  const nada = () => undefined;
  const comandos: Comando[] = [
    { id: 'a', grupo: 'Ações', rotulo: 'Criar tarefa', palavras: 'nova', executar: nada },
    { id: 'b', grupo: 'Ações', rotulo: 'Gerar prompt', executar: nada },
    { id: 'c', grupo: 'Projetos', rotulo: 'Abrir projeto Loja', detalhe: '/tmp/loja', executar: nada },
    { id: 'd', grupo: 'Abas', rotulo: 'Ir para Grafo · Loja', executar: nada },
  ];

  it('sem termo mostra tudo na ordem', () => {
    expect(filtrarComandos(comandos, '  ').map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('todas as palavras, sem acento, começos primeiro', () => {
    expect(filtrarComandos(comandos, 'loja').map((c) => c.id)).toEqual(['c', 'd']);
    expect(filtrarComandos(comandos, 'nova').map((c) => c.id)).toEqual(['a']);
    expect(filtrarComandos(comandos, 'GRÁFO loja').map((c) => c.id)).toEqual(['d']);
    expect(filtrarComandos(comandos, 'prompt').map((c) => c.id)).toEqual(['b']);
  });
});
