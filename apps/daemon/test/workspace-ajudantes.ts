import { ProjetoDetalhe, RepositorioDoWorkspace, TarefaDetalhe, type CriarTarefa } from '@bayeux/core';
import { execFileSync } from 'node:child_process';
import { cp, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type request from 'supertest';
import type { Ambiente } from './ajudantes';

const EXEMPLOS = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos');

export function git(pasta: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: pasta, encoding: 'utf8', stdio: 'pipe' });
}

/** Cópia de um exemplo do indexador como repositório git com um commit na `main`. */
export async function repositorio(destino: string, exemplo: string): Promise<string> {
  await cp(join(EXEMPLOS, exemplo), destino, { recursive: true });
  git(destino, 'init', '-q', '-b', 'main');
  git(destino, 'add', '-A');
  git(destino, 'commit', '-qm', 'inicial');
  return realpath(destino);
}

export interface WorkspaceDeTeste {
  raiz: string;
  id: string;
  /** Backend, dentro da raiz do workspace. */
  api: string;
  /** Frontend, fora da raiz. */
  web: string;
  repos: RepositorioDoWorkspace[];
}

/**
 * Workspace `Painel Wave` (nome com espaço) em `pai`, com um repositório de backend dentro da raiz
 * (`wave-backend-next`) e um de frontend fora dela (`Wave Front` → `wave-front`).
 */
export async function montarWorkspace(http: ReturnType<typeof request>, amb: Pick<Ambiente, 'auth'>, pai: string): Promise<WorkspaceDeTeste> {
  const raiz = join(pai, 'Painel Wave');
  const { body } = await http.post('/workspaces').set(amb.auth).send({ pasta: raiz, nome: 'Painel Wave' }).expect(201);
  const id = ProjetoDetalhe.parse(body).projeto.id;
  const api = await repositorio(join(raiz, 'wave-backend-next'), 'nest-loja');
  const web = await repositorio(join(pai, 'Wave Front'), 'next-loja');
  const repos: RepositorioDoWorkspace[] = [];
  for (const caminho of [api, web]) {
    const r = await http.post(`/workspaces/${id}/repositorios`).set(amb.auth).send({ caminho }).expect(201);
    repos.push(RepositorioDoWorkspace.parse(r.body));
  }
  return { raiz: await realpath(raiz), id, api, web, repos };
}

export const FORM_TAREFA = {
  titulo: 'Total errado no carrinho',
  detalhes: { tipo: 'bug', atual: 'O total ignora o cupom', esperado: 'O total aplica o desconto', passos: '1. Aplique o cupom' },
} as const;

/** Prévia do prompt e criação da tarefa, como o formulário faz. */
export async function criarTarefa(
  http: ReturnType<typeof request>,
  amb: Pick<Ambiente, 'auth'>,
  projetoId: string,
  extra: Partial<Pick<CriarTarefa, 'locais' | 'repositorios'>> = {},
): Promise<TarefaDetalhe['tarefa']> {
  const form = { ...FORM_TAREFA, locais: extra.locais ?? [] };
  const previa = (await http.post(`/projetos/${projetoId}/tarefas/prompt`).set(amb.auth).send(form).expect(200)).body;
  const { body } = await http
    .post(`/projetos/${projetoId}/tarefas`)
    .set(amb.auth)
    .send({ ...form, prompt: previa.prompt, ...(extra.repositorios ? { repositorios: extra.repositorios } : {}) })
    .expect(201);
  return TarefaDetalhe.parse(body).tarefa;
}
