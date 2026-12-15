import type { MetadadosItem } from '@bayeux/core';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  arquivosDoProjeto,
  arquivosNoProjeto,
  compararVersoes,
  compativel,
  detectarLinguagens,
  diffLinhas,
  gravarItem,
  gravarPerfil,
  instaladosDoManifesto,
  lerReferencia,
  lerVersao,
  listarItens,
  listarVersoes,
  registrarNoManifesto,
  resolverItens,
  subirVersao,
  sugestoesParaProjeto,
  type ItemLido,
} from '../src/index.js';

const AGENTE = `---
papel: Revisa código JS/TS quanto a bugs, segurança e padrões do projeto.
nivel_modelo: medio
esforco: medio
ferramentas: [leitura]
---
Você é o revisor.
`;

function meta(parcial: Partial<MetadadosItem> & Pick<MetadadosItem, 'id' | 'tipo'>): MetadadosItem {
  return { versao: '1.0.0', linguagens: [], frameworks: [], tags: [], descricao: '', noPerfil: false, ...parcial };
}

function lido(m: MetadadosItem, perfil: string | null = null): ItemLido {
  return { metadados: m, perfil, atualizadoEm: new Date(0).toISOString(), hash: `${perfil}:${m.id}` };
}

let raiz: string;
beforeEach(async () => {
  raiz = await mkdtemp(join(tmpdir(), 'bayeux-biblioteca-'));
});
afterEach(async () => {
  await rm(raiz, { recursive: true, force: true });
});

describe('detecção de linguagens', () => {
  async function projeto(arquivos: Record<string, string>): Promise<string> {
    const pasta = join(raiz, `p-${Math.random().toString(36).slice(2)}`);
    for (const [caminho, conteudo] of Object.entries(arquivos)) {
      await mkdir(join(pasta, caminho, '..'), { recursive: true });
      await writeFile(join(pasta, caminho), conteudo);
    }
    await mkdir(pasta, { recursive: true });
    return pasta;
  }

  it('package.json é JS; com typescript ou tsconfig também é TS', async () => {
    expect(await detectarLinguagens(await projeto({ 'package.json': '{"dependencies":{"react":"19"}}' }))).toEqual(['js']);
    expect(await detectarLinguagens(await projeto({ 'package.json': '{"devDependencies":{"typescript":"6"}}' }))).toEqual(['js', 'ts']);
    expect(await detectarLinguagens(await projeto({ 'package.json': '{}', 'tsconfig.json': '{}' }))).toEqual(['js', 'ts']);
  });

  it('pom.xml é Java e requirements.txt é Python', async () => {
    expect(await detectarLinguagens(await projeto({ 'pom.xml': '<project/>' }))).toEqual(['java']);
    expect(await detectarLinguagens(await projeto({ 'requirements.txt': 'flask' }))).toEqual(['python']);
  });

  it('olha as subpastas de 1º nível e ignora node_modules', async () => {
    const pasta = await projeto({
      'frontend/package.json': '{}',
      'backend/pom.xml': '<project/>',
      'node_modules/x/requirements.txt': '',
    });
    expect(await detectarLinguagens(pasta)).toEqual(['js', 'java']);
  });

  it('pasta vazia não tem linguagem', async () => {
    expect(await detectarLinguagens(await projeto({}))).toEqual([]);
  });
});

