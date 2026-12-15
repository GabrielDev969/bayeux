import { PAPEIS_COLUNA, type Coluna, type QuadroBoard } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import {
  ROTULO_MOMENTO,
  colunasDoPapel,
  resumoPermissoes,
  temBoardLigado,
  trocarOrdem,
} from '@/quadros/proposta';

const coluna = (n: number, papel: Coluna['papel'], ordem = n): Coluna => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  quadroId: '00000000-0000-4000-8000-0000000000aa',
  nome: `Col ${n}`,
  cor: 'na-fila',
  ordem,
  papel,
  opcaoId: null,
});

const quadro = (tipo: 'local' | 'github', colunas: Coluna[]) => ({ tipo, colunas }) as QuadroBoard;

describe('proposta do board', () => {
  it('resume as permissões', () => {
    expect(resumoPermissoes({ ler: true, escrever: false, falta: 'o token não escreve' })).toBe(
      'Só leitura: o token não escreve',
    );
    expect(resumoPermissoes({ ler: true, escrever: true, falta: null })).toBe('Lê e escreve');
    expect(resumoPermissoes({ ler: false, escrever: false, falta: 'sem acesso' })).toBe(
      'Sem acesso: sem acesso',
    );
  });

  it('rotula os 7 papéis', () => {
    for (const p of PAPEIS_COLUNA) expect(ROTULO_MOMENTO[p]).toBeTruthy();
    expect(ROTULO_MOMENTO.trabalhando).toBe('Agente começa');
    expect(ROTULO_MOMENTO.revisao).toBe('Entregue para revisar');
  });

  it('colunas de um papel, em ordem', () => {
    const q = quadro('github', [
      coluna(3, 'pronto', 2),
      coluna(1, 'pronto', 1),
      coluna(2, 'esperando'),
    ]);
    expect(colunasDoPapel(q, 'pronto').map((c) => c.nome)).toEqual(['Col 1', 'Col 3']);
  });

  it('detecta board ligado', () => {
    expect(temBoardLigado([quadro('local', [])])).toBe(false);
    expect(temBoardLigado([quadro('local', []), quadro('github', [])])).toBe(true);
  });

  it('troca a ordem de duas colunas vizinhas', () => {
    const cs = [coluna(1, 'esperando', 0), coluna(2, 'pronto', 1), coluna(3, 'falhou', 2)];
    expect(trocarOrdem(cs, cs[1]!.id, -1)).toEqual([
      { id: cs[1]!.id, ordem: 0 },
      { id: cs[0]!.id, ordem: 1 },
    ]);
    expect(trocarOrdem(cs, cs[0]!.id, -1)).toBeNull();
    expect(trocarOrdem(cs, cs[2]!.id, 1)).toBeNull();
  });
});
