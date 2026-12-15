import { ProjetoDetalhe, RepositorioDoWorkspace } from '@bayeux/core';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatoEquipeEAgente } from '../src/assistente/assistente.service';
import { criarAmbiente, type Ambiente } from './ajudantes';

const EXEMPLOS = join(__dirname, '..', '..', '..', 'packages', 'indexer', 'test', 'exemplos');

const FORM = {
  titulo: 'Total errado',
  detalhes: { tipo: 'bug', atual: 'O total ignora o cupom', esperado: 'O total aplica o desconto', passos: '1. Aplique o cupom' },
};

let amb: Ambiente;
let http: ReturnType<typeof request>;
/** Pasta temporária com espaço no nome, como `/Volumes/Volume 1TB/...`. */
let tmp: string;

function git(pasta: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: pasta, encoding: 'utf8' });
}

async function repositorio(destino: string, exemplo: string): Promise<string> {
  await cp(join(EXEMPLOS, exemplo), destino, { recursive: true });
  git(destino, 'init', '-q', '-b', 'main');
  git(destino, 'add', '-A');
  git(destino, 'commit', '-qm', 'inicial');
  return realpath(destino);
}

async function listagem(pasta: string): Promise<string[]> {
  const itens = await readdir(pasta, { recursive: true });
  return itens.filter((i) => !i.startsWith('.git/') && i !== '.git').sort();
}

async function lerOuNull(caminho: string): Promise<string | null> {
  return readFile(caminho, 'utf8').catch(() => null);
}

/** Workspace com um repositório de backend (dentro da raiz) e um de frontend (fora dela). */
async function montar() {
  const raiz = join(tmp, 'Painel Wave');
  const { body } = await http.post('/workspaces').set(amb.auth).send({ pasta: raiz, nome: 'Painel Wave' }).expect(201);
  const id = ProjetoDetalhe.parse(body).projeto.id;
  const api = await repositorio(join(raiz, 'wave-backend-next'), 'nest-loja');
  const web = await repositorio(join(tmp, 'Wave Front'), 'next-loja');
  const repos: RepositorioDoWorkspace[] = [];
  for (const caminho of [api, web]) {
    const r = await http.post(`/workspaces/${id}/repositorios`).set(amb.auth).send({ caminho }).expect(201);
    repos.push(RepositorioDoWorkspace.parse(r.body));
  }
  return { raiz: await realpath(raiz), id, api, web, repos };
}

beforeEach(async () => {
  amb = await criarAmbiente();
  http = request(amb.app.getHttpServer());
  tmp = await mkdtemp(join(tmpdir(), 'bayeux iw '));
});
afterEach(async () => {
  await amb.fechar();
  await rm(tmp, { recursive: true, force: true });
});

