import { TIPOS_NO, PASTA_DO_TIPO } from '@bayeux/core';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { indexar, lerNota, type ResultadoIndexacao } from '../src/index.js';
import { copiarExemplo } from './ajudantes.js';

for (const exemplo of ['nest-loja', 'next-loja'] as const) {
  describe(`notas compatíveis com o Obsidian (${exemplo})`, () => {
    let raiz: string;
    let limpar: () => Promise<void>;
    let r: ResultadoIndexacao;
    const notas = new Map<string, string>();

    beforeAll(async () => {
      ({ raiz, limpar } = await copiarExemplo(exemplo));
      r = await indexar(raiz, { hoje: () => '2026-12-10' });
      for (const tipo of TIPOS_NO) {
        const pasta = join(raiz, '.bayeux', 'grafo', PASTA_DO_TIPO[tipo]);
        for (const nome of await readdir(pasta)) notas.set(`${PASTA_DO_TIPO[tipo]}/${nome}`, await readFile(join(pasta, nome), 'utf8'));
      }
    });
    afterAll(() => limpar());

    it('cria uma nota por nó, na pasta do tipo, com o id como nome do arquivo', () => {
      expect(notas.size).toBe(r.nos.length);
      for (const no of r.nos) expect(notas.has(`${PASTA_DO_TIPO[no.tipo]}/${no.id}.md`)).toBe(true);
    });

    it('o frontmatter é YAML válido com tipo, id, arquivos, atualizado e hash', () => {
      for (const [caminho, conteudo] of notas) {
        const bruto = /^---\n([\s\S]*?)\n---\n/.exec(conteudo)?.[1];
        expect(bruto, caminho).toBeDefined();
        const fm = parse(bruto!) as Record<string, unknown>;
        expect(Object.keys(fm)).toEqual(['tipo', 'id', 'arquivos', 'atualizado', 'hash', 'gerado_por']);
        expect(caminho).toBe(`${PASTA_DO_TIPO[fm.tipo as (typeof TIPOS_NO)[number]]}/${String(fm.id)}.md`);
        expect(fm.atualizado).toBe('2026-12-10');
        for (const arquivo of fm.arquivos as string[]) expect(arquivo).toMatch(/^[^:]+(:\d+-\d+)?$/);
      }
    });

    it('todo [[link]] aponta para uma nota que existe', () => {
      const ids = new Set([...notas.keys()].map((c) => c.split('/')[1]!.replace(/\.md$/, '')));
      let links = 0;
      for (const conteudo of notas.values()) {
        for (const [, alvo] of conteudo.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) {
          links++;
          expect(ids.has(alvo!)).toBe(true);
        }
      }
      expect(links).toBe(r.arestas.length);
    });

    it('lerNota separa o frontmatter do corpo', () => {
      const [, conteudo] = [...notas.entries()][0]!;
      const nota = lerNota(conteudo);
      expect(nota.frontmatter.gerado_por).toBe('bayeux');
      expect(nota.corpo.startsWith('# ')).toBe(true);
    });
  });
}

describe('links simbólicos em .bayeux/grafo', () => {
  it('não grava notas através de uma pasta que é link para fora do projeto', async () => {
    const { mkdtemp, mkdir, symlink, readdir, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { copiarExemplo } = await import('./ajudantes.js');
    const { indexar } = await import('../src/index.js');
    const { raiz, limpar } = await copiarExemplo('next-loja');
    const fora = await mkdtemp(join(tmpdir(), 'bayeux-fora-'));
    try {
      await mkdir(join(raiz, '.bayeux', 'grafo'), { recursive: true });
      await symlink(fora, join(raiz, '.bayeux', 'grafo', 'telas'));
      await expect(indexar(raiz, { hoje: () => '2026-12-10' })).rejects.toThrow(/link simbólico/);
      expect(await readdir(fora)).toEqual([]);
    } finally {
      await limpar();
      await rm(fora, { recursive: true, force: true });
    }
  });

  it('troca um arquivo de nota que é link em vez de escrever no alvo, e a leitura não segue o link', async () => {
    const { mkdtemp, mkdir, symlink, readFile, writeFile, lstat, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { copiarExemplo } = await import('./ajudantes.js');
    const { indexar, lerNotaDoProjeto } = await import('../src/index.js');
    const { raiz, limpar } = await copiarExemplo('next-loja');
    const fora = await mkdtemp(join(tmpdir(), 'bayeux-fora-'));
    try {
      const alvo = join(fora, 'segredo.txt');
      await writeFile(alvo, 'segredo');
      await mkdir(join(raiz, '.bayeux', 'grafo', 'telas'), { recursive: true });
      await symlink(alvo, join(raiz, '.bayeux', 'grafo', 'telas', 'tela-inicio.md'));
      expect(await lerNotaDoProjeto(raiz, '.bayeux/grafo/telas/tela-inicio.md')).toBeNull();
      await indexar(raiz, { hoje: () => '2026-12-10' });
      expect(await readFile(alvo, 'utf8')).toBe('segredo');
      expect((await lstat(join(raiz, '.bayeux', 'grafo', 'telas', 'tela-inicio.md'))).isSymbolicLink()).toBe(false);
      expect(await lerNotaDoProjeto(raiz, '.bayeux/grafo/telas/tela-inicio.md')).toContain('id: tela-inicio');
    } finally {
      await limpar();
      await rm(fora, { recursive: true, force: true });
    }
  });
});

describe('resumo escrito por IA na nota', () => {
  it('entra só com o hash do nó e some quando o código muda; a visão geral fica na raiz do grafo', async () => {
    const { renderizarNota, gravarVisaoGeral, NOTA_VISAO_GERAL } = await import('../src/index.js');
    const no = { id: 'servico-x', tipo: 'modulo' as const, nome: 'X', arquivos: [{ caminho: 'src/x.ts' }], simbolos: [], hash: 'h1' };
    const com = renderizarNota(no, [], '2026-12-13', { hash: 'h1', texto: 'Faz X.', modelo: 'haiku' });
    expect(com).toContain('## Resumo');
    expect(com).toContain('Escrito por IA (haiku)');
    expect(com.indexOf('## Resumo')).toBeLessThan(com.indexOf('## Arquivos'));
    expect(renderizarNota(no, [], '2026-12-13', { hash: 'antigo', texto: 'Faz X.', modelo: 'haiku' })).not.toContain('## Resumo');

    const { raiz, limpar } = await copiarExemplo('nest-loja');
    try {
      const destino = join(raiz, '.bayeux', 'grafo');
      await gravarVisaoGeral(destino, 'Loja de exemplo.', 'sonnet', '2026-12-13');
      const nota = lerNota(await readFile(join(destino, NOTA_VISAO_GERAL), 'utf8'));
      expect(nota.frontmatter).toMatchObject({ tipo: 'visao-geral', gerado_por: 'bayeux', modelo: 'sonnet' });
      expect(nota.corpo).toContain('Loja de exemplo.');
    } finally {
      await limpar();
    }
  });
});
