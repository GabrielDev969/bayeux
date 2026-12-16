import { ConflictException, type HttpException } from '@nestjs/common';
import { AndamentoProcesso, PROCESSO_PADRAO, processoParaYaml, type Evento, type Processo } from '@bayeux/core';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { EventosService } from '../src/eventos/eventos.service';
import { ProcessoService } from '../src/processo/processo.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { criarTarefa, montarWorkspace } from './workspace-ajudantes';

const ambientes: Ambiente[] = [];
afterEach(async () => {
  while (ambientes.length) await ambientes.pop()!.fechar();
});

async function montar() {
  const amb = await criarAmbiente();
  ambientes.push(amb);
  const eventos: Evento[] = [];
  amb.app.get(EventosService).ouvir((e) => eventos.push(e));
  const http = request(amb.app.getHttpServer());
  const dir = join(amb.dirProjetos, 'loja');
  await mkdir(dir);
  const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: dir }).expect(200);
  const id = body.projeto.id as string;
  return { amb, http, eventos, id, dir: body.projeto.caminho as string, servico: amb.app.get(ProcessoService) };
}

const meu = (nome: string): Processo => ({
  ...PROCESSO_PADRAO,
  nome,
  passos: [
    { id: 'codigo', nome: 'Código', quem: 'equipe', campos: [], provas: [] },
    { id: 'aprovacao', nome: 'Aprovação', quem: 'usuario', acao: 'aprovar-entrega', campos: [], provas: [] },
    { id: 'publicar', nome: 'Publicar', quem: 'bayeux', acao: 'publicar', campos: [], provas: [] },
  ],
});

describe('processo de entrega (arquivo)', () => {
  it('projeto sem arquivo devolve o processo padrão', async () => {
    const c = await montar();
    const r = (await c.http.get(`/projetos/${c.id}/processo`).set(c.amb.auth).expect(200)).body;
    expect(r.padrao).toBe(true);
    expect(r.processo).toEqual(PROCESSO_PADRAO);
    expect(r.avisos).toEqual([]);
    expect(r.conflitos).toEqual([]);
  });

  it('PUT grava .bayeux/processo.yaml e GET devolve igual', async () => {
    const c = await montar();
    const p = meu('Meu fluxo');
    const r = (await c.http.put(`/projetos/${c.id}/processo`).set(c.amb.auth).send(p).expect(200)).body;
    expect(r.padrao).toBe(false);
    expect(r.processo).toEqual(p);
    expect(await readFile(join(c.dir, '.bayeux', 'processo.yaml'), 'utf8')).toBe(processoParaYaml(p));
    const g = (await c.http.get(`/projetos/${c.id}/processo`).set(c.amb.auth).expect(200)).body;
    expect(g.processo).toEqual(p);
    expect(g.padrao).toBe(false);
  });

  it('PUT inválido dá 422 com os erros e não muda o arquivo', async () => {
    const c = await montar();
    await c.http.put(`/projetos/${c.id}/processo`).set(c.amb.auth).send(meu('Bom')).expect(200);
    const antes = await readFile(join(c.dir, '.bayeux', 'processo.yaml'), 'utf8');
    const ruim: Processo = { ...meu('Ruim'), passos: [{ id: 'publicar', nome: 'Publicar', quem: 'bayeux', acao: 'publicar', campos: [], provas: [] }] };
    const r = await c.http.put(`/projetos/${c.id}/processo`).set(c.amb.auth).send(ruim).expect(422);
    expect(r.body.detalhes.erros.join(' ')).toContain('aprovar-entrega');
    expect(r.body.mensagem).toContain('aprovar-entrega');
    expect(await readFile(join(c.dir, '.bayeux', 'processo.yaml'), 'utf8')).toBe(antes);
  });

  it('desfazer volta ao anterior', async () => {
    const c = await montar();
    await c.http.put(`/projetos/${c.id}/processo`).set(c.amb.auth).send(meu('Primeiro')).expect(200);
    await c.http.put(`/projetos/${c.id}/processo`).set(c.amb.auth).send(meu('Segundo')).expect(200);
    const r = (await c.http.post(`/projetos/${c.id}/processo/desfazer`).set(c.amb.auth).expect(201)).body;
    expect(r.processo.nome).toBe('Primeiro');
    const g = (await c.http.get(`/projetos/${c.id}/processo`).set(c.amb.auth).expect(200)).body;
    expect(g.processo.nome).toBe('Primeiro');
  });

  it('desfazer sem versão anterior dá 409', async () => {
    const c = await montar();
    await c.http.post(`/projetos/${c.id}/processo/desfazer`).set(c.amb.auth).expect(409);
  });

  it('arquivo inválido no disco: GET dá 422 e congelar dá 409', async () => {
    const c = await montar();
    await mkdir(join(c.dir, '.bayeux'), { recursive: true });
    await writeFile(join(c.dir, '.bayeux', 'processo.yaml'), 'nome: X\npassos: []\n');
    const r = await c.http.get(`/projetos/${c.id}/processo`).set(c.amb.auth).expect(422);
    expect(r.body.mensagem).toContain('passo');
    const t = await criarTarefa(c.http, c.amb, c.id);
    const erro = await c.servico.congelar(c.id, t.id).catch((e: HttpException) => e);
    expect(erro).toBeInstanceOf(ConflictException);
    expect(((erro as HttpException).getResponse() as { mensagem: string }).mensagem).toMatch(/^processo\.yaml inválido:/);
  });

  it('workspace: o arquivo fica na pasta de dados do workspace, nunca no repositório', async () => {
    const amb = await criarAmbiente();
    ambientes.push(amb);
    const http = request(amb.app.getHttpServer());
    const ws = await montarWorkspace(http, amb, amb.dirProjetos);
    await http.put(`/projetos/${ws.id}/processo`).set(amb.auth).send(meu('Do workspace')).expect(200);
    expect(existsSync(join(ws.raiz, '.bayeux-workspace', 'processo.yaml'))).toBe(true);
    expect(existsSync(join(ws.api, '.bayeux', 'processo.yaml'))).toBe(false);
    expect(existsSync(join(ws.web, '.bayeux', 'processo.yaml'))).toBe(false);
  });
});

