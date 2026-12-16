import { describe, expect, it } from 'vitest';
import {
  AbrirProjeto,
  CONFIGURACOES_PADRAO,
  ConfiguracoesPatch,
  CriarProjeto,
  Evento,
  FiltroGrafo,
  PASTA_DO_TIPO,
  TIPOS_NO,
  ManifestoBayeux,
  criarManifestoInicial,
  detectarStack,
  razaoContraste,
  versaoPrincipal,
} from '../src/index.js';

describe('ManifestoBayeux', () => {
  it('aceita o exemplo da especificação', () => {
    const exemplo = {
      nome: 'meu-projeto',
      stack: { node: '21', nestjs: '11', next: '15', stripe: '17' },
      biblioteca: {
        padroes: ['arquitetura-hexagonal@1.2.0'],
        agentes: ['revisor-js@2.0.1', 'testador-jest@1.0.0'],
        skills: ['commits-convencionais@1.0.0'],
        docs: ['stripe-node@17', 'nestjs@11'],
      },
      equipe: 'web-js',
    };
    // Manifestos sem `equipes` (antes da v0.7) continuam válidos.
    expect(ManifestoBayeux.parse(exemplo)).toEqual({ ...exemplo, biblioteca: { ...exemplo.biblioteca, equipes: [] } });
  });

  it('preenche biblioteca e stack vazias quando faltam', () => {
    expect(ManifestoBayeux.parse({ nome: 'x' })).toEqual(criarManifestoInicial('x'));
  });

  it('recusa manifesto sem nome', () => {
    expect(ManifestoBayeux.safeParse({ stack: {} }).success).toBe(false);
  });

  it('cria o manifesto inicial com a stack informada', () => {
    expect(criarManifestoInicial('app', { next: '16' })).toEqual({
      nome: 'app',
      stack: { next: '16' },
      biblioteca: { padroes: [], agentes: [], skills: [], docs: [], equipes: [] },
    });
  });
});

describe('schemas da API', () => {
  it('exige caminho ao abrir', () => {
    expect(AbrirProjeto.safeParse({ caminho: '' }).success).toBe(false);
    expect(AbrirProjeto.safeParse({ caminho: '/tmp/x' }).success).toBe(true);
  });

  it('recusa nomes que não servem como pasta', () => {
    for (const nome of ['', '  ', 'a/b', 'a\\b', '..', 'a:b']) {
      expect(CriarProjeto.safeParse({ caminho: '/tmp', nome }).success, nome).toBe(false);
    }
    expect(CriarProjeto.parse({ caminho: '/tmp', nome: '  Meu App ' }).nome).toBe('Meu App');
  });

  it('valida patch de configurações', () => {
    expect(ConfiguracoesPatch.safeParse({ tema: 'escuro' }).success).toBe(true);
    expect(ConfiguracoesPatch.safeParse({ tema: 'roxo' }).success).toBe(false);
    expect(ConfiguracoesPatch.safeParse({ desconhecida: 1 }).success).toBe(false);
    expect(CONFIGURACOES_PADRAO.tema).toBe('sistema');
  });

  it('valida eventos pelo tipo', () => {
    expect(Evento.safeParse({ tipo: 'daemon.status', status: 'pronto', versao: '0.1.0' }).success).toBe(true);
    expect(Evento.safeParse({ tipo: 'projeto.removido', id: 'nao-e-uuid' }).success).toBe(false);
  });
});

describe('detectarStack', () => {
  it('detecta versões principais de um projeto NestJS/Next.js', () => {
    const stack = detectarStack({
      engines: { node: '>=22' },
      dependencies: { next: '^15.2.1', react: '19.0.0', '@nestjs/core': '~11.0.3', stripe: '17.4.0' },
      devDependencies: { typescript: '^5.7.2' },
    });
    expect(stack).toEqual({ node: '22', next: '15', react: '19', nestjs: '11', stripe: '17', typescript: '5' });
  });

  it('reconhece React Router + Vite', () => {
    expect(detectarStack({ dependencies: { 'react-router': '^7.1.0' }, devDependencies: { vite: '6.0.1' } })).toEqual({
      'react-router': '7',
      vite: '6',
    });
    expect(detectarStack({ dependencies: { 'react-router-dom': '6.28.0' } })).toEqual({ 'react-router': '6' });
  });

  it('ignora dependências de workspace, git e entradas inválidas', () => {
    expect(detectarStack({ dependencies: { next: 'workspace:*', react: 'github:fb/react' } })).toEqual({});
    expect(detectarStack(null)).toEqual({});
    expect(detectarStack('texto')).toEqual({});
  });

  it('extrai a versão principal', () => {
    expect(versaoPrincipal('^15.2.1')).toBe('15');
    expect(versaoPrincipal('latest')).toBeNull();
    expect(versaoPrincipal(3)).toBeNull();
  });
});

describe('razaoContraste', () => {
  it('calcula preto sobre branco como 21:1', () => {
    expect(razaoContraste('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(razaoContraste('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
  });
});

describe('Grafo', () => {
  it('lê o filtro de tipos da query string', () => {
    expect(FiltroGrafo.parse({ tipos: 'tela, entidade' })).toEqual({ tipos: ['tela', 'entidade'] });
    expect(FiltroGrafo.parse({})).toEqual({ tipos: undefined });
    expect(FiltroGrafo.safeParse({ tipos: 'tela,arquivo' }).success).toBe(false);
  });

  it('tem uma pasta de notas para cada tipo de nó', () => {
    for (const tipo of TIPOS_NO) expect(PASTA_DO_TIPO[tipo]).toMatch(/^[a-z-]+$/);
    expect(new Set(Object.values(PASTA_DO_TIPO)).size).toBe(TIPOS_NO.length);
  });

  it('valida os eventos do grafo', () => {
    const projetoId = '0b6f1c1e-3f7a-4c1e-9a77-1f2d3c4b5a69';
    expect(
      Evento.safeParse({
        tipo: 'grafo.nos.atualizados',
        projetoId,
        alterados: { criados: [], atualizados: ['tela-checkout'], removidos: [] },
      }).success,
    ).toBe(true);
    expect(Evento.safeParse({ tipo: 'grafo.indexacao.progresso', projetoId, processados: 1 }).success).toBe(false);
  });
});