describe('instruções do workspace', () => {
  it('gera AGENTS.md, CLAUDE.md e .claude na raiz do workspace com fontes em .bayeux-workspace', async () => {
    const ws = await montar();
    await mkdir(join(ws.raiz, '.bayeux-workspace', 'skills', 'x'), { recursive: true });
    await writeFile(join(ws.raiz, '.bayeux-workspace', 'skills', 'x', 'SKILL.md'), '---\nname: x\ndescription: Skill de teste\n---\n\nFaça x.\n');
    const { body } = await http.post(`/projetos/${ws.id}/instrucoes/gerar`).set(amb.auth).send({}).expect(200);
    expect(body.erros).toEqual([]);

    for (const arquivo of ['AGENTS.md', 'CLAUDE.md', '.claudeignore', '.claude/settings.json', '.claude/skills/x/SKILL.md']) {
      expect(await lerOuNull(join(ws.raiz, arquivo)), arquivo).not.toBeNull();
    }
    expect(await lerOuNull(join(ws.raiz, '.bayeux-workspace', 'gerados.json'))).not.toBeNull();
    expect(await lerOuNull(join(ws.raiz, '.bayeux-workspace', 'projeto.md'))).not.toBeNull();
    expect(await lerOuNull(join(ws.raiz, '.bayeux'))).toBeNull();

    const agents = (await lerOuNull(join(ws.raiz, 'AGENTS.md')))!;
    expect(agents).toContain('.bayeux-workspace/projeto.md');
    expect(agents).toContain('.bayeux-workspace/memoria/');
    expect(agents).not.toMatch(/`\.bayeux\//);
    const claude = (await lerOuNull(join(ws.raiz, 'CLAUDE.md')))!;
    expect(claude).toContain('.bayeux-workspace/adaptadores/claude-code/CLAUDE.md');
    expect(claude).not.toMatch(/\.bayeux\//);
    const skill = (await lerOuNull(join(ws.raiz, '.claude/skills/x/SKILL.md')))!;
    expect(skill).toContain('.bayeux-workspace/skills/x/');

    const { body: lista } = await http.get(`/projetos/${ws.id}/instrucoes`).set(amb.auth).expect(200);
    expect(lista.gerado).toBe(true);
    expect(lista.arquivos.some((a: { caminho: string }) => a.caminho === '.bayeux-workspace/projeto.md')).toBe(true);
  });

  it('AGENTS.md do workspace cita cada repositório com papel e stack', async () => {
    const ws = await montar();
    await http.post(`/projetos/${ws.id}/instrucoes/gerar`).set(amb.auth).send({}).expect(200);
    const agents = (await lerOuNull(join(ws.raiz, 'AGENTS.md')))!;
    expect(agents).toContain('wave-backend-next');
    expect(agents).toContain('backend');
    expect(agents).toMatch(/nestjs 11/);
    expect(agents).toContain('wave-front');
    expect(agents).toContain('frontend');
    expect(agents).toMatch(/next /);
    expect(agents).toContain('`./wave-backend-next`');
    expect(agents).toContain(ws.web);
  });

  it('nenhum arquivo é gravado dentro dos repositórios', async () => {
    const ws = await montar();
    const antes = [await listagem(ws.api), await listagem(ws.web)];
    await http.post(`/projetos/${ws.id}/instrucoes/gerar`).set(amb.auth).send({}).expect(200);
    await http.put(`/projetos/${ws.id}/instrucoes/gerar-arquivos`).set(amb.auth).send({ gerarArquivos: true }).expect(200);
    expect([await listagem(ws.api), await listagem(ws.web)]).toEqual(antes);
    for (const repo of [ws.api, ws.web]) expect(git(repo, 'status', '--porcelain')).toBe('');
  });

  it('gerar instruções de um repositório de workspace responde 400', async () => {
    const ws = await montar();
    const { body } = await http.post(`/projetos/${ws.repos[0]!.projetoId}/instrucoes/gerar`).set(amb.auth).send({}).expect(400);
    expect(body.mensagem).toBe('Este repositório faz parte de um workspace: use o workspace.');
    expect(await lerOuNull(join(ws.api, 'AGENTS.md'))).toBeNull();
    expect(await lerOuNull(join(ws.api, '.bayeux'))).toBeNull();
  });

  it('mantém o CLAUDE.md que já existia na raiz, com só o bloco do Bayeux', async () => {
    const ws = await montar();
    await writeFile(join(ws.raiz, 'CLAUDE.md'), '# Meu texto\n\nRegras minhas.\n');
    await http.post(`/projetos/${ws.id}/instrucoes/gerar`).set(amb.auth).send({}).expect(200);
    const claude = (await lerOuNull(join(ws.raiz, 'CLAUDE.md')))!;
    expect(claude).toContain('# Meu texto\n\nRegras minhas.');
    expect(claude).toContain('<!-- bayeux:inicio claude-code -->\n@AGENTS.md\n<!-- bayeux:fim claude-code -->');
    expect(claude).not.toMatch(/\.bayeux\//);
  });

  it('o prompt da tarefa e o texto do assistente apontam para .bayeux-workspace, nunca .bayeux/', async () => {
    const ws = await montar();
    const { body } = await http
      .post(`/projetos/${ws.id}/tarefas/prompt`)
      .set(amb.auth)
      .send(FORM)
      .expect(200);
    expect(body.prompt).toContain('comece pelo mapa em .bayeux-workspace/repos/*/grafo/');
    expect(body.prompt).not.toMatch(/\.bayeux\//);
    const assistente = formatoEquipeEAgente('.bayeux-workspace');
    expect(assistente).toContain('.bayeux-workspace/agentes/<id>.md');
    expect(assistente).not.toMatch(/\.bayeux\//);
  });
});
