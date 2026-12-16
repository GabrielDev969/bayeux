import type { Aresta } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import { indexar } from '../src/index.js';
import { VERSAO_ANALISE } from '../src/tipos.js';
import { copiarExemplo } from './ajudantes.js';

const resumo = (a: Aresta) => `${a.origem} -${a.tipo}-> ${a.destino}`;

async function indexarExemplo(nome: Parameters<typeof copiarExemplo>[0]) {
  const { raiz, limpar } = await copiarExemplo(nome);
  try {
    const r = await indexar(raiz, { hoje: () => '2026-12-15' });
    return { r, raiz };
  } finally {
    await limpar();
  }
}

const telas = (r: Awaited<ReturnType<typeof indexarExemplo>>['r']) =>
  r.nos.filter((n) => n.tipo === 'tela').map((n) => n.nome).sort();

describe('React Router 7 + Vite', () => {
  it('modo framework: routes.ts vira telas, com prefix e layout sem caminho', async () => {
    const { r } = await indexarExemplo('rr7-loja/framework');
    expect(telas(r)).toEqual(['/', '/conta/pedidos', '/produtos', '/produtos/:id', '/sobre']);
    const dono = (nome: string) => r.nos.find((n) => n.tipo === 'tela' && n.nome === nome)?.arquivos.map((a) => a.caminho);
    expect(dono('/')).toEqual(['app/routes/home.tsx']);
    expect(dono('/produtos/:id')).toEqual(['app/routes/produto.tsx']);
    expect(dono('/conta/pedidos')).toEqual(['app/routes/pedidos.tsx']);
    // layout não adiciona segmento: o arquivo entra na primeira tela do grupo
    expect(dono('/sobre')).toEqual(['app/routes/layout.tsx', 'app/routes/sobre.tsx']);
  });

  it('modo framework: caminho dinâmico (variável) é ignorado, sem chute', async () => {
    const { r } = await indexarExemplo('rr7-loja/framework');
    expect(r.nos.some((n) => n.arquivos.some((a) => a.caminho === 'app/routes/dinamica.tsx') && n.tipo === 'tela')).toBe(false);
  });

  it('roteador de dados: Component, element, lazy e filhos aninhados', async () => {
    const { r } = await indexarExemplo('rr7-loja/data');
    expect(telas(r)).toEqual(['/', '/carrinho', '/carrinho/finalizar']);
    const finalizar = r.nos.find((n) => n.nome === '/carrinho/finalizar');
    expect(finalizar?.arquivos.map((a) => a.caminho)).toEqual(['src/paginas/Finalizar.tsx']);
  });

  it('<Routes><Route>: telas e aresta renderiza para a tela do componente', async () => {
    const { r } = await indexarExemplo('rr7-loja/jsx');
    expect(telas(r)).toEqual(['/', '/sobre']);
    const sobre = r.nos.find((n) => n.nome === '/sobre')!;
    expect(sobre.arquivos.map((a) => a.caminho)).toEqual(['src/paginas/Sobre.tsx']);
    expect(r.arestas.map(resumo)).toEqual(
      expect.arrayContaining([`modulo-src -renderiza-> ${sobre.id}`, `${sobre.id} -renderiza-> modulo-componentes`]),
    );
  });

  it('VERSAO_ANALISE nova reanalisa o cache antigo', async () => {
    const { raiz, limpar } = await copiarExemplo('rr7-loja/jsx');
    try {
      const primeira = await indexar(raiz, { hoje: () => '2026-12-15' });
      expect(VERSAO_ANALISE).toBe(3);
      const antigo = { ...primeira.cache, arquivos: new Map(primeira.cache.arquivos) };
      const entrada = antigo.arquivos.get('src/App.tsx')!;
      antigo.arquivos.set('src/App.tsx', { ...entrada, fatos: { ...entrada.fatos!, versao: 2 } });
      const segunda = await indexar(raiz, { cache: antigo, hoje: () => '2026-12-16' });
      expect(segunda.arquivosAnalisados).toEqual(['src/App.tsx']);
    } finally {
      await limpar();
    }
  });
});
