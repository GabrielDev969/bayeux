import { ESTADO_INDEXACAO_INICIAL, type Aresta, type EstadoIndexacao, type Grafo, type NoResumo } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import {
  TODOS,
  idNoWorkspace,
  idOriginal,
  indicacaoDoRepo,
  juntarGrafos,
  lerEscolhaGrafo,
  resumoDosRepos,
} from '@/grafo/workspace';

const no = (id: string): NoResumo => ({ id, tipo: 'modulo', nome: id, desatualizado: false });
const aresta = (origem: string, destino: string): Aresta => ({ origem, destino, tipo: 'importa', evidencia: { arquivo: 'a.ts', linha: 1 } });
const estado = (extra: Partial<EstadoIndexacao> = {}): EstadoIndexacao => ({ ...ESTADO_INDEXACAO_INICIAL, status: 'pronto', ...extra });
const grafo = (ids: string[], arestas: Aresta[] = []): Grafo => ({ nos: ids.map(no), arestas, estado: estado({ totalNos: ids.length }) });

describe('juntarGrafos', () => {
  it('prefixa os ids dos nós com o repositório: o mesmo id em dois repositórios não colide', () => {
    const r = juntarGrafos([
      { repoId: 'api', grafo: grafo(['src/app.ts']) },
      { repoId: 'web', grafo: grafo(['src/app.ts']) },
    ]);
    expect(r.nos.map((n) => n.id)).toEqual(['api::src/app.ts', 'web::src/app.ts']);
    expect(new Set(r.nos.map((n) => n.id)).size).toBe(2);
    expect(r.nos.map((n) => n.repoId)).toEqual(['api', 'web']);
    expect(r.nos[0]!.nome).toBe('src/app.ts');
  });

  it('prefixa as arestas com o repositório delas e nunca liga repositórios', () => {
    const r = juntarGrafos([
      { repoId: 'api', grafo: grafo(['a', 'b'], [aresta('a', 'b')]) },
      { repoId: 'web', grafo: grafo(['a', 'b'], [aresta('b', 'a')]) },
    ]);
    expect(r.arestas.map((a) => [a.origem, a.destino])).toEqual([
      ['api::a', 'api::b'],
      ['web::b', 'web::a'],
    ]);
    for (const a of r.arestas) expect(idOriginal(a.origem).repoId).toBe(idOriginal(a.destino).repoId);
  });

  it('repositório sem grafo (sem pasta ou com erro) não quebra a junção', () => {
    const r = juntarGrafos([
      { repoId: 'infra', grafo: null },
      { repoId: 'api', grafo: grafo(['x']) },
    ]);
    expect(r.nos.map((n) => n.id)).toEqual(['api::x']);
    expect(r.arestas).toEqual([]);
  });

  it('preserva a ordem dos repositórios e a dos nós dentro de cada um', () => {
    const r = juntarGrafos([
      { repoId: 'infra', grafo: grafo(['z', 'a']) },
      { repoId: 'api', grafo: grafo(['m']) },
      { repoId: 'web', grafo: grafo(['b', 'c']) },
    ]);
    expect(r.nos.map((n) => n.id)).toEqual(['infra::z', 'infra::a', 'api::m', 'web::b', 'web::c']);
  });
});

describe('ids no workspace', () => {
  it('volta ao id original e ao repositório', () => {
    expect(idOriginal(idNoWorkspace('api', 'rota:GET /x::y'))).toEqual({ repoId: 'api', noId: 'rota:GET /x::y' });
  });

  it('id sem prefixo é de um projeto comum', () => {
    expect(idOriginal('src/app.ts')).toEqual({ repoId: null, noId: 'src/app.ts' });
  });
});

describe('escolha guardada', () => {
  it('lembra um repositório que ainda existe; senão, Todos', () => {
    expect(lerEscolhaGrafo('api', ['infra', 'api'])).toBe('api');
    expect(lerEscolhaGrafo('sumiu', ['infra', 'api'])).toBe(TODOS);
    expect(lerEscolhaGrafo(null, ['infra'])).toBe(TODOS);
    expect(lerEscolhaGrafo(TODOS, ['infra'])).toBe(TODOS);
  });
});

describe('estado dos repositórios', () => {
  it('indica sem pasta e nunca indexado', () => {
    expect(indicacaoDoRepo({ disponivel: false, estado: null })).toBe('sem pasta');
    expect(indicacaoDoRepo({ disponivel: true, estado: { ...ESTADO_INDEXACAO_INICIAL } })).toBe('nunca indexado');
    expect(indicacaoDoRepo({ disponivel: true, estado: estado({ status: 'indexando' }) })).toBe('indexando');
    expect(indicacaoDoRepo({ disponivel: true, estado: estado() })).toBeNull();
    expect(indicacaoDoRepo({ disponivel: true, estado: null })).toBeNull();
  });

  it('soma os nós e diz quais repositórios estão indexando, nunca indexados ou sem pasta', () => {
    const texto = resumoDosRepos(
      [
        { repoId: 'infra', disponivel: false, estado: null },
        { repoId: 'api', disponivel: true, estado: estado({ status: 'indexando' }) },
        { repoId: 'web', disponivel: true, estado: { ...ESTADO_INDEXACAO_INICIAL } },
        { repoId: 'docs', disponivel: true, estado: estado() },
      ],
      42,
    );
    expect(texto).toBe('42 nós · indexando: api · nunca indexado: web · sem pasta: infra');
    expect(resumoDosRepos([{ repoId: 'api', disponivel: true, estado: estado() }], 1)).toBe('1 nó');
  });
});
