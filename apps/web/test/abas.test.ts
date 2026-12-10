import { describe, expect, it } from 'vitest';
import { ESTADO_INICIAL, novaAba, reduzirAbas } from '@/estado/abas';

const projetoA = novaAba({ tipo: 'projeto', projetoId: 'a' }, 'A');
const projetoB = novaAba({ tipo: 'projeto', projetoId: 'b' }, 'B');

describe('reduzirAbas', () => {
  it('começa com a aba de projetos ativa', () => {
    expect(ESTADO_INICIAL.abas.map((a) => a.id)).toEqual(['projetos']);
    expect(ESTADO_INICIAL.ativa).toBe('projetos');
  });

  it('abre e ativa uma aba nova, sem duplicar ao abrir de novo', () => {
    let e = reduzirAbas(ESTADO_INICIAL, { tipo: 'abrir', aba: projetoA });
    e = reduzirAbas(e, { tipo: 'abrir', aba: projetoB });
    e = reduzirAbas(e, { tipo: 'abrir', aba: { ...projetoA, titulo: 'A renomeado' } });
    expect(e.abas.map((a) => a.id)).toEqual(['projetos', 'projeto:a', 'projeto:b']);
    expect(e.ativa).toBe('projeto:a');
    expect(e.abas[1]?.titulo).toBe('A renomeado');
  });

  it('ao fechar a aba ativa, ativa a vizinha da direita ou da esquerda', () => {
    let e = reduzirAbas(ESTADO_INICIAL, { tipo: 'abrir', aba: projetoA });
    e = reduzirAbas(e, { tipo: 'abrir', aba: projetoB });
    e = reduzirAbas(e, { tipo: 'ativar', id: 'projeto:a' });
    e = reduzirAbas(e, { tipo: 'fechar', id: 'projeto:a' });
    expect(e.ativa).toBe('projeto:b');
    e = reduzirAbas(e, { tipo: 'fechar', id: 'projeto:b' });
    expect(e.ativa).toBe('projetos');
    e = reduzirAbas(e, { tipo: 'fechar', id: 'projetos' });
    expect(e).toEqual({ abas: [], ativa: null });
  });

  it('fechar uma aba inativa mantém a ativa', () => {
    let e = reduzirAbas(ESTADO_INICIAL, { tipo: 'abrir', aba: projetoA });
    e = reduzirAbas(e, { tipo: 'fechar', id: 'projetos' });
    expect(e.ativa).toBe('projeto:a');
  });

  it('ignora ativar ou fechar abas inexistentes', () => {
    expect(reduzirAbas(ESTADO_INICIAL, { tipo: 'ativar', id: 'x' })).toBe(ESTADO_INICIAL);
    expect(reduzirAbas(ESTADO_INICIAL, { tipo: 'fechar', id: 'x' })).toBe(ESTADO_INICIAL);
  });
});

describe('aba do grafo', () => {
  it('tem id próprio por projeto e convive com a aba do projeto', () => {
    const projeto = novaAba({ tipo: 'projeto', projetoId: 'p1' }, 'loja');
    const grafo = novaAba({ tipo: 'grafo', projetoId: 'p1' }, 'Grafo · loja');
    expect(grafo.id).toBe('grafo:p1');
    let estado = reduzirAbas(ESTADO_INICIAL, { tipo: 'abrir', aba: projeto });
    estado = reduzirAbas(estado, { tipo: 'abrir', aba: grafo });
    expect(estado.abas.map((a) => a.id)).toEqual(['projetos', 'projeto:p1', 'grafo:p1']);
    expect(estado.ativa).toBe('grafo:p1');
  });
});
