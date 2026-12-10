import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Gera um monorepo sintético (API NestJS + web Next.js) com cerca de `alvo` arquivos,
 * com imports, rotas, entidades, componentes e chamadas HTTP entre eles.
 */
export async function gerarProjetoSintetico(raiz: string, alvo = 2000): Promise<number> {
  const arquivos = new Map<string, string>();
  const modulos = Math.round(alvo / 10); // 6 arquivos por módulo Nest + 4 por área do web
  arquivos.set('package.json', JSON.stringify({ name: 'sintetico', private: true, devDependencies: { typescript: '5' } }, null, 2));
  arquivos.set(
    'apps/api/package.json',
    JSON.stringify({ name: 'api', dependencies: { '@nestjs/common': '11', '@nestjs/core': '11', typeorm: '0.3', stripe: '17' } }, null, 2),
  );
  arquivos.set('apps/api/tsconfig.json', '{ "compilerOptions": { "baseUrl": "./" } }');
  arquivos.set('apps/web/package.json', JSON.stringify({ name: 'web', dependencies: { next: '16', react: '19' } }, null, 2));
  arquivos.set('apps/web/tsconfig.json', '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }');
  arquivos.set('apps/web/next.config.mjs', 'export default {};');
  arquivos.set('apps/api/src/main.ts', "import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module';\nasync function iniciar() { const app = await NestFactory.create(AppModule); app.setGlobalPrefix('api'); }\nvoid iniciar();\n");

  const nomesModulos: string[] = [];
  for (let i = 0; i < modulos; i++) {
    const n = `recurso${i}`;
    const N = `Recurso${i}`;
    nomesModulos.push(N);
    const base = `apps/api/src/${n}`;
    const corpo = Array.from({ length: 30 }, (_, k) => `  metodo${k}(valor: number) {\n    return valor * ${k};\n  }`).join('\n');
    arquivos.set(`${base}/${n}.module.ts`, `import { Module } from '@nestjs/common';\nimport { ${N}Controller } from './${n}.controller';\nimport { ${N}Service } from './${n}.service';\n${i > 0 ? `import { Recurso${i - 1}Module } from '../recurso${i - 1}/recurso${i - 1}.module';\n` : ''}\n@Module({ imports: [${i > 0 ? `Recurso${i - 1}Module` : ''}], controllers: [${N}Controller], providers: [${N}Service] })\nexport class ${N}Module {}\n`);
    arquivos.set(`${base}/${n}.controller.ts`, `import { Body, Controller, Get, Param, Post } from '@nestjs/common';\nimport { ${N}Service } from './${n}.service';\n\n@Controller('${n}')\nexport class ${N}Controller {\n  constructor(private readonly s: ${N}Service) {}\n\n  @Get()\n  listar() { return this.s.listar(); }\n\n  @Get(':id')\n  obter(@Param('id') id: string) { return this.s.obter(id); }\n\n  @Post()\n  criar(@Body() dto: unknown) { return this.s.criar(dto); }\n}\n`);
    arquivos.set(`${base}/${n}.service.ts`, `import { Injectable } from '@nestjs/common';\nimport { InjectRepository } from '@nestjs/typeorm';\nimport { Repository } from 'typeorm';\nimport { ${N} } from './${n}.entity';\n${i % 10 === 0 ? "import Stripe from 'stripe';\n" : ''}\n@Injectable()\nexport class ${N}Service {\n  constructor(@InjectRepository(${N}) private readonly repo: Repository<${N}>) {}\n  listar() { return this.repo.find(); }\n  obter(id: string) { return this.repo.findOneBy({ id }); }\n  criar(dto: unknown) { return this.repo.save(dto as ${N}); }\n${corpo}\n}\n`);
    arquivos.set(`${base}/${n}.entity.ts`, `import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';\n\n@Entity()\nexport class ${N} {\n  @PrimaryGeneratedColumn('uuid') id!: string;\n  @Column() nome!: string;\n}\n`);
    arquivos.set(`${base}/dto/criar-${n}.dto.ts`, `export class Criar${N}Dto {\n  nome!: string;\n}\n`);
    arquivos.set(`${base}/dto/atualizar-${n}.dto.ts`, `import { Criar${N}Dto } from './criar-${n}.dto';\nexport class Atualizar${N}Dto extends Criar${N}Dto {}\n`);

    const web = 'apps/web/src';
    arquivos.set(`${web}/app/${n}/page.tsx`, `import { Lista${N} } from '@/components/${n}/Lista${N}';\n\nexport default function Pagina${N}() {\n  return <Lista${N} />;\n}\n`);
    arquivos.set(`${web}/app/${n}/[id]/page.tsx`, `import { Detalhe${N} } from '@/components/${n}/Detalhe${N}';\n\nexport default async function Pagina${N}Detalhe({ params }: { params: Promise<{ id: string }> }) {\n  const { id } = await params;\n  const dado = await fetch(\`/api/${n}/\${id}\`).then((r) => r.json());\n  return <Detalhe${N} dado={dado} />;\n}\n`);
    arquivos.set(`${web}/components/${n}/Lista${N}.tsx`, `import { formatar } from '@/lib/formatar';\n${i > 0 ? `import { Lista${nomesModulos[i - 1]} } from '@/components/recurso${i - 1}/Lista${nomesModulos[i - 1]}';\n` : ''}\nexport function Lista${N}() {\n  return <ul>{formatar('${n}')}${i > 0 ? `<Lista${nomesModulos[i - 1]} />` : ''}</ul>;\n}\n`);
    arquivos.set(`${web}/components/${n}/Detalhe${N}.tsx`, `export function Detalhe${N}({ dado }: { dado: { nome: string } }) {\n  return <article>{dado.nome}</article>;\n}\n`);
  }
  arquivos.set('apps/api/src/app.module.ts', `import { Module } from '@nestjs/common';\n${nomesModulos.map((N, i) => `import { ${N}Module } from './recurso${i}/recurso${i}.module';`).join('\n')}\n\n@Module({ imports: [${nomesModulos.map((N) => `${N}Module`).join(', ')}] })\nexport class AppModule {}\n`);
  arquivos.set('apps/web/src/app/layout.tsx', 'export default function Layout({ children }: { children: React.ReactNode }) {\n  return <html><body>{children}</body></html>;\n}\n');
  arquivos.set('apps/web/src/app/page.tsx', 'export default function Inicio() {\n  return <h1>Início</h1>;\n}\n');
  arquivos.set('apps/web/src/lib/formatar.ts', 'export function formatar(texto: string): string {\n  return texto.toUpperCase();\n}\n');

  for (const [caminho, conteudo] of arquivos) {
    await mkdir(dirname(join(raiz, caminho)), { recursive: true });
    await writeFile(join(raiz, caminho), conteudo);
  }
  return arquivos.size;
}
