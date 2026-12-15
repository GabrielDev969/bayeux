import { criarManifestoInicial, ProjetoDetalhe } from '@bayeux/core';
import { FakeProvider } from '@bayeux/providers';
import { existsSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { criarTarefa, git, montarWorkspace } from './workspace-ajudantes';

const ambientes: Ambiente[] = [];
afterEach(async () => {
  while (ambientes.length) await ambientes.pop()!.fechar();
});

async function esperar<T>(achar: () => Promise<T | undefined | false>, ms = 10_000): Promise<T> {
  const inicio = Date.now();
  for (;;) {
    const r = await achar();
    if (r) return r;
    if (Date.now() - inicio > ms) throw new Error('tempo esgotado');
    await new Promise((ok) => setTimeout(ok, 20));
  }
}

describe('repositório de workspace aberto sozinho (v0.12)', () => {
  it('abrir a pasta de um repositório do workspace abre o workspace sem gravar nada no repositório', async () => {
    const amb = await criarAmbiente({ provedor: new FakeProvider() });
    ambientes.push(amb);
    const http = request(amb.app.getHttpServer());
    const ws = await montarWorkspace(http, amb, amb.dirProjetos);

    for (const [pasta, repoId] of [
      [ws.web, 'wave-front'],
      [ws.api, 'wave-backend-next'],
    ] as const) {
      const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: pasta }).expect(200);
      const detalhe = ProjetoDetalhe.parse(body);
      expect(detalhe.tipo).toBe('workspace');
      expect(detalhe.projeto.id).toBe(ws.id);
      expect(detalhe.focoRepo).toBe(repoId);
      expect(existsSync(join(pasta, '.bayeux'))).toBe(false);
      expect(git(pasta, 'status', '--porcelain')).toBe('');
    }
    // Nenhum projeto novo nos recentes: só o workspace.
    const lista = (await http.get('/projetos').set(amb.auth).expect(200)).body as { id: string }[];
    expect(lista.map((p) => p.id)).toEqual([ws.id]);
  });

  it('repositório cujo workspace sumiu do disco: mensagem clara e nada gravado no repositório', async () => {
    const amb = await criarAmbiente({ provedor: new FakeProvider() });
    ambientes.push(amb);
    const http = request(amb.app.getHttpServer());
    const ws = await montarWorkspace(http, amb, amb.dirProjetos);
    await rename(ws.raiz, `${ws.raiz} (movido)`);

    const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: ws.web }).expect(404);
    expect(body.mensagem).toBe(`Este repositório faz parte do workspace Painel Wave, cuja pasta não foi encontrada em ${ws.raiz}.`);
    expect(existsSync(join(ws.web, '.bayeux'))).toBe(false);
    expect(git(ws.web, 'status', '--porcelain')).toBe('');
  });

  it('projeto antigo com vizinhos só leitura passa os vizinhos e nega escrita neles', async () => {
    const fake = new FakeProvider();
    const amb = await criarAmbiente({ provedor: fake });
    ambientes.push(amb);
    const http = request(amb.app.getHttpServer());
    const ws = await montarWorkspace(http, amb, amb.dirProjetos);
    // O repositório do frontend já foi aberto sozinho antes de entrar no workspace (`.bayeux/` antigo).
    await mkdir(join(ws.web, '.bayeux'));
    await writeFile(join(ws.web, '.bayeux', 'bayeux.json'), JSON.stringify(criarManifestoInicial('Wave Front', {})));

    const aberto = ProjetoDetalhe.parse((await http.post('/projetos/abrir').set(amb.auth).send({ caminho: ws.web }).expect(200)).body);
    expect(aberto.tipo).toBe('projeto');
    expect(aberto.projeto.caminho).toBe(ws.web);
    expect(aberto.workspace).toEqual({ id: ws.id, nome: 'Painel Wave' });
    expect(aberto.vizinhosLeitura).toBe(false);

    const { body } = await http.patch(`/projetos/${aberto.projeto.id}`).set(amb.auth).send({ vizinhosLeitura: true }).expect(200);
    expect(ProjetoDetalhe.parse(body).vizinhosLeitura).toBe(true);
    expect(ProjetoDetalhe.parse((await http.get(`/projetos/${aberto.projeto.id}`).set(amb.auth).expect(200)).body).vizinhosLeitura).toBe(true);

    const tarefa = await criarTarefa(http, amb, aberto.projeto.id);
    await http.post(`/projetos/${aberto.projeto.id}/tarefas/${tarefa.id}/iniciar`).set(amb.auth).send({ equipe: 'agente-unico' }).expect(201);
    const opts = await esperar(async () => fake.opcoesRecebidas.at(-1));
    // O vizinho não é diretório de trabalho (o "aceitar edições" liberaria comandos nele): vai só para leitura.
    expect(opts.diretoriosAdicionais ?? []).not.toContain(ws.api);
    expect(opts.vizinhosSomenteLeitura).toEqual([ws.api]);
  });
});
