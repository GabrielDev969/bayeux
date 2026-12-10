import { PASTA_DO_TIPO } from '@bayeux/core';
import { appendFile, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { indexar, type ResultadoIndexacao } from '../src/index.js';
import { copiarExemplo } from './ajudantes.js';

/** Conteúdo e mtime de cada nota gerada. */
async function fotografarNotas(raiz: string): Promise<Map<string, { conteudo: string; mtimeMs: number }>> {
  const foto = new Map<string, { conteudo: string; mtimeMs: number }>();
  for (const pasta of Object.values(PASTA_DO_TIPO)) {
    const dir = join(raiz, '.bayeux', 'grafo', pasta);
    for (const nome of await readdir(dir)) {
      const caminho = join(dir, nome);
      foto.set(`${pasta}/${nome}`, { conteudo: await readFile(caminho, 'utf8'), mtimeMs: (await stat(caminho)).mtimeMs });
    }
  }
  return foto;
}

describe('indexação incremental', () => {
  let raiz: string;
  let limpar: () => Promise<void>;
  let primeira: ResultadoIndexacao;

  beforeEach(async () => {
    ({ raiz, limpar } = await copiarExemplo('next-loja'));
    primeira = await indexar(raiz, { hoje: () => '2026-12-10' });
  });
  afterEach(() => limpar());

  it('sem mudanças, não reanalisa arquivos nem reescreve notas', async () => {
    const segunda = await indexar(raiz, { cache: primeira.cache, hoje: () => '2026-12-11' });
    expect(segunda.arquivosAnalisados).toEqual([]);
    expect(segunda.alterados).toEqual({ criados: [], atualizados: [], removidos: [] });
    expect(segunda.notasEscritas).toBe(0);
    expect(segunda.nos.every((n) => n.atualizado === '2026-12-10')).toBe(true);
  });

  it('alterar um arquivo regenera só os nós dele', async () => {
    const antes = await fotografarNotas(raiz);
    await new Promise((r) => setTimeout(r, 20));
    await appendFile(join(raiz, 'src/lib/dinheiro.ts'), '\nexport function reais(c: number) {\n  return c / 100;\n}\n');

    const segunda = await indexar(raiz, { cache: primeira.cache, hoje: () => '2026-12-11' });
    expect(segunda.arquivosAnalisados).toEqual(['src/lib/dinheiro.ts']);
    expect(segunda.alterados).toEqual({ criados: [], atualizados: ['modulo-lib'], removidos: [] });
    expect(segunda.notasEscritas).toBe(1);

    const depois = await fotografarNotas(raiz);
    for (const [caminho, nota] of antes) {
      if (caminho === 'modulos/modulo-lib.md') continue;
      expect(depois.get(caminho), caminho).toEqual(nota);
    }
    const lib = depois.get('modulos/modulo-lib.md')!;
    expect(lib.conteudo).toContain('`reais` (funcao)');
    expect(lib.conteudo).toContain('atualizado: 2026-12-11');
    expect(segunda.nos.find((n) => n.id === 'tela-inicio')?.atualizado).toBe('2026-12-10');
  });

  it('alterar uma página atualiza a tela e mantém as notas dos componentes que ela usa', async () => {
    await writeFile(
      join(raiz, 'src/app/page.tsx'),
      "import ListaProdutos from '@/components/produtos/ListaProdutos';\n\nexport default function Inicio() {\n  return <section><ListaProdutos /></section>;\n}\n",
    );
    const segunda = await indexar(raiz, { cache: primeira.cache });
    expect(segunda.alterados).toEqual({ criados: [], atualizados: ['tela-inicio'], removidos: [] });
  });

  it('criar e apagar arquivos cria e remove os nós e as notas', async () => {
    await writeFile(join(raiz, 'src/app/carrinho.tsx'), 'export const x = 1;');
    await writeFile(join(raiz, 'src/components/rodape.tsx'), 'export function Rodape() { return <footer/>; }');
    const segunda = await indexar(raiz, { cache: primeira.cache });
    expect(segunda.alterados.criados).toEqual(['modulo-components']);
    expect(segunda.alterados.atualizados).toEqual(['tela-inicio']);

    await rm(join(raiz, 'src/components/rodape.tsx'));
    await rm(join(raiz, 'src/pages/sobre.tsx'));
    const terceira = await indexar(raiz, { cache: segunda.cache });
    expect(terceira.alterados.removidos.sort()).toEqual(['modulo-components', 'tela-sobre']);
    expect(terceira.arquivosRemovidos.sort()).toEqual(['src/components/rodape.tsx', 'src/pages/sobre.tsx']);
    const telas = await readdir(join(raiz, '.bayeux/grafo/telas'));
    expect(telas).not.toContain('tela-sobre.md');
  });

  it('sem cache, apaga só as notas geradas que sobraram (as escritas à mão ficam)', async () => {
    await writeFile(join(raiz, '.bayeux/grafo/telas/tela-velha.md'), '---\nid: tela-velha\ngerado_por: bayeux\n---\n# Velha\n');
    await writeFile(join(raiz, '.bayeux/grafo/features/minha-feature.md'), '---\nid: minha-feature\n---\n# Escrita à mão\n');
    await indexar(raiz);
    expect(await readdir(join(raiz, '.bayeux/grafo/telas'))).not.toContain('tela-velha.md');
    expect(await readdir(join(raiz, '.bayeux/grafo/features'))).toContain('minha-feature.md');
  });
});
