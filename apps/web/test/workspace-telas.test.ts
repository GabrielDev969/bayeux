import type { AnaliseImportacao, GitTarefa, ItemImportacao, LocalTarefa, PreviaPublicacao } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import { aoAprovarPorRepositorio, aplicarGitDaTarefa, podeAprovar, repositoriosComCiFalho, soSemMudancasComWorktree } from '@/git/estado';
import { escolhasIniciais, explicarIgnorados, resumoDaImportacao } from '@/importacao/resumo';
import { alternarLocal } from '@/tarefas/formulario';
import { agruparLocaisPorRepositorio, moverNaLista, repositoriosSugeridos, type RepositorioDoOnde } from '@/tarefas/repositorios';

const REPOS: RepositorioDoOnde[] = [
  { repoId: 'infra', projetoId: 'p-infra', papel: 'infra' },
  { repoId: 'api', projetoId: 'p-api', papel: 'backend' },
  { repoId: 'web', projetoId: 'p-web', papel: 'frontend' },
];
const local = (noId: string, projetoId?: string): LocalTarefa => ({ noId, tipo: 'tela', nome: noId, ...(projetoId ? { projetoId } : {}) });

describe('agruparLocaisPorRepositorio', () => {
  it('agrupa na ordem dos repositórios, só os que têm lugar escolhido', () => {
    const locais = [local('tela:carrinho', 'p-web'), local('rota:cupom', 'p-api'), local('tela:home', 'p-web'), local('solto')];
    const grupos = agruparLocaisPorRepositorio(locais, REPOS);
    expect(grupos.map((g) => [g.repoId, g.locais.map((l) => l.noId)])).toEqual([
      ['api', ['rota:cupom']],
      ['web', ['tela:carrinho', 'tela:home']],
    ]);
  });

  it('sugere os repositórios dos lugares, ou todos sem lugar', () => {
    expect(repositoriosSugeridos([local('a', 'p-web'), local('b', 'p-api')], REPOS)).toEqual(['api', 'web']);
    expect(repositoriosSugeridos([], REPOS)).toEqual(['infra', 'api', 'web']);
  });

  it('o mesmo nó em dois repositórios são dois lugares', () => {
    const um = alternarLocal([], local('src/app.ts', 'p-api'));
    expect(alternarLocal(um, local('src/app.ts', 'p-web'))).toHaveLength(2);
  });

  it('move na lista e para nas pontas', () => {
    expect(moverNaLista(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b']);
    expect(moverNaLista(['a', 'b'], 'a', -1)).toEqual(['a', 'b']);
  });
});

const git = (repoId: string, extra: Partial<GitTarefa> = {}): GitTarefa => ({
  repoId,
  branch: 'bayeux/t-001',
  base: 'main',
  worktree: `/wt/${repoId}`,
  repo: `org/${repoId}`,
  pr: null,
  sha: null,
  ci: null,
  erroPublicacao: null,
  semMudancas: false,
  criadoEm: '2026-12-15T00:00:00.000Z',
  ...extra,
});

describe('git da tarefa de workspace', () => {
  it('o evento com repoId troca só o bloco daquele repositório', () => {
    const antes = { git: null, repositorios: [git('api'), git('web')] };
    const depois = aplicarGitDaTarefa(antes, git('web', { erroPublicacao: 'push recusado' }));
    expect(depois.repositorios.map((r) => r.erroPublicacao)).toEqual([null, 'push recusado']);
    expect(aplicarGitDaTarefa(antes, git('novo')).repositorios.map((r) => r.repoId)).toEqual(['api', 'web', 'novo']);
    expect(aplicarGitDaTarefa(antes, git('')).git?.repoId).toBe('');
  });

  it('diz qual repositório quebrou o CI e quando só sobrou worktree sem mudanças', () => {
    const ci = { estado: 'falhou' as const, checks: [], verificadoEm: null, resumo: null };
    expect(repositoriosComCiFalho([git('api'), git('web', { ci })])).toEqual(['web']);
    expect(soSemMudancasComWorktree([git('api', { semMudancas: true }), git('web', { semMudancas: true, worktree: null })])).toBe(true);
    expect(soSemMudancasComWorktree([git('api', { semMudancas: true }), git('web')])).toBe(false);
  });
});

describe('podeAprovar', () => {
  it('com envio ao GitHub, só depois que a prévia carregou; sem envio, direto', () => {
    expect(podeAprovar(true, { dados: null, erro: null })).toBe(false);
    expect(podeAprovar(true, { dados: null, erro: 'falhou' })).toBe(false);
    expect(podeAprovar(true, { dados: { previa: null, repositorios: [] }, erro: null })).toBe(true);
    expect(podeAprovar(false, { dados: null, erro: 'falhou' })).toBe(true);
  });
});

describe('aoAprovarPorRepositorio', () => {
  const previa = (repoId: string, semMudancas = false): PreviaPublicacao => ({
    repoId,
    semMudancas,
    branch: 'bayeux/t-001',
    base: 'main',
    repo: `org/${repoId}`,
    tituloCommit: `fix: ${repoId}`,
    corpoCommit: '',
    tituloPr: `T-001 ${repoId}`,
    corpoPr: '# PR',
    prExistente: null,
    avisos: [],
  });

  it('repositório sem mudanças que vão para o PR leva os avisos dele (ex.: .bayeux/ fora do PR)', () => {
    const aviso = 'Mudanças em .bayeux/ não vão para o PR.';
    const linhas = aoAprovarPorRepositorio([git('api')], [{ ...previa('api', true), avisos: [aviso] }]);
    expect(linhas).toEqual([{ repoId: 'api', tipo: 'sem-mudancas', avisos: [aviso] }]);
  });

  it('um bloco por repositório com mudanças; os outros dizem que nada será enviado', () => {
    const linhas = aoAprovarPorRepositorio([git('api'), git('web'), git('infra')], [previa('api'), previa('web', true)]);
    expect(linhas.map((l) => [l.repoId, l.tipo])).toEqual([
      ['api', 'enviar'],
      ['web', 'sem-mudancas'],
      ['infra', 'sem-worktree'],
    ]);
    expect(linhas[0]!.tipo === 'enviar' && linhas[0]!.previa.tituloPr).toBe('T-001 api');
  });
});

const item = (id: string, extra: Partial<ItemImportacao> = {}): ItemImportacao => ({
  id,
  tipo: 'skill',
  nome: id,
  origem: `/home/u/.claude/skills/${id}`,
  arquivos: ['SKILL.md'],
  sugestao: 'workspace',
  motivo: '',
  caminhosFixos: [],
  criaBranchOuWorktree: [],
  achadosInjecao: [],
  jaExiste: false,
  pulados: [],
  ...extra,
});

describe('resumoDaImportacao', () => {
  const analise: AnaliseImportacao = {
    itens: [
      item('wave-entregar', { caminhosFixos: [{ arquivo: 'SKILL.md', linha: 3, trecho: '/Users/x/wave' }] }),
      item('graphify', { sugestao: 'biblioteca' }),
      item('landing-page-qa', { sugestao: 'ignorar' }),
      item('suspeita', { achadosInjecao: [{ arquivo: 'SKILL.md', linha: 1, regra: 'ignore', trecho: 'ignore previous' }] }),
      item('CLAUDE.md', { tipo: 'regras', sugestao: 'biblioteca' }),
    ],
    avisos: [],
  };

  it('importa o que tem destino; achado de injeção espera o "Li e quero importar mesmo assim"', () => {
    const escolhas = escolhasIniciais(analise);
    expect(escolhas['CLAUDE.md']!.destino).toBe('ignorar');
    const r = resumoDaImportacao(analise, escolhas, true);
    expect(r.itens).toEqual([
      { id: 'wave-entregar', destino: 'workspace', corrigirCaminhos: true },
      { id: 'graphify', destino: 'biblioteca', corrigirCaminhos: false },
    ]);
    expect(r.aConfirmar).toEqual(['suspeita']);
    expect(r.confirmarAchados).toEqual([]);
    expect(r.rotulo).toBe('Importar 2 itens');
    expect(r.comCaminhosFixos).toBe(1);

    const confirmado = resumoDaImportacao(analise, { ...escolhas, suspeita: { destino: 'workspace', liOsAchados: true } }, false);
    expect(confirmado.itens.map((i) => i.id)).toContain('suspeita');
    expect(confirmado.confirmarAchados).toEqual(['suspeita']);
    expect(confirmado.itens.every((i) => !i.corrigirCaminhos)).toBe(true);
  });

  it('explica os ignorados pelo nome e pede nova análise quando a análise venceu', () => {
    const r = explicarIgnorados(
      { ignorados: [{ id: 'graphify', motivo: 'Item fora da última análise: analise a pasta de novo.' }, { id: 'x', motivo: 'Já existe.' }] },
      analise,
    );
    expect(r[0]!.nome).toBe('graphify');
    expect(r[0]!.motivo).toContain('faça a análise de novo');
    expect(r[1]).toEqual({ nome: 'x', motivo: 'Já existe.' });
  });
});
