import { describe, expect, it } from 'vitest';
import { colunasDeConversa, ESTADO_INICIAL, idDaAba, novaAba, projetoDaAba, reduzirAbas, type AcaoAbas, type EstadoAbas } from '@/estado/abas';
import {
  NAVEGACAO_INICIAL,
  enderecoDoProjeto,
  exigeProjeto,
  projetoDoEndereco,
  reduzirNavegacao,
  type Navegacao,
} from '@/estado/navegacao';

const agente = (tarefaId: string, projetoId = 'p') => novaAba({ tipo: 'agente', projetoId, tarefaId }, `T · ${tarefaId}`);

describe('abas dos agentes', () => {
  it('começam vazias: a janela mostra a página do projeto', () => {
    expect(ESTADO_INICIAL).toEqual({ abas: [], ativa: null });
  });

  it('uma aba por tarefa, sem duplicar ao abrir de novo', () => {
    let e = reduzirAbas(ESTADO_INICIAL, { tipo: 'abrir', aba: agente('t1') });
    e = reduzirAbas(e, { tipo: 'abrir', aba: agente('t2') });
    e = reduzirAbas(e, { tipo: 'abrir', aba: { ...agente('t1'), titulo: 'renomeada' } });
    expect(e.abas.map((a) => a.id)).toEqual(['agente:t1', 'agente:t2']);
    expect(e.ativa).toBe('agente:t1');
    expect(e.abas[0]?.titulo).toBe('renomeada');
    expect(idDaAba({ tipo: 'agente', projetoId: 'p', tarefaId: 'x' })).toBe('agente:x');
  });

  it('ao fechar a aba ativa, ativa a vizinha; sem abas, volta à página', () => {
    let e = reduzirAbas(ESTADO_INICIAL, { tipo: 'abrir', aba: agente('t1') });
    e = reduzirAbas(e, { tipo: 'abrir', aba: agente('t2') });
    e = reduzirAbas(e, { tipo: 'ativar', id: 'agente:t1' });
    e = reduzirAbas(e, { tipo: 'fechar', id: 'agente:t1' });
    expect(e.ativa).toBe('agente:t2');
    e = reduzirAbas(e, { tipo: 'fechar', id: 'agente:t2' });
    expect(e).toMatchObject({ abas: [], ativa: null });
  });

  it('desativar mostra a página e mantém as abas abertas', () => {
    let e = reduzirAbas(ESTADO_INICIAL, { tipo: 'abrir', aba: agente('t1') });
    e = reduzirAbas(e, { tipo: 'desativar' });
    expect(e).toEqual({ abas: [agente('t1')], ativa: null });
    expect(reduzirAbas(e, { tipo: 'desativar' })).toBe(e);
  });

  it('título e ponto acompanham o status da tarefa', () => {
    let e = reduzirAbas(ESTADO_INICIAL, { tipo: 'abrir', aba: agente('t1') });
    e = reduzirAbas(e, { tipo: 'status', id: 'agente:t1', titulo: 'T-001 · Pronto', status: 'pronto' });
    expect(e.abas[0]).toMatchObject({ titulo: 'T-001 · Pronto', status: 'pronto' });
  });

  it('fecha as abas do projeto removido', () => {
    let e = ESTADO_INICIAL;
    for (const aba of [agente('t1', 'p'), agente('t2', 'q'), agente('t3', 'p')]) e = reduzirAbas(e, { tipo: 'abrir', aba });
    e = reduzirAbas(e, { tipo: 'fecharDoProjeto', projetoId: 'p' });
    expect(e.abas.map((a) => a.id)).toEqual(['agente:t2']);
    expect(projetoDaAba(e.abas[0])).toBe('q');
  });

  it('ignora ativar ou fechar abas inexistentes', () => {
    expect(reduzirAbas(ESTADO_INICIAL, { tipo: 'ativar', id: 'x' })).toBe(ESTADO_INICIAL);
    expect(reduzirAbas(ESTADO_INICIAL, { tipo: 'fechar', id: 'x' })).toBe(ESTADO_INICIAL);
  });
});

