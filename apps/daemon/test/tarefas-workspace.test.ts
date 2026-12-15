import { Grafo } from '@bayeux/core';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GrafoService } from '../src/grafo/grafo.service';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { FORM_TAREFA, criarTarefa, git, montarWorkspace } from './workspace-ajudantes';

let amb: Ambiente;
let http: ReturnType<typeof request>;
/** Pasta temporária com espaço no nome, como `/Volumes/Volume 1TB/...`. */
let tmp: string;

beforeEach(async () => {
  amb = await criarAmbiente();
  http = request(amb.app.getHttpServer());
  tmp = await mkdtemp(join(tmpdir(), 'bayeux tw '));
});
afterEach(async () => {
  await amb.fechar();
  await rm(tmp, { recursive: true, force: true });
});

/** Um nó do grafo do repositório, como o formulário manda em `locais`. */
async function local(projetoId: string) {
  await amb.app.get(GrafoService).aguardar(projetoId);
  const { body } = await http.get(`/projetos/${projetoId}/grafo`).set(amb.auth).expect(200);
  const no = Grafo.parse(body).nos[0]!;
  return { noId: no.id, tipo: no.tipo, nome: no.nome, projetoId };
}

describe('tarefas de workspace', () => {
  it('cria a tarefa do workspace com pasta em tarefas/ na raiz', async () => {
    const ws = await montarWorkspace(http, amb, tmp);
    const tarefa = await criarTarefa(http, amb, ws.id);
    expect(tarefa.pasta).toBe('tarefas/T-001-total-errado-no-carrinho');
    expect(await readFile(join(ws.raiz, tarefa.pasta, 'pedido.md'), 'utf8')).toContain('T-001');
    expect(tarefa.prompt).toContain('tarefas/T-001-total-errado-no-carrinho/');
    expect(existsSync(join(ws.raiz, '.bayeux'))).toBe(false);
    expect(existsSync(join(ws.raiz, '.bayeux-workspace', 'prompts'))).toBe(true);
    for (const repo of [ws.api, ws.web]) {
      expect(existsSync(join(repo, '.bayeux'))).toBe(false);
      expect(git(repo, 'status', '--porcelain')).toBe('');
    }
  });

  it('repositórios vêm dos locais escolhidos, na ordem por papel', async () => {
    const ws = await montarWorkspace(http, amb, tmp);
    const [api, web] = ws.repos;
    expect([api!.papel, web!.papel]).toEqual(['backend', 'frontend']);

    // O frontend escolhido primeiro: a ordem é a do papel (backend antes do frontend).
    const ambos = await criarTarefa(http, amb, ws.id, { locais: [await local(web!.projetoId), await local(api!.projetoId)] });
    expect(ambos.repositorios).toEqual(['wave-backend-next', 'wave-front']);

    const soWeb = await criarTarefa(http, amb, ws.id, { locais: [await local(web!.projetoId)] });
    expect(soWeb.repositorios).toEqual(['wave-front']);

    // Sem locais: todos os repositórios.
    expect((await criarTarefa(http, amb, ws.id)).repositorios).toEqual(['wave-backend-next', 'wave-front']);

    // Ordem escolhida pelo usuário vale como veio.
    const escolhida = await criarTarefa(http, amb, ws.id, { repositorios: ['wave-front', 'wave-backend-next'] });
    expect(escolhida.repositorios).toEqual(['wave-front', 'wave-backend-next']);

    const { body } = await http.get(`/projetos/${ws.id}/tarefas/${ambos.id}`).set(amb.auth).expect(200);
    expect(body.tarefa.repositorios).toEqual(['wave-backend-next', 'wave-front']);

    // Repositório que não é do workspace e local de outro projeto: 400.
    const r = await http
      .post(`/projetos/${ws.id}/tarefas`)
      .set(amb.auth)
      .send({ titulo: 'x', locais: [], detalhes: FORM_TAREFA.detalhes, prompt: 'x', repositorios: ['outro-repo'] })
      .expect(400);
    expect(r.body.mensagem).toContain('outro-repo');
    const fora = { ...(await local(api!.projetoId)), projetoId: '00000000-0000-4000-8000-000000000000' };
    await http.post(`/projetos/${ws.id}/tarefas/prompt`).set(amb.auth).send({ titulo: 'x', locais: [fora], detalhes: FORM_TAREFA.detalhes }).expect(400);
  });

  it('projeto de um repositório continua com .bayeux/tarefas', async () => {
    const pasta = join(tmp, 'Loja Simples');
    await mkdir(join(pasta, 'src'), { recursive: true });
    await writeFile(join(pasta, 'src', 'app.ts'), 'export const a = 1;\n');
    const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: pasta }).expect(200);
    const tarefa = await criarTarefa(http, amb, body.projeto.id);
    expect(tarefa.pasta).toBe('.bayeux/tarefas/T-001-total-errado-no-carrinho');
    expect(tarefa.repositorios).toEqual([]);
    expect(existsSync(join(await realpath(pasta), tarefa.pasta, 'pedido.md'))).toBe(true);
    await http
      .post(`/projetos/${body.projeto.id}/tarefas`)
      .set(amb.auth)
      .send({ titulo: 'x', locais: [], detalhes: FORM_TAREFA.detalhes, prompt: 'x', repositorios: ['api'] })
      .expect(400);
  });
});
