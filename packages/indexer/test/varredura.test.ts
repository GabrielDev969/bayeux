import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ehCandidato, varrer } from '../src/index.js';
import { copiarExemplo } from './ajudantes.js';

describe('varredura', () => {
  let raiz: string;
  let limpar: () => Promise<void>;

  beforeEach(async () => {
    ({ raiz, limpar } = await copiarExemplo('nest-loja'));
    // Criados aqui porque um .gitignore no exemplo também valeria para o repositório do Bayeux.
    await writeFile(join(raiz, '.gitignore'), 'gerado/\n*.log\n');
    await mkdir(join(raiz, 'gerado'));
    await writeFile(join(raiz, 'gerado', 'ignorado.ts'), 'export const x = 1;');
    await writeFile(join(raiz, 'src', 'debug.log'), 'log');
    await mkdir(join(raiz, 'node_modules', 'pacote'), { recursive: true });
    await writeFile(join(raiz, 'node_modules', 'pacote', 'index.js'), 'module.exports = 1;');
    await mkdir(join(raiz, 'src', 'usuarios', 'interno'));
    await writeFile(join(raiz, 'src', 'usuarios', '.gitignore'), 'interno/\n');
    await writeFile(join(raiz, 'src', 'usuarios', 'interno', 'segredo.ts'), 'export const s = 1;');
  });
  afterEach(() => limpar());

  it('respeita .gitignore (inclusive aninhados), .claudeignore e as pastas padrão', async () => {
    const caminhos = (await varrer(raiz)).map((a) => a.caminho);
    expect(caminhos).toContain('src/usuarios/usuarios.service.ts');
    expect(caminhos).not.toContain('gerado/ignorado.ts');
    expect(caminhos).not.toContain('legado/velho.ts');
    expect(caminhos).not.toContain('node_modules/pacote/index.js');
    expect(caminhos).not.toContain('src/usuarios/interno/segredo.ts');
    expect(caminhos.some((c) => c.endsWith('.log'))).toBe(false);
  });

  it('deixa testes de fora e classifica código, prisma, configuração e package.json', async () => {
    const arquivos = await varrer(raiz);
    const tipo = (c: string) => arquivos.find((a) => a.caminho === c)?.tipo;
    expect(tipo('src/usuarios/usuarios.service.spec.ts')).toBeUndefined();
    expect(tipo('src/main.ts')).toBe('codigo');
    expect(tipo('prisma/schema.prisma')).toBe('prisma');
    expect(tipo('tsconfig.json')).toBe('config');
    expect(tipo('nest-cli.json')).toBe('config');
    expect(tipo('package.json')).toBe('pacote');
  });

  it('calcula um hash por arquivo e reaproveita o anterior quando tamanho e mtime não mudam', async () => {
    const primeira = await varrer(raiz);
    const main = primeira.find((a) => a.caminho === 'src/main.ts')!;
    expect(main.hash).toMatch(/^[0-9a-f]{12}$/);
    const anteriores = new Map(primeira.map((a) => [a.caminho, { ...a, hash: a.caminho === 'src/main.ts' ? 'falso' : a.hash }]));
    const segunda = await varrer(raiz, { anteriores });
    expect(segunda.find((a) => a.caminho === 'src/main.ts')!.hash).toBe('falso');
  });

  it('filtra caminhos para o observador de arquivos', () => {
    expect(ehCandidato('src/app/page.tsx')).toBe(true);
    expect(ehCandidato('src/.gitignore')).toBe(true);
    expect(ehCandidato('node_modules/x/index.js')).toBe(false);
    expect(ehCandidato('.bayeux/grafo/telas/tela-inicio.md')).toBe(false);
    expect(ehCandidato('README.md')).toBe(false);
  });
});