describe('processo de entrega (cópia congelada e andamento)', () => {
  it('congelar e depois editar o arquivo deixa o andamento com o processo antigo', async () => {
    const c = await montar();
    await c.http.put(`/projetos/${c.id}/processo`).set(c.amb.auth).send(meu('Antigo')).expect(200);
    const t = await criarTarefa(c.http, c.amb, c.id);
    expect(c.servico.andamento(t.id)).toBeNull();
    const a = await c.servico.congelar(c.id, t.id);
    expect(a.processo.nome).toBe('Antigo');
    expect(a.padrao).toBe(false);
    expect(a.passos.map((p) => `${p.id}:${p.estado}`)).toEqual(['codigo:pendente', 'aprovacao:pendente', 'publicar:pendente']);
    await c.http.put(`/projetos/${c.id}/processo`).set(c.amb.auth).send(meu('Novo')).expect(200);
    const lido = AndamentoProcesso.parse((await c.http.get(`/projetos/${c.id}/tarefas/${t.id}/processo`).set(c.amb.auth).expect(200)).body);
    expect(lido.processo.nome).toBe('Antigo');
    expect((await c.servico.congelar(c.id, t.id)).processo.nome).toBe('Antigo');
  });

  it('GET do andamento sem congelar devolve null', async () => {
    const c = await montar();
    const t = await criarTarefa(c.http, c.amb, c.id);
    const r = await c.http.get(`/projetos/${c.id}/tarefas/${t.id}/processo`).set(c.amb.auth).expect(200);
    expect(r.body).toBeNull();
  });

  it('marcar muda o passo, guarda o passo atual e emite tarefa.processo', async () => {
    const c = await montar();
    const t = await criarTarefa(c.http, c.amb, c.id);
    await c.servico.congelar(c.id, t.id);
    c.eventos.length = 0;
    const a = c.servico.marcar(t.id, 'codigo', { estado: 'rodando', rodadas: 1, iniciadoEm: '2026-01-01T00:00:00.000Z' });
    expect(a.passos[0]).toMatchObject({ id: 'codigo', estado: 'rodando', rodadas: 1 });
    expect(a.passoAtual).toBe('codigo');
    expect(c.servico.andamento(t.id)?.passos[0]?.estado).toBe('rodando');
    expect(c.eventos.some((e) => e.tipo === 'tarefa.processo' && e.tarefaId === t.id)).toBe(true);
    expect(() => c.servico.marcar(t.id, 'nada', { estado: 'rodando' })).toThrow();
  });
});