describe('navegação da janela', () => {
  const emTarefa: Navegacao = { projetoId: 'a', pagina: { tipo: 'tarefa', tarefaId: 't1' } };

  it('começa sem projeto em foco, na lista de projetos', () => {
    expect(NAVEGACAO_INICIAL).toEqual({ projetoId: null, pagina: { tipo: 'projetos' } });
  });

  it('ir troca a página e mantém o projeto em foco', () => {
    expect(reduzirNavegacao(emTarefa, { tipo: 'ir', pagina: { tipo: 'grafo', noId: 'tela-x' } })).toEqual({
      projetoId: 'a',
      pagina: { tipo: 'grafo', noId: 'tela-x' },
    });
  });

  it('focar com página vai direto para ela', () => {
    expect(reduzirNavegacao(NAVEGACAO_INICIAL, { tipo: 'focar', projetoId: 'b', pagina: { tipo: 'nova-tarefa' } })).toEqual({
      projetoId: 'b',
      pagina: { tipo: 'nova-tarefa' },
    });
  });

  it('trocar de projeto mantém a página quando ela existe no outro', () => {
    const troca = (pagina: Navegacao['pagina']) => reduzirNavegacao({ projetoId: 'a', pagina }, { tipo: 'focar', projetoId: 'b' }).pagina;
    expect(troca({ tipo: 'tarefas' })).toEqual({ tipo: 'tarefas' });
    expect(troca({ tipo: 'nova-tarefa' })).toEqual({ tipo: 'nova-tarefa' });
    expect(troca({ tipo: 'instrucoes' })).toEqual({ tipo: 'instrucoes' });
    // Tarefa e nó são do projeto anterior.
    expect(troca({ tipo: 'tarefa', tarefaId: 't1' })).toEqual({ tipo: 'tarefas' });
    expect(troca({ tipo: 'grafo', noId: 'tela-x' })).toEqual({ tipo: 'grafo' });
    // Saindo da lista de projetos ou das configurações, abre a visão geral.
    expect(troca({ tipo: 'projetos' })).toEqual({ tipo: 'projeto' });
    expect(troca({ tipo: 'configuracoes' })).toEqual({ tipo: 'projeto' });
  });

  it('focar no mesmo projeto não muda nada', () => {
    expect(reduzirNavegacao(emTarefa, { tipo: 'focar', projetoId: 'a' })).toBe(emTarefa);
  });

  it('sair só vale para o projeto em foco', () => {
    expect(reduzirNavegacao(emTarefa, { tipo: 'sair', projetoId: 'b' })).toBe(emTarefa);
    expect(reduzirNavegacao(emTarefa, { tipo: 'sair', projetoId: 'a' })).toEqual(NAVEGACAO_INICIAL);
  });

  it('páginas que exigem projeto', () => {
    expect(exigeProjeto({ tipo: 'nova-tarefa' })).toBe(true);
    expect(exigeProjeto({ tipo: 'tarefa', tarefaId: 't' })).toBe(true);
    expect(exigeProjeto({ tipo: 'projetos' })).toBe(false);
    expect(exigeProjeto({ tipo: 'configuracoes' })).toBe(false);
  });

  it('o endereço guarda só um id válido', () => {
    const id = '0b6f2a8e-3c1d-4e5f-8a9b-1c2d3e4f5a6b';
    expect(enderecoDoProjeto(id)).toBe(`#projeto=${id}`);
    expect(projetoDoEndereco(enderecoDoProjeto(id))).toBe(id);
    expect(enderecoDoProjeto(null)).toBe('');
    expect(projetoDoEndereco('')).toBeNull();
    expect(projetoDoEndereco('#projeto=../../etc')).toBeNull();
  });
});

const varias = (...ids: string[]): EstadoAbas => ids.reduce((e, id) => reduzirAbas(e, { tipo: 'abrir', aba: agente(id) }), ESTADO_INICIAL);
const aplicar = (e: EstadoAbas, ...acoes: AcaoAbas[]) => acoes.reduce(reduzirAbas, e);
const ordem = (e: EstadoAbas) => e.abas.map((a) => a.id.replace('agente:', ''));

