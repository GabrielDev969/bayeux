import { describe, expect, it } from 'vitest';
import { analisar } from '../src/analise.js';
import { lerJsonc } from '../src/jsonc.js';
import { lerModelosPrisma } from '../src/prisma.js';

describe('análise com tree-sitter', () => {
  it('extrai imports, inclusive só de tipo, require e import dinâmico', async () => {
    const fatos = await analisar(
      'a.ts',
      `import type { A } from './a';\nimport B, { C as D } from '@/b';\nimport * as E from 'e';\nconst f = require('f');\nconst g = import('g');\nexport * from './h';`,
    );
    expect(fatos.imports).toEqual([
      { especificador: './a', nomes: ['A'], linha: 1, soTipo: true },
      { especificador: '@/b', nomes: ['B', 'D'], linha: 2, soTipo: false },
      { especificador: 'e', nomes: ['E'], linha: 3, soTipo: false },
      { especificador: 'f', nomes: [], linha: 4, soTipo: false },
      { especificador: 'g', nomes: [], linha: 5, soTipo: false },
    ]);
    expect(fatos.reexports.map((r) => r.especificador)).toEqual(['./h']);
  });

  it('lê classes com decorators, métodos e argumentos', async () => {
    const fatos = await analisar(
      'c.ts',
      `@Module({ imports: [A, B.forRoot()], providers: [S] })\nexport class M {}\n\n@Controller('x')\nexport class C {\n  @Get(':id')\n  @HttpCode(200)\n  obter() {}\n}`,
    );
    const [m, c] = fatos.classes;
    expect(m).toMatchObject({ nome: 'M', exportada: true, linhas: [1, 2] });
    expect(m!.decorators[0]).toMatchObject({ nome: 'Module', listas: { imports: ['A'], providers: ['S'] } });
    expect(c!.decorators[0]).toMatchObject({ nome: 'Controller', textos: ['x'] });
    expect(c!.metodos[0]).toMatchObject({ nome: 'obter', linhas: [6, 8] });
    expect(c!.metodos[0]!.decorators.map((d) => d.nome)).toEqual(['Get', 'HttpCode']);
  });

  it('reconhece componentes, funções e JSX usado', async () => {
    const fatos = await analisar(
      'p.tsx',
      `export default function Pagina() { return <Card.Corpo><Item/></Card.Corpo>; }\nexport const Lista = () => <ul/>;\nexport async function GET() {}\nfunction ajudar() {}`,
    );
    const tipos = Object.fromEntries(fatos.declaracoes.map((d) => [d.nome, d.tipo]));
    expect(tipos).toEqual({ Pagina: 'componente', Lista: 'componente', GET: 'funcao', ajudar: 'funcao' });
    expect(fatos.jsx.map((j) => j.nome)).toEqual(['Card', 'Item']);
    expect(fatos.exportados).toEqual(expect.arrayContaining(['Pagina', 'default', 'Lista', 'GET']));
  });

  it('acha chamadas HTTP, entidades, workers e o prefixo global', async () => {
    const fatos = await analisar(
      's.ts',
      [
        `fetch('/api/x', { method: 'post' });`,
        'axios.get(`/api/y/${id}?a=1`);',
        `class S { constructor(@InjectRepository(Usuario) private r: Repository<Usuario>) {} }`,
        `this.prisma.pedido.findMany();`,
        `new Worker('emails', async () => {});`,
        `app.setGlobalPrefix('api');`,
      ].join('\n'),
    );
    expect(fatos.chamadasUrl).toEqual([
      { url: '/api/x', metodo: 'POST', linha: 1 },
      { url: '/api/y/:p?a=1', metodo: 'GET', linha: 2 },
    ]);
    expect(fatos.entidades.map((e) => e.nome).sort()).toEqual(['Usuario', 'Usuario', 'pedido']);
    expect(fatos.workers).toEqual([{ nome: 'emails', linha: 5, ate: 5 }]);
    expect(fatos.prefixoGlobal).toBe('api');
  });

  it('reconhece clientes HTTP do próprio projeto (wrappers) com caminho literal', async () => {
    const fatos = await analisar(
      'acoes.ts',
      [
        `await apiRequest('/tarefas', tarefaSchema, { method: 'POST', body });`,
        'await apiMutate(`/tarefas/${id}`, { method: "delete" });',
        `const lista = await query('/tarefas');`,
        `http.request('/saude');`,
        `router.push('/hoje');`,
        `redirect('/login');`,
        'apiRequest(`${API_URL}/x`);',
      ].join('\n'),
    );
    expect(fatos.chamadasUrl).toEqual([
      { url: '/tarefas', metodo: 'POST', linha: 1 },
      { url: '/tarefas/:p', metodo: 'DELETE', linha: 2 },
      { url: '/tarefas', metodo: undefined, linha: 3 },
      { url: '/saude', metodo: undefined, linha: 4 },
    ]);
  });

  it('entende JavaScript com JSX', async () => {
    const fatos = await analisar('h.js', `export default function Home() { return <Layout/>; }`);
    expect(fatos.declaracoes[0]).toMatchObject({ nome: 'Home', tipo: 'componente' });
  });
});

describe('leitores auxiliares', () => {
  it('lê os modelos do schema.prisma com as linhas', () => {
    expect(lerModelosPrisma('model A {\n  id Int\n}\n\n// model X {\nview B {\n}\n')).toEqual([
      { nome: 'A', linhas: [1, 3] },
      { nome: 'B', linhas: [6, 7] },
    ]);
  });

  it('lê JSON com comentários e vírgulas finais sem estragar URLs', () => {
    expect(lerJsonc('{\n // c\n "$schema": "https://x.dev/a", /* b */ "a": [1,],\n}')).toEqual({ $schema: 'https://x.dev/a', a: [1] });
  });
});
