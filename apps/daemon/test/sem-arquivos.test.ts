import { ListaInstrucoes, PreviaSemArquivos, RelatorioGeracao } from '@bayeux/core';
import { FakeProvider } from '@bayeux/providers';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { criarAmbiente, type Ambiente } from './ajudantes';

const ambientes: Ambiente[] = [];
afterEach(async () => {
  for (const a of ambientes.splice(0)) await a.fechar();
});

describe('opção "não gerar arquivos"', () => {
  it('mantém só AGENTS.md e CLAUDE.md, preserva o editado à mão e leva agentes e skills às sessões do app', async () => {
    const fake = new FakeProvider({ inicial: [{ tipo: 'texto', texto: 'ok' }], seguinte: [] });
    const amb = await criarAmbiente({ provedor: fake });
    ambientes.push(amb);
    const http = request(amb.app.getHttpServer());
    const dir = join(amb.dirProjetos, 'loja');
    await mkdir(dir);
    const projetoId = (await http.post('/projetos/abrir').set(amb.auth).send({ caminho: dir }).expect(200)).body.projeto.id as string;
    const rota = `/projetos/${projetoId}/instrucoes`;
    await http.post(`${rota}/gerar`).set(amb.auth).send({}).expect(200);
    expect(existsSync(join(dir, '.claude/agents/explore.md'))).toBe(true);
    expect(existsSync(join(dir, '.claude/skills/memoria-do-projeto/SKILL.md'))).toBe(true);

    // Um gerado editado à mão não é apagado.
    await writeFile(join(dir, '.claudeignore'), 'editado à mão\n');
    const previa = PreviaSemArquivos.parse((await http.get(`${rota}/sem-arquivos`).set(amb.auth).expect(200)).body);
    expect(previa.remover).toContain('.claude/settings.json');
    expect(previa.remover).toContain('.claude/agents/explore.md');
    expect(previa.manter).toEqual(['.claudeignore']);

    const relatorio = RelatorioGeracao.parse((await http.put(`${rota}/gerar-arquivos`).set(amb.auth).send({ gerarArquivos: false }).expect(200)).body);
    expect(relatorio.removidos).toEqual(expect.arrayContaining(previa.remover));
    expect(existsSync(join(dir, '.claude/agents/explore.md'))).toBe(false);
    expect(existsSync(join(dir, '.claude/skills'))).toBe(false);
    expect(existsSync(join(dir, '.claudeignore'))).toBe(true);
    expect(await readFile(join(dir, 'CLAUDE.md'), 'utf8')).toContain('@AGENTS.md');
    expect(existsSync(join(dir, 'AGENTS.md'))).toBe(true);
    expect(JSON.parse(await readFile(join(dir, '.bayeux/bayeux.json'), 'utf8'))).toMatchObject({ gerarArquivos: false });
    expect(ListaInstrucoes.parse((await http.get(rota).set(amb.auth).expect(200)).body).gerarArquivos).toBe(false);
    // Gerar de novo não recria o .claude/.
    await http.post(`${rota}/gerar`).set(amb.auth).send({}).expect(200);
    expect(existsSync(join(dir, '.claude/settings.json'))).toBe(false);

    // A sessão do app recebe os agentes na hora e as skills num plugin fora do projeto.
    const form = { titulo: 'Algo', locais: [], detalhes: { tipo: 'bug', atual: 'a', esperado: 'b' } };
    const previaTarefa = (await http.post(`/projetos/${projetoId}/tarefas/prompt`).set(amb.auth).send(form).expect(200)).body;
    const tarefa = (await http.post(`/projetos/${projetoId}/tarefas`).set(amb.auth).send({ ...form, prompt: previaTarefa.prompt }).expect(201)).body;
    await http.post(`/projetos/${projetoId}/tarefas/${tarefa.tarefa.id}/sessao`).set(amb.auth).send({}).expect(201);
    const opcoes = fake.opcoesRecebidas[0];
    expect(Object.keys(opcoes?.agentes ?? {})).toContain('Explore');
    expect(opcoes?.agentes?.Explore).toMatchObject({ description: expect.any(String), prompt: expect.stringContaining('') });
    const plugin = opcoes?.plugins?.[0] ?? '';
    expect(plugin.startsWith(amb.dirBase)).toBe(true);
    expect(existsSync(join(plugin, '.claude-plugin/plugin.json'))).toBe(true);
    expect(existsSync(join(plugin, 'skills/memoria-do-projeto/SKILL.md'))).toBe(true);
    // As regras de segurança do settings.json continuam valendo, com o hook apontando para o plugin.
    const config = JSON.stringify(opcoes?.configuracoes);
    expect(config).toContain('Read(.env)');
    expect(config).toContain(join(plugin, 'hooks', 'bayeux-arquivo-alterado.mjs'));
    expect(config).not.toContain('CLAUDE_PROJECT_DIR');
    expect(existsSync(join(plugin, 'hooks', 'bayeux-arquivo-alterado.mjs'))).toBe(true);

    // Ligar de novo recria os arquivos e as sessões voltam a lê-los do projeto.
    await http.put(`${rota}/gerar-arquivos`).set(amb.auth).send({ gerarArquivos: true }).expect(200);
    expect(existsSync(join(dir, '.claude/agents/explore.md'))).toBe(true);
    expect(JSON.parse(await readFile(join(dir, '.bayeux/bayeux.json'), 'utf8'))).not.toHaveProperty('gerarArquivos');
  });
});