describe('filtro por stack', () => {
  const revisorJs = meta({ id: 'revisor-js', tipo: 'agente', linguagens: ['js', 'ts'], frameworks: ['next', 'nestjs'] });
  const revisorJava = meta({ id: 'revisor-java', tipo: 'agente', linguagens: ['java'] });
  const commits = meta({ id: 'commits-convencionais', tipo: 'skill' });
  const itens = [lido(revisorJs), lido(revisorJava), lido(commits)];

  it('revisor-js aparece num projeto JS e não num projeto Java', () => {
    const js = sugestoesParaProjeto({ itens, perfis: [], linguagens: ['js'], stack: {}, instalados: new Set(), proprios: new Set() });
    const java = sugestoesParaProjeto({ itens, perfis: [], linguagens: ['java'], stack: {}, instalados: new Set(), proprios: new Set() });
    expect(js.sugestoes.map((s) => s.item.metadados.id)).toContain('revisor-js');
    expect(js.sugestoes.map((s) => s.item.metadados.id)).not.toContain('revisor-java');
    expect(java.sugestoes.map((s) => s.item.metadados.id)).not.toContain('revisor-js');
    expect(java.sugestoes.map((s) => s.item.metadados.id)).toContain('revisor-java');
  });

  it('item sem linguagens vale para qualquer projeto, mesmo sem linguagem detectada', () => {
    expect(compativel(commits, ['java'])).toBe(true);
    expect(compativel(commits, [])).toBe(true);
    expect(compativel(revisorJs, [])).toBe(false);
  });

  it('frameworks em comum ordenam as sugestões e instalados saem da lista', () => {
    const outro = meta({ id: 'aaa-js', tipo: 'agente', linguagens: ['js'] });
    const r = sugestoesParaProjeto({
      itens: [...itens, lido(outro)],
      perfis: [],
      linguagens: ['js', 'ts'],
      stack: { next: '16', NestJS: '11' },
      instalados: new Set(['skill:commits-convencionais']),
      proprios: new Set(),
    });
    expect(r.sugestoes.map((s) => s.item.metadados.id)).toEqual(['revisor-js', 'aaa-js']);
    expect(r.sugestoes[0]!.frameworksEmComum).toEqual(['next', 'nestjs']);
  });
});

describe('herança Global → Perfil de stack → Projeto', () => {
  const global = meta({ id: 'revisor', tipo: 'agente', versao: '1.0.0', descricao: 'global' });
  const doPerfilJs = meta({ id: 'revisor', tipo: 'agente', versao: '3.0.0', descricao: 'perfil js' });
  const doPerfilJava = meta({ id: 'revisor', tipo: 'agente', versao: '2.0.0', descricao: 'perfil java' });
  const itens = [lido(global), lido(doPerfilJs, 'web-js'), lido(doPerfilJava, 'backend-java')];
  const perfis = [
    { nome: 'web-js', linguagens: ['js' as const, 'ts' as const] },
    { nome: 'backend-java', linguagens: ['java' as const] },
  ];

  it('o perfil que casa com o projeto sobrescreve o global', () => {
    expect(resolverItens(itens, perfis, ['js']).get('agente:revisor')).toMatchObject({
      item: { metadados: { descricao: 'perfil js' } },
      origem: { nivel: 'perfil', perfil: 'web-js' },
    });
    expect(resolverItens(itens, perfis, ['java']).get('agente:revisor')?.origem).toEqual({ nivel: 'perfil', perfil: 'backend-java' });
  });

  it('sem perfil que case, vale o global', () => {
    expect(resolverItens(itens, perfis, ['python']).get('agente:revisor')).toMatchObject({ origem: { nivel: 'global' }, item: { metadados: { versao: '1.0.0' } } });
  });

  it('o item próprio do projeto vence: não é sugerido e aparece como sobreposto', () => {
    const r = sugestoesParaProjeto({ itens, perfis, linguagens: ['js'], stack: {}, instalados: new Set(), proprios: new Set(['agente:revisor']) });
    expect(r.sugestoes).toEqual([]);
    expect(r.sobrepostos.map((s) => s.item.metadados.descricao)).toEqual(['perfil js']);
  });
});

