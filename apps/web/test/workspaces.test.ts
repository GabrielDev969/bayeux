import type { EventoClone, RepositorioDoWorkspace } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import { estadoDoClone, moverRepositorio, ordenarPorPapel, reduzirClones, type ClonesPorWorkspace } from '@/workspaces/estado';

const evento = (repoId: string, estado: EventoClone['estado'], extra: Partial<EventoClone> = {}): EventoClone => ({
  tipo: 'workspace.clone',
  workspaceId: 'ws',
  repoId,
  estado,
  ...extra,
});

const repo = (id: string, papel: RepositorioDoWorkspace['papel'], ordem: number): RepositorioDoWorkspace => ({
  id,
  caminho: `./${id}`,
  papel,
  stack: {},
  projetoId: `p-${id}`,
  ordem,
  disponivel: true,
});

describe('estadoDoClone', () => {
  it('fica com o último evento de cada repositório', () => {
    const r = estadoDoClone([
      evento('a', 'clonando', { percentual: 10 }),
      evento('b', 'clonando', { percentual: 5 }),
      evento('a', 'clonando', { percentual: 42, fase: 'Receiving objects' }),
    ]);
    expect(r.a).toEqual({ estado: 'clonando', percentual: 42, fase: 'Receiving objects' });
    expect(r.b?.percentual).toBe(5);
  });

  it('conclui e guarda a mensagem do erro inteira', () => {
    const r = estadoDoClone([
      evento('a', 'clonando', { percentual: 90 }),
      evento('a', 'concluido'),
      evento('b', 'erro', { mensagem: 'Host key verification failed.' }),
    ]);
    expect(r.a).toEqual({ estado: 'concluido', percentual: null });
    expect(r.b).toEqual({ estado: 'erro', percentual: null, mensagem: 'Host key verification failed.' });
  });

  it('nova tentativa limpa o erro anterior', () => {
    const r = estadoDoClone([evento('a', 'erro', { mensagem: 'falhou' }), evento('a', 'clonando', { percentual: null })]);
    expect(r.a).toEqual({ estado: 'clonando', percentual: null });
  });

  it('sem eventos, nada', () => expect(estadoDoClone([])).toEqual({}));
});

describe('ordenarPorPapel', () => {
  it('infra, backend, frontend, outro e depois a ordem, sem mexer na lista original', () => {
    const lista = [repo('o', 'outro', 0), repo('f2', 'frontend', 2), repo('b', 'backend', 0), repo('f1', 'frontend', 1), repo('i', 'infra', 5)];
    expect(ordenarPorPapel(lista).map((r) => r.id)).toEqual(['i', 'b', 'f1', 'f2', 'o']);
    expect(lista[0]?.id).toBe('o');
  });
});

describe('moverRepositorio', () => {
  const lista = [repo('f1', 'frontend', 0), repo('f2', 'frontend', 1), repo('f3', 'frontend', 2), repo('b', 'backend', 0)];

  it('troca a ordem com o vizinho do mesmo papel', () => {
    expect(moverRepositorio(lista, 'f2', -1)).toEqual([
      { repoId: 'f2', ordem: 0 },
      { repoId: 'f1', ordem: 1 },
    ]);
  });

  it('nas pontas ou com papel sozinho não muda nada', () => {
    expect(moverRepositorio(lista, 'f1', -1)).toEqual([]);
    expect(moverRepositorio(lista, 'f3', 1)).toEqual([]);
    expect(moverRepositorio(lista, 'b', 1)).toEqual([]);
  });

  it('ordens repetidas viram posições distintas', () => {
    const l = [repo('x', 'outro', 0), repo('y', 'outro', 0)];
    expect(moverRepositorio(l, 'y', -1)).toEqual([{ repoId: 'x', ordem: 1 }]);
  });
});

describe('reduzirClones', () => {
  const ev = (e: EventoClone) => ({ tipo: 'evento' as const, evento: e });

  it('começa, anda e conclui; descartar tira a linha', () => {
    let s: ClonesPorWorkspace = {};
    s = reduzirClones(s, ev(evento('a', 'clonando', { percentual: 10 })));
    s = reduzirClones(s, ev(evento('a', 'clonando', { percentual: 60 })));
    expect(s.ws?.a?.percentual).toBe(60);
    s = reduzirClones(s, ev(evento('a', 'concluido')));
    expect(s.ws?.a?.estado).toBe('concluido');
    s = reduzirClones(s, { tipo: 'descartar', workspaceId: 'ws', repoId: 'a' });
    expect(s.ws).toEqual({});
  });

  it('o erro fica até descartar e a nova tentativa mantém o pedido', () => {
    let s: ClonesPorWorkspace = {};
    s = reduzirClones(s, { tipo: 'pedido', workspaceId: 'ws', repoId: 'a', pedido: { url: 'u' } });
    s = reduzirClones(s, ev(evento('a', 'erro', { mensagem: 'x' })));
    expect(s.ws?.a).toMatchObject({ estado: 'erro', mensagem: 'x', pedido: { url: 'u' } });
    s = reduzirClones(s, ev(evento('a', 'clonando')));
    expect(s.ws?.a).toMatchObject({ estado: 'clonando', pedido: { url: 'u' } });
    expect(s.ws?.a?.mensagem).toBeUndefined();
  });

  it('cada workspace tem os seus clones', () => {
    let s: ClonesPorWorkspace = {};
    s = reduzirClones(s, ev(evento('a', 'clonando')));
    s = reduzirClones(s, ev({ ...evento('b', 'erro', { mensagem: 'm' }), workspaceId: 'outro' }));
    expect(Object.keys(s.ws ?? {})).toEqual(['a']);
    expect(Object.keys(s.outro ?? {})).toEqual(['b']);
  });
});
