import type { Aresta } from '@bayeux/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { indexar, type ResultadoIndexacao } from '../src/index.js';
import { copiarExemplo } from './ajudantes.js';

const resumo = (a: Aresta) => `${a.origem} -${a.tipo}-> ${a.destino}`;

async function indexarExemplo(nome: 'nest-loja' | 'next-loja') {
  const { raiz, limpar } = await copiarExemplo(nome);
  const r = await indexar(raiz, { hoje: () => '2026-12-10' });
  return { r, limpar };
}

describe('heurísticas NestJS (nest-loja)', () => {
  let r: ResultadoIndexacao;
  let limpar: () => Promise<void>;
  beforeAll(async () => ({ r, limpar } = await indexarExemplo('nest-loja')));
  afterAll(() => limpar());

  const no = (id: string) => r.nos.find((n) => n.id === id);
  const arestas = () => r.arestas.map(resumo);

  it('@Module vira módulo dono da pasta e das subpastas', () => {
    expect(no('modulo-usuarios')?.arquivos.map((a) => a.caminho)).toEqual([
      'src/usuarios/dto/criar-usuario.dto.ts',
      'src/usuarios/usuario.entity.ts',
      'src/usuarios/usuarios.controller.ts',
      'src/usuarios/usuarios.module.ts',
      'src/usuarios/usuarios.service.ts',
    ]);
  });

  it('o módulo da raiz do código fica só com os arquivos da própria pasta', () => {
    expect(no('modulo-app')?.arquivos.map((a) => a.caminho)).toEqual(['src/app.module.ts', 'src/main.ts']);
    expect(no('modulo-comum')?.nome).toBe('src/comum');
  });

  it('cada método HTTP de @Controller vira rota de API com prefixo global e linhas', () => {
    expect(no('rota-api-get-api-usuarios-id')).toMatchObject({
      nome: 'GET /api/usuarios/:id',
      arquivos: [{ caminho: 'src/usuarios/usuarios.controller.ts', linhas: [14, 17] }],
    });
    expect(r.nos.filter((n) => n.tipo === 'rota-api').map((n) => n.nome).sort()).toEqual([
      'GET /api/usuarios',
      'GET /api/usuarios/:id',
      'POST /api/pagamentos',
      'POST /api/usuarios',
    ]);
    expect(arestas()).toContain('rota-api-post-api-pagamentos -pertence-a-> modulo-pagamentos');
  });

  it('@Entity e models do Prisma viram entidades; repositórios e prisma.x viram "persiste em"', () => {
    expect(no('entidade-usuario')?.arquivos).toEqual([{ caminho: 'src/usuarios/usuario.entity.ts', linhas: [3, 10] }]);
    expect(no('entidade-pedido')?.arquivos).toEqual([{ caminho: 'prisma/schema.prisma', linhas: [6, 11] }]);
    expect(no('entidade-cliente')).toBeDefined();
    expect(arestas()).toEqual(
      expect.arrayContaining([
        'modulo-usuarios -persiste-em-> entidade-usuario',
        'modulo-pagamentos -persiste-em-> entidade-pedido',
      ]),
    );
  });

  it('imports do @Module viram "depende de"; aliases do tsconfig são resolvidos', () => {
    expect(arestas()).toEqual(
      expect.arrayContaining([
        'modulo-app -depende-de-> modulo-usuarios',
        'modulo-app -depende-de-> modulo-pagamentos',
        'modulo-pagamentos -depende-de-> modulo-usuarios',
        'modulo-comum -importa-> entidade-usuario',
      ]),
    );
  });

  it('SDKs conhecidos viram serviço externo apontando para o package.json', () => {
    expect(no('servico-externo-stripe')).toMatchObject({ nome: 'Stripe', arquivos: [{ caminho: 'package.json', linhas: [10, 10] }] });
    expect(arestas()).toContain('modulo-pagamentos -chama-> servico-externo-stripe');
  });

  it('@Processor e @Cron viram jobs; configurações viram nós', () => {
    expect(no('job-fila-pagamentos')?.nome).toBe('Fila pagamentos');
    expect(no('job-limpeza-service-limpar')?.arquivos).toEqual([{ caminho: 'src/tarefas/limpeza.service.ts', linhas: [6, 9] }]);
    expect(r.nos.filter((n) => n.tipo === 'configuracao').map((n) => n.nome)).toEqual(['nest-cli.json', 'tsconfig.json']);
  });

  it('toda aresta tem evidência num arquivo e linha reais', () => {
    for (const a of r.arestas) {
      expect(a.evidencia.linha).toBeGreaterThan(0);
      expect(r.cache.arquivos.has(a.evidencia.arquivo)).toBe(true);
    }
  });
});