describe('versões', () => {
  it('compara e sobe versões', () => {
    expect(compararVersoes('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compararVersoes('2.0.0', '2.0.0')).toBe(0);
    expect(subirVersao('1.2.3', 'patch')).toBe('1.2.4');
    expect(subirVersao('1.2.3', 'minor')).toBe('1.3.0');
    expect(subirVersao('1.2.3', 'major')).toBe('2.0.0');
    expect(lerReferencia('revisor-js@2.0.1')).toEqual({ id: 'revisor-js', versao: '2.0.1' });
    expect(lerReferencia('stripe-node@17')).toBeNull();
  });

  it('grava o item, guarda cada versão publicada e lista a mais nova primeiro', async () => {
    const m = meta({ id: 'revisor-js', tipo: 'agente', linguagens: ['js'] });
    await gravarItem(raiz, null, m, [{ caminho: 'agente.md', conteudo: AGENTE }]);
    await gravarItem(raiz, null, { ...m, versao: '1.1.0' }, [{ caminho: 'agente.md', conteudo: `${AGENTE}Nova linha.\n` }]);

    const itens = await listarItens(raiz);
    expect(itens).toHaveLength(1);
    expect(itens[0]!.metadados.versao).toBe('1.1.0');
    expect((await listarVersoes(raiz, null, 'agente', 'revisor-js')).map((v) => v.versao)).toEqual(['1.1.0', '1.0.0']);
    expect(await lerVersao(raiz, null, 'agente', 'revisor-js', '1.0.0')).toEqual([{ caminho: 'agente.md', conteudo: AGENTE }]);
  });

  it('lista itens dos perfis e ignora pastas sem metadados válidos', async () => {
    await gravarPerfil(raiz, { nome: 'web-js', linguagens: ['js'], descricao: '' });
    await gravarItem(raiz, 'web-js', meta({ id: 'testador-jest', tipo: 'agente' }), [{ caminho: 'agente.md', conteudo: AGENTE }]);
    await mkdir(join(raiz, 'agentes', 'quebrado'), { recursive: true });
    await writeFile(join(raiz, 'agentes', 'quebrado', 'bayeux.item.json'), '{');
    const itens = await listarItens(raiz);
    expect(itens.map((i) => [i.perfil, i.metadados.id])).toEqual([['web-js', 'testador-jest']]);
  });
});

describe('cópia para o projeto e manifesto', () => {
  it('cada tipo vai para a sua fonte em .bayeux/', () => {
    expect([...arquivosNoProjeto('agente', 'revisor-js', [{ caminho: 'agente.md', conteudo: 'a' }], '.bayeux').keys()]).toEqual(['.bayeux/agentes/revisor-js.md']);
    expect([...arquivosNoProjeto('padrao', 'commits', [{ caminho: 'padrao.md', conteudo: 'a' }], '.bayeux').keys()]).toEqual(['.bayeux/regras/commits.md']);
    expect([...arquivosNoProjeto('equipe', 'web-js', [{ caminho: 'equipe.yaml', conteudo: 'a' }], '.bayeux').keys()]).toEqual(['.bayeux/equipes/web-js.yaml']);
    const skill = arquivosNoProjeto('skill', 'deploy', [
      { caminho: 'SKILL.md', conteudo: 's' },
      { caminho: 'scripts/rodar.sh', conteudo: 'r' },
    ], '.bayeux');
    expect([...skill.keys()]).toEqual(['.bayeux/skills/deploy/SKILL.md', '.bayeux/skills/deploy/scripts/rodar.sh']);
    expect(arquivosDoProjeto('skill', 'deploy', skill, '.bayeux')).toEqual([
      { caminho: 'SKILL.md', conteudo: 's' },
      { caminho: 'scripts/rodar.sh', conteudo: 'r' },
    ]);
  });

  it('registra id@versao no bayeux.json e troca a versão ao atualizar', () => {
    const base = { nome: 'x', stack: {}, biblioteca: { padroes: [], agentes: ['outro@1.0.0'], skills: [], docs: ['nestjs@11'], equipes: [] } };
    const um = registrarNoManifesto(base, 'agente', 'revisor-js', '1.0.0');
    expect(um.biblioteca.agentes).toEqual(['outro@1.0.0', 'revisor-js@1.0.0']);
    const dois = registrarNoManifesto(um, 'agente', 'revisor-js', '1.1.0');
    expect(dois.biblioteca.agentes).toEqual(['outro@1.0.0', 'revisor-js@1.1.0']);
    expect(instaladosDoManifesto(dois)).toEqual([
      { tipo: 'agente', id: 'outro', versao: '1.0.0' },
      { tipo: 'agente', id: 'revisor-js', versao: '1.1.0' },
    ]);
    expect(registrarNoManifesto(dois, 'agente', 'revisor-js', null).biblioteca.agentes).toEqual(['outro@1.0.0']);
  });
});

describe('diff', () => {
  it('mostra o que saiu e o que entrou', () => {
    const { linhas, cortado } = diffLinhas('a\nb\nc\n', 'a\nB\nc\nd\n');
    expect(cortado).toBe(false);
    expect(linhas).toEqual([
      { tipo: 'igual', texto: 'a' },
      { tipo: 'removida', texto: 'b' },
      { tipo: 'adicionada', texto: 'B' },
      { tipo: 'igual', texto: 'c' },
      { tipo: 'adicionada', texto: 'd' },
    ]);
  });

  it('corta saídas grandes', () => {
    const grande = Array.from({ length: 50 }, (_, i) => `l${i}`).join('\n');
    expect(diffLinhas('', grande, 10)).toMatchObject({ cortado: true, linhas: { length: 10 } });
  });
});
