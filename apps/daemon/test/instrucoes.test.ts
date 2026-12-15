import {
  Comparacao,
  ConteudoArquivo,
  DadosProjetoMd,
  Evento,
  ListaInstrucoes,
  PreviaAssumir,
  RelatorioGeracao,
  ResultadoSalvar,
} from '@bayeux/core';
import { appendFile, cp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { GrafoService } from '../src/grafo/grafo.service';
import { criarAmbiente, type Ambiente } from './ajudantes';

const EXEMPLOS = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos');

let amb: Ambiente;
let http: ReturnType<typeof request>;
let projetoId: string;
let pasta: string;
let rota: string;

beforeEach(async () => {
  amb = await criarAmbiente({ escutar: true });
  http = request(amb.app.getHttpServer());
  pasta = join(amb.dirProjetos, 'next-loja');
  await cp(join(EXEMPLOS, 'next-loja'), pasta, { recursive: true });
  const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: pasta }).expect(200);
  projetoId = body.projeto.id;
  pasta = body.projeto.caminho;
  rota = `/projetos/${projetoId}/instrucoes`;
});
afterEach(async () => {
  await amb.fechar();
});

describe('API das instruções', () => {
  it('exige token', async () => {
    await http.get(rota).expect(401);
  });

  it('antes de gerar: lista vazia e gerado=false', async () => {
    const { body } = await http.get(rota).set(amb.auth).expect(200);
    expect(ListaInstrucoes.parse(body)).toEqual({ gerado: false, gerarArquivos: true, arquivos: [] });
  });

  it('gera, lista, lê e emite instrucoes.atualizadas', async () => {
    const porta = (amb.app.getHttpServer().address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${porta}/eventos`, [`bayeux.${amb.token}`]);
    const eventos: Evento[] = [];
    ws.on('message', (d) => eventos.push(Evento.parse(JSON.parse(String(d)))));
    await new Promise((ok) => ws.on('open', ok));

    const { body } = await http.post(`${rota}/gerar`).set(amb.auth).send({}).expect(200);
    const relatorio = RelatorioGeracao.parse(body);
    expect(relatorio.criados).toContain('CLAUDE.md');

    const lista = ListaInstrucoes.parse((await http.get(rota).set(amb.auth).expect(200)).body);
    expect(lista.gerado).toBe(true);
    expect(lista.arquivos.find((a) => a.caminho === '.claude/agents/explore.md')).toMatchObject({ papel: 'gerado', estado: 'ok' });
    expect(lista.arquivos.find((a) => a.caminho === '.bayeux/agentes/explore.md')).toMatchObject({ papel: 'fonte', grupo: 'agentes' });

    const arq = ConteudoArquivo.parse((await http.get(`${rota}/arquivo`).query({ caminho: 'AGENTS.md' }).set(amb.auth).expect(200)).body);
    expect(arq.conteudo).toContain('# next-loja');

    await new Promise((r) => setTimeout(r, 100));
    expect(eventos.some((e) => e.tipo === 'instrucoes.atualizadas' && e.caminhos.includes('CLAUDE.md'))).toBe(true);
    ws.close();
  });

  it('recusa caminhos fora da lista', async () => {
    await http.post(`${rota}/gerar`).set(amb.auth).send({}).expect(200);
    await http.get(`${rota}/arquivo`).query({ caminho: '../x' }).set(amb.auth).expect(400);
    await http.get(`${rota}/arquivo`).query({ caminho: 'package.json' }).set(amb.auth).expect(400);
    await http.put(`${rota}/arquivo`).set(amb.auth).send({ caminho: '/etc/passwd', conteudo: 'x' }).expect(400);
    await http.put(`${rota}/arquivo`).set(amb.auth).send({ caminho: 'CLAUDE.md', conteudo: 'x' }).expect(400);
  });

  it('salva fonte e regenera; fonte inválida dá 422', async () => {
    await http.post(`${rota}/gerar`).set(amb.auth).send({}).expect(200);
    await http.put(`${rota}/arquivo`).set(amb.auth).send({ caminho: '.bayeux/agentes/x.md', conteudo: 'sem cabeçalho' }).expect(422);
    const { body } = await http
      .put(`${rota}/arquivo`)
      .set(amb.auth)
      .send({ caminho: '.bayeux/agentes/docs.md', conteudo: '---\npapel: Escreve docs\nferramentas: [leitura, escrita]\n---\nEscreva.\n' })
      .expect(200);
    const resultado = ResultadoSalvar.parse(body);
    expect(resultado.relatorio?.criados).toEqual(['.claude/agents/docs.md']);
    expect(await readFile(join(pasta, '.claude/agents/docs.md'), 'utf8')).toContain('tools: Read, Grep, Glob, Edit, Write');
  });

  it('edição à mão: comparar, trazer para a fonte e descartar', async () => {
    await http.post(`${rota}/gerar`).set(amb.auth).send({}).expect(200);
    await appendFile(join(pasta, 'CLAUDE.md'), '\nUse português.\n');
    await appendFile(join(pasta, '.claudeignore'), 'lixo/\n');

    const lista = ListaInstrucoes.parse((await http.get(rota).set(amb.auth).expect(200)).body);
    expect(lista.arquivos.filter((a) => a.estado === 'editado-a-mao').map((a) => a.caminho)).toEqual(['.claudeignore', 'CLAUDE.md']);

    const cmp = Comparacao.parse((await http.get(`${rota}/comparar`).query({ caminho: 'CLAUDE.md' }).set(amb.auth).expect(200)).body);
    expect(cmp.atual).toContain('Use português.');
    expect(cmp.esperado).not.toContain('Use português.');

    await http.post(`${rota}/trazer-para-fonte`).set(amb.auth).send({ caminho: 'CLAUDE.md' }).expect(200);
    expect(await readFile(join(pasta, '.bayeux/adaptadores/claude-code/CLAUDE.md'), 'utf8')).toContain('Use português.');

    await http.post(`${rota}/gerar`).set(amb.auth).send({ sobrescrever: ['.claudeignore'] }).expect(200);
    expect(await readFile(join(pasta, '.claudeignore'), 'utf8')).not.toContain('lixo/');

    const depois = ListaInstrucoes.parse((await http.get(rota).set(amb.auth).expect(200)).body);
    expect(depois.arquivos.filter((a) => a.estado !== 'ok')).toEqual([]);
    await http.post(`${rota}/trazer-para-fonte`).set(amb.auth).send({ caminho: '.claude/hooks/bayeux-arquivo-alterado.mjs' }).expect(400);
  });

  it('assumir: arquivo de fora fica de-fora até a ação explícita', async () => {
    await http.post(`${rota}/gerar`).set(amb.auth).send({}).expect(200);
    await mkdir(join(pasta, '.claude/rules'), { recursive: true });
    await writeFile(join(pasta, '.claude/rules/estilo.md'), '# Estilo\n');
    const r = RelatorioGeracao.parse((await http.post(`${rota}/gerar`).set(amb.auth).send({}).expect(200)).body);
    expect(r.preservados).toContain('.claude/rules/estilo.md');
    const lista = ListaInstrucoes.parse((await http.get(rota).set(amb.auth).expect(200)).body);
    expect(lista.arquivos.find((a) => a.caminho === '.claude/rules/estilo.md')?.estado).toBe('de-fora');
    await http.post(`${rota}/assumir`).set(amb.auth).send({ caminho: '.claude/agents/explore.md' }).expect(400);
    const previa = PreviaAssumir.parse((await http.get(`${rota}/assumir/previa`).query({ caminho: '.claude/rules/estilo.md' }).set(amb.auth).expect(200)).body);
    expect(previa).toMatchObject({ atual: '# Estilo\n', caminhoGerado: '.claude/rules/estilo.md' });
    expect(await readFile(join(pasta, '.claude/rules/estilo.md'), 'utf8')).toBe('# Estilo\n');
    const a = RelatorioGeracao.parse((await http.post(`${rota}/assumir`).set(amb.auth).send({ caminho: '.claude/rules/estilo.md' }).expect(200)).body);
    expect(a.importados).toContainEqual({ de: '.claude/rules/estilo.md', para: '.bayeux/regras/estilo.md' });
    const depois = ListaInstrucoes.parse((await http.get(rota).set(amb.auth).expect(200)).body);
    expect(depois.arquivos.find((x) => x.caminho === '.claude/rules/estilo.md')?.estado).toBe('ok');
  });

  it('formulário do projeto.md', async () => {
    await http.post(`${rota}/gerar`).set(amb.auth).send({}).expect(200);
    const form = { oQueE: 'Loja de exemplo.', objetivo: 'Testar o Bayeux.', publico: 'Devs.' };
    const { body } = await http.put(`${rota}/projeto`).set(amb.auth).send(form).expect(200);
    expect(DadosProjetoMd.parse(body)).toEqual({ ...form, stack: expect.objectContaining({ next: expect.any(String) }) });
    expect((await http.get(`${rota}/projeto`).set(amb.auth).expect(200)).body).toMatchObject(form);
  });

  it('projeto inexistente dá 404', async () => {
    await http.post('/projetos/00000000-0000-4000-8000-000000000000/instrucoes/gerar').set(amb.auth).send({}).expect(404);
  });
});

describe('POST /grafo/arquivos-alterados (hook do Claude Code)', () => {
  it('marca o nó do arquivo editado como desatualizado e reindexa', async () => {
    const grafo = amb.app.get(GrafoService);
    await http.post(`/projetos/${projetoId}/grafo/indexar`).set(amb.auth).send({}).expect(202);
    await grafo.aguardar(projetoId);

    const porta = (amb.app.getHttpServer().address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${porta}/eventos`, [`bayeux.${amb.token}`]);
    const eventos: Evento[] = [];
    ws.on('message', (d) => eventos.push(Evento.parse(JSON.parse(String(d)))));
    await new Promise((ok) => ws.on('open', ok));

    const arquivo = join(await realpath(pasta), 'src/app/(loja)/checkout/page.tsx');
    await appendFile(arquivo, '\n// mudou\n');
    const { body } = await http.post('/grafo/arquivos-alterados').set(amb.auth).send({ caminhos: [arquivo, '/fora/de/tudo.ts'] }).expect(202);
    expect(body).toEqual({ projetos: 1 });

    const inicio = Date.now();
    while (!eventos.some((e) => e.tipo === 'grafo.nos.desatualizados') && Date.now() - inicio < 5000) await new Promise((r) => setTimeout(r, 25));
    const evento = eventos.find((e) => e.tipo === 'grafo.nos.desatualizados');
    expect(evento && 'ids' in evento ? evento.ids : []).toContain('tela-checkout');
    ws.close();
  });

  it('valida o corpo e exige token', async () => {
    await http.post('/grafo/arquivos-alterados').send({ caminhos: ['/x'] }).expect(401);
    await http.post('/grafo/arquivos-alterados').set(amb.auth).send({ caminhos: [] }).expect(400);
  });
});
