import { ProjetoDetalhe } from '@bayeux/core';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { criarAmbiente, type Ambiente } from './ajudantes';

let amb: Ambiente;
const http = () => request(amb.app.getHttpServer());

beforeEach(async () => {
  amb = await criarAmbiente();
});
afterEach(async () => {
  await amb.fechar();
});

async function novaPasta(nome: string, packageJson?: object): Promise<string> {
  const pasta = join(amb.dirProjetos, nome);
  await mkdir(pasta, { recursive: true });
  if (packageJson) await writeFile(join(pasta, 'package.json'), JSON.stringify(packageJson));
  return pasta;
}

describe('autenticação', () => {
  it('recusa requisições sem token', async () => {
    const res = await http().get('/projetos');
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ statusCode: 401, mensagem: 'Token ausente ou inválido.' });
  });

  it('recusa token errado e esquema diferente de Bearer', async () => {
    expect((await http().get('/saude').set('Authorization', 'Bearer errado')).status).toBe(401);
    expect((await http().get('/saude').set('Authorization', `Basic ${amb.token}`)).status).toBe(401);
  });

  it('responde /saude com versão e status', async () => {
    const res = await http().get('/saude').set(amb.auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ versao: '0.12.0', status: 'pronto' });
  });

  it('libera CORS só para as origens configuradas', async () => {
    const ok = await http().options('/projetos').set('Origin', 'app://bayeux').set('Access-Control-Request-Method', 'GET');
    expect(ok.headers['access-control-allow-origin']).toBe('app://bayeux');
    const fora = await http().options('/projetos').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'GET');
    expect(fora.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('POST /projetos/abrir', () => {
  it('cria .bayeux/bayeux.json com a stack detectada e registra o projeto', async () => {
    const pasta = await novaPasta('loja', { dependencies: { next: '^16.1.0', '@nestjs/core': '^12.0.0' } });
    const res = await http().post('/projetos/abrir').set(amb.auth).send({ caminho: pasta });

    expect(res.status).toBe(200);
    const detalhe = ProjetoDetalhe.parse(res.body);
    expect(detalhe.projeto).toMatchObject({ nome: 'loja', stack: { next: '16', nestjs: '12' } });

    const manifesto = JSON.parse(await readFile(join(pasta, '.bayeux', 'bayeux.json'), 'utf8'));
    expect(manifesto).toEqual({
      nome: 'loja',
      stack: { next: '16', nestjs: '12' },
      biblioteca: { padroes: [], agentes: [], skills: [], docs: [], equipes: [] },
    });

    const lista = await http().get('/projetos').set(amb.auth);
    expect(lista.body).toHaveLength(1);
    expect(lista.body[0].id).toBe(detalhe.projeto.id);
  });

  it('não sobrescreve um manifesto existente', async () => {
    const pasta = await novaPasta('existente');
    await mkdir(join(pasta, '.bayeux'));
    const original = { nome: 'Nome Personalizado', stack: { node: '24' }, biblioteca: { padroes: [], agentes: ['revisor-js@2.0.1'], skills: [], docs: [] }, equipe: 'web-js' };
    await writeFile(join(pasta, '.bayeux', 'bayeux.json'), JSON.stringify(original));

    const res = await http().post('/projetos/abrir').set(amb.auth).send({ caminho: pasta });
    expect(res.status).toBe(200);
    expect(res.body.projeto.nome).toBe('Nome Personalizado');
    // A resposta preenche `equipes` (v0.7); o arquivo fica como estava.
    expect(res.body.manifesto).toEqual({ ...original, biblioteca: { ...original.biblioteca, equipes: [] } });
    expect(JSON.parse(await readFile(join(pasta, '.bayeux', 'bayeux.json'), 'utf8'))).toEqual(original);
  });

  it('reabrir a mesma pasta não duplica e atualiza a última abertura', async () => {
    const pasta = await novaPasta('repetida');
    const primeiro = await http().post('/projetos/abrir').set(amb.auth).send({ caminho: pasta });
    await new Promise((r) => setTimeout(r, 10));
    const segundo = await http().post('/projetos/abrir').set(amb.auth).send({ caminho: pasta + '/' });

    expect(segundo.body.projeto.id).toBe(primeiro.body.projeto.id);
    expect(segundo.body.projeto.ultimaAbertura > primeiro.body.projeto.ultimaAbertura).toBe(true);
    expect((await http().get('/projetos').set(amb.auth)).body).toHaveLength(1);
  });

  it('responde 404 para pasta inexistente e 400 para arquivo', async () => {
    const inexistente = await http().post('/projetos/abrir').set(amb.auth).send({ caminho: join(amb.dirProjetos, 'nao-existe') });
    expect(inexistente.status).toBe(404);

    const arquivo = join(amb.dirProjetos, 'arquivo.txt');
    await writeFile(arquivo, 'x');
    const res = await http().post('/projetos/abrir').set(amb.auth).send({ caminho: arquivo });
    expect(res.status).toBe(400);
  });

  it('responde 400 para corpo inválido', async () => {
    const res = await http().post('/projetos/abrir').set(amb.auth).send({});
    expect(res.status).toBe(400);
    expect(res.body.statusCode).toBe(400);
  });

  it('responde 422 para manifesto inválido sem alterá-lo', async () => {
    const pasta = await novaPasta('quebrado');
    await mkdir(join(pasta, '.bayeux'));
    await writeFile(join(pasta, '.bayeux', 'bayeux.json'), '{ isso não é json');

    const res = await http().post('/projetos/abrir').set(amb.auth).send({ caminho: pasta });
    expect(res.status).toBe(422);
    expect(await readFile(join(pasta, '.bayeux', 'bayeux.json'), 'utf8')).toBe('{ isso não é json');
    expect((await http().get('/projetos').set(amb.auth)).body).toHaveLength(0);
  });
});

describe('POST /projetos/criar', () => {
  it('cria a pasta com a estrutura inicial', async () => {
    const res = await http().post('/projetos/criar').set(amb.auth).send({ caminho: amb.dirProjetos, nome: 'Novo App' });
    expect(res.status).toBe(201);
    const pasta = join(amb.dirProjetos, 'Novo App');
    expect((await stat(pasta)).isDirectory()).toBe(true);
    expect(JSON.parse(await readFile(join(pasta, '.bayeux', 'bayeux.json'), 'utf8')).nome).toBe('Novo App');
    expect(res.body.projeto.nome).toBe('Novo App');
  });

  it('responde 409 se a pasta já existe', async () => {
    await novaPasta('ocupado');
    const res = await http().post('/projetos/criar').set(amb.auth).send({ caminho: amb.dirProjetos, nome: 'ocupado' });
    expect(res.status).toBe(409);
  });

  it('responde 400 para nome inválido e 404 para pasta-mãe inexistente', async () => {
    expect((await http().post('/projetos/criar').set(amb.auth).send({ caminho: amb.dirProjetos, nome: '../fora' })).status).toBe(400);
    expect((await http().post('/projetos/criar').set(amb.auth).send({ caminho: join(amb.dirProjetos, 'x', 'y'), nome: 'a' })).status).toBe(404);
  });
});

describe('GET /projetos, GET e DELETE /projetos/:id', () => {
  it('lista do mais recente para o mais antigo', async () => {
    for (const nome of ['a', 'b', 'c']) {
      await http().post('/projetos/abrir').set(amb.auth).send({ caminho: await novaPasta(nome) });
      await new Promise((r) => setTimeout(r, 5));
    }
    const res = await http().get('/projetos').set(amb.auth);
    expect(res.body.map((p: { nome: string }) => p.nome)).toEqual(['c', 'b', 'a']);
  });

  it('devolve o projeto com o manifesto lido do disco', async () => {
    const pasta = await novaPasta('detalhe');
    const { body } = await http().post('/projetos/abrir').set(amb.auth).send({ caminho: pasta });
    const res = await http().get(`/projetos/${body.projeto.id}`).set(amb.auth);
    expect(res.status).toBe(200);
    expect(res.body.manifesto.nome).toBe('detalhe');
  });

  it('responde 404 para id desconhecido', async () => {
    expect((await http().get('/projetos/00000000-0000-4000-8000-000000000000').set(amb.auth)).status).toBe(404);
    expect((await http().get('/projetos/nao-e-uuid').set(amb.auth)).status).toBe(404);
    expect((await http().delete('/projetos/nao-e-uuid').set(amb.auth)).status).toBe(404);
  });

  it('remove da lista sem apagar a pasta', async () => {
    const pasta = await novaPasta('remover');
    const { body } = await http().post('/projetos/abrir').set(amb.auth).send({ caminho: pasta });
    const res = await http().delete(`/projetos/${body.projeto.id}`).set(amb.auth);
    expect(res.status).toBe(204);
    expect((await http().get('/projetos').set(amb.auth)).body).toHaveLength(0);
    expect((await stat(join(pasta, '.bayeux', 'bayeux.json'))).isFile()).toBe(true);
  });
});

describe('GET e PATCH /configuracoes', () => {
  it('devolve os padrões', async () => {
    const res = await http().get('/configuracoes').set(amb.auth);
    expect(res.body).toEqual({
      tema: 'sistema',
      idioma: 'pt-BR',
      posicaoAbas: 'topo',
      barraLateralRecolhida: false,
      iconeApp: 'escuro',
      bibliotecaPorConta: true,
      maxAgentesSimultaneos: 3,
      bayNome: '',
      bayAvisosFalados: true,
      bayAvisos: ['terminou', 'esperando', 'falhou', 'pr'],
      baySilencio: { inicio: '22:00', fim: '08:00' },
      bayVoz: 'faber',
    });
  });

  it('salva alterações parciais', async () => {
    const res = await http().patch('/configuracoes').set(amb.auth).send({ tema: 'escuro', barraLateralRecolhida: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ tema: 'escuro', barraLateralRecolhida: true, posicaoAbas: 'topo' });
    expect((await http().get('/configuracoes').set(amb.auth)).body.tema).toBe('escuro');
  });

  it('recusa valores e chaves inválidos', async () => {
    expect((await http().patch('/configuracoes').set(amb.auth).send({ tema: 'roxo' })).status).toBe(400);
    expect((await http().patch('/configuracoes').set(amb.auth).send({ outra: true })).status).toBe(400);
    expect((await http().patch('/configuracoes').set(amb.auth).send({ baySilencio: { inicio: '25:00', fim: '08:00' } })).status).toBe(400);
    expect((await http().patch('/configuracoes').set(amb.auth).send({ bayAvisos: ['tudo'] })).status).toBe(400);
  });
});