describe('abas avançadas (v0.5.1)', () => {
  it('fixar leva a aba para a esquerda; fixadas ficam antes das outras ao mover', () => {
    let e = aplicar(varias('a', 'b', 'c'), { tipo: 'fixar', id: 'agente:c', fixada: true });
    expect(ordem(e)).toEqual(['c', 'a', 'b']);
    e = aplicar(e, { tipo: 'mover', id: 'agente:b', para: 0 });
    expect(ordem(e)).toEqual(['c', 'b', 'a']);
    e = aplicar(e, { tipo: 'fixar', id: 'agente:c', fixada: false });
    expect(ordem(e)).toEqual(['c', 'b', 'a']);
    e = aplicar(e, { tipo: 'mover', id: 'agente:c', para: 2 });
    expect(ordem(e)).toEqual(['b', 'a', 'c']);
  });

  it('fechar outras mantém as fixadas; reabrir traz de volta a última fechada', () => {
    let e = aplicar(varias('a', 'b', 'c'), { tipo: 'fixar', id: 'agente:a', fixada: true }, { tipo: 'fecharOutras', id: 'agente:b' });
    expect(ordem(e)).toEqual(['a', 'b']);
    expect(e.ativa).toBe('agente:b');
    e = aplicar(e, { tipo: 'reabrir' });
    expect(ordem(e)).toEqual(['a', 'b', 'c']);
    expect(e.ativa).toBe('agente:c');
    e = aplicar(e, { tipo: 'reabrir' }, { tipo: 'reabrir' });
    expect(e.fechadas).toEqual([]);
  });

  it('dividir mostra conversas lado a lado; fechar uma coluna passa a vez para a próxima', () => {
    let e = aplicar(varias('a', 'b', 'c'), { tipo: 'ativar', id: 'agente:a' }, { tipo: 'dividir', id: 'agente:b' }, { tipo: 'dividir', id: 'agente:c' });
    expect(colunasDeConversa(e)).toEqual(['agente:a', 'agente:b', 'agente:c']);
    e = aplicar(e, { tipo: 'dividir', id: 'agente:b' });
    expect(colunasDeConversa(e)).toHaveLength(3);
    e = aplicar(e, { tipo: 'fechar', id: 'agente:a' });
    expect(e.ativa).toBe('agente:b');
    expect(colunasDeConversa(e)).toEqual(['agente:b', 'agente:c']);
    e = aplicar(e, { tipo: 'desdividir', id: 'agente:c' });
    expect(colunasDeConversa(e)).toEqual(['agente:b']);
  });

  it('modo foco precisa de uma aba e ativa a primeira; fechar a última sai do foco', () => {
    expect(aplicar(ESTADO_INICIAL, { tipo: 'foco' }).foco).toBeFalsy();
    let e = aplicar(varias('a'), { tipo: 'desativar' }, { tipo: 'foco' });
    expect(e.foco).toBe(true);
    expect(e.ativa).toBe('agente:a');
    e = aplicar(e, { tipo: 'fechar', id: 'agente:a' });
    expect(e.foco).toBe(false);
  });

  it('restaurar junta as fixadas guardadas sem duplicar e descarta divisões de abas que não voltaram', () => {
    const fixa = { ...agente('x'), fixada: true };
    const e = aplicar(varias('a'), { tipo: 'restaurar', abas: [fixa, agente('a')], divididas: ['agente:x', 'agente:zz'] });
    expect(ordem(e)).toEqual(['x', 'a']);
    expect(e.divididas).toEqual(['agente:x']);
  });
});

describe('abas guardadas', () => {
  it('guarda fixadas e a divisão (sem status) e lê de volta; lixo vira vazio', async () => {
    const { guardarAbas, lerAbasGuardadas } = await import('@/estado/abas');
    let e = aplicar(varias('a', 'b', 'c'), { tipo: 'fixar', id: 'agente:c', fixada: true }, { tipo: 'ativar', id: 'agente:a' }, { tipo: 'dividir', id: 'agente:b' });
    e = { ...e, abas: e.abas.map((a) => ({ ...a, status: 'trabalhando' as const })) };
    const guardadas = guardarAbas(e);
    expect(guardadas.abas.map((a) => a.id)).toEqual(['agente:c', 'agente:a', 'agente:b']);
    expect(guardadas.abas.every((a) => !('status' in a))).toBe(true);
    expect(guardadas.divididas).toEqual(['agente:a', 'agente:b']);
    expect(lerAbasGuardadas(JSON.stringify(guardadas))).toEqual(guardadas);
    expect(lerAbasGuardadas('{"abas":[{"id":1}],"divididas":[2]}')).toEqual({ abas: [], divididas: [] });
    expect(lerAbasGuardadas('não é json')).toEqual({ abas: [], divididas: [] });
    // Sem aba ativa, o painel segue a página (nada lado a lado).
    expect(colunasDeConversa(aplicar(e, { tipo: 'desativar' }))).toEqual([]);
  });
});
