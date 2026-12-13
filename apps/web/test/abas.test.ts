import { describe, expect, it } from 'vitest';
import { ESTADO_INICIAL, idDaAba, novaAba, projetoDaAba, reduzirAbas } from '@/estado/abas';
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
    expect(e).toEqual({ abas: [], ativa: null });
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