describe('heurísticas Next.js (next-loja)', () => {
  let r: ResultadoIndexacao;
  let limpar: () => Promise<void>;
  beforeAll(async () => ({ r, limpar } = await indexarExemplo('next-loja')));
  afterAll(() => limpar());

  const no = (id: string) => r.nos.find((n) => n.id === id);
  const arestas = () => r.arestas.map(resumo);

  it('páginas do App Router e do Pages Router viram telas, sem grupos na rota', () => {
    expect(r.nos.filter((n) => n.tipo === 'tela').map((n) => `${n.id} ${n.nome}`)).toEqual([
      'tela-checkout /checkout',
      'tela-inicio /',
      'tela-produtos-id /produtos/[id]',
      'tela-sobre /sobre',
    ]);
  });

  it('layout e arquivos ao lado da página entram na tela', () => {
    expect(no('tela-inicio')?.arquivos.map((a) => a.caminho)).toEqual(['src/app/layout.tsx', 'src/app/page.tsx']);
    expect(no('tela-checkout')?.arquivos.map((a) => a.caminho)).toContain('src/app/(loja)/checkout/BotaoPagar.tsx');
  });

  it('route.ts vira uma rota por método exportado; pages/api vira rota ANY', () => {
    expect(no('rota-api-post-api-pagamentos')).toMatchObject({
      nome: 'POST /api/pagamentos',
      arquivos: [{ caminho: 'src/app/api/pagamentos/route.ts', linhas: [6, 10] }],
    });
    expect(no('rota-api-get-api-produtos-id')?.nome).toBe('GET /api/produtos/[id]');
    expect(no('rota-api-any-api-legado')?.nome).toBe('ANY /api/legado');
  });

  it('fetch casa com a rota de API (inclusive segmentos dinâmicos)', () => {
    expect(arestas()).toEqual(
      expect.arrayContaining([
        'tela-checkout -chama-> rota-api-post-api-pagamentos',
        'tela-produtos-id -chama-> rota-api-get-api-produtos-id',
      ]),
    );
  });

  it('componentes usados em JSX viram "renderiza"; pastas privadas viram módulo', () => {
    expect(arestas()).toEqual(
      expect.arrayContaining([
        'tela-inicio -renderiza-> modulo-components-produtos',
        'tela-checkout -renderiza-> modulo-components-checkout',
        'modulo-components-checkout -importa-> modulo-lib',
        'rota-api-post-api-pagamentos -chama-> servico-externo-stripe',
      ]),
    );
    expect(no('modulo-app-privado')?.arquivos.map((a) => a.caminho)).toEqual(['src/app/_privado/util.ts']);
  });

  it('pasta workers/ vira job', () => {
    expect(no('job-workers')?.arquivos.map((a) => a.caminho)).toEqual(['src/workers/emails.ts']);
  });
});

describe('chamadas do front para a API com URL base (monorepo Next + Nest)', () => {
  let r: ResultadoIndexacao;
  let raiz: string;
  beforeAll(async () => {
    const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join, dirname } = await import('node:path');
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-mono-'));
    const arquivos: Record<string, string> = {
      'backend/package.json': JSON.stringify({ dependencies: { '@nestjs/core': '11.0.0' } }),
      'backend/src/main.ts': `import { NestFactory } from '@nestjs/core';\nconst app = await NestFactory.create(AppModule);\napp.setGlobalPrefix('api');\n`,
      'backend/src/tarefas/tarefas.controller.ts': `import { Controller, Get, Post } from '@nestjs/common';\n@Controller('tarefas')\nexport class TarefasController {\n  @Get()\n  listar() {}\n  @Post()\n  criar() {}\n}\n`,
      'backend/src/externo/pluggy.client.ts': `export class PluggyClient {\n  get(path: string) { return fetch(path); }\n  contas() { return this.get('/tarefas'); }\n}\n`,
      'frontend/package.json': JSON.stringify({ dependencies: { next: '16.0.0' } }),
      'frontend/src/lib/api.ts': `const API_URL = process.env.API_URL ?? 'http://localhost:8001/api';\nexport async function apiRequest(path: string, opcoes: RequestInit = {}) {\n  return fetch(\`\${API_URL}\${path}\`, opcoes);\n}\n`,
      'frontend/src/app/tarefas/page.tsx': `import { apiRequest } from '../../lib/api';\nexport default async function Tarefas() {\n  await apiRequest('/tarefas');\n  return null;\n}\n`,
      'frontend/src/app/tarefas/actions.ts': `import { apiRequest } from '../../lib/api';\nexport async function criar() {\n  await apiRequest('/tarefas', { method: 'POST' });\n}\n`,
    };
    for (const [caminho, conteudo] of Object.entries(arquivos)) {
      await mkdir(dirname(join(raiz, caminho)), { recursive: true });
      await writeFile(join(raiz, caminho), conteudo);
    }
    r = await indexar(raiz, { destinoNotas: false, hoje: () => '2026-12-10' });
  });
  afterAll(async () => (await import('node:fs/promises')).rm(raiz, { recursive: true, force: true }));

  it('a tela chama as rotas do Nest mesmo sem o prefixo global no caminho, com o método certo', () => {
    // O cliente de API externa dentro do backend (`this.get('/tarefas')`) não conta: é o mesmo pacote do servidor.
    const chama = r.arestas.filter((a) => a.tipo === 'chama').map(resumo);
    expect(chama).toEqual(['tela-tarefas -chama-> rota-api-get-api-tarefas', 'tela-tarefas -chama-> rota-api-post-api-tarefas']);
  });
});
