import { IniciarResposta, Orquestracao, TarefaDetalhe } from '@bayeux/core';
import { FakeProvider, ROTEIRO_WORKSPACE, type Roteiros } from '@bayeux/providers';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { criarAmbiente, type Ambiente } from './ajudantes';
import { criarTarefa, montarWorkspace } from './workspace-ajudantes';

const BACK = 'wave-backend-next';
const FRONT = 'wave-front';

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

/** Workspace com backend e frontend, e uma tarefa nos dois (na ordem backend → frontend). */
async function montar(roteiro: Roteiros = ROTEIRO_WORKSPACE) {
  const fake = new FakeProvider(roteiro);
  const amb = await criarAmbiente({ provedor: fake });
  ambientes.push(amb);
  const http = request(amb.app.getHttpServer());
  const ws = await montarWorkspace(http, amb, amb.dirProjetos);
  const tarefa = await criarTarefa(http, amb, ws.id);
  expect(tarefa.repositorios).toEqual([BACK, FRONT]);
  const rota = `/projetos/${ws.id}/tarefas/${tarefa.id}`;
  const pastaTarefa = join(ws.raiz, tarefa.pasta);
  const orquestracao = async () => Orquestracao.parse((await http.get(`${rota}/orquestracao`).set(amb.auth).expect(200)).body);
  const esperarEstado = (estado: string) =>
    esperar(async () => {
      const o = await orquestracao();
      return o.estado === estado ? o : undefined;
    });
  return { fake, amb, http, ws, tarefa, rota, pastaTarefa, worktree: (repo: string) => join(pastaTarefa, repo), orquestracao, esperarEstado };
}

describe('equipe numa tarefa com vários repositórios (v0.12)', () => {
  it('equipe padrão numa tarefa backend+frontend roda execucao@backend antes de execucao@frontend, cada uma no seu worktree', async () => {
    const c = await montar();
    const r = IniciarResposta.parse((await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({}).expect(201)).body);
    expect(r.orquestracao?.equipe.etapas.map((e) => e.etapa)).toEqual(['estudo', `execucao@${BACK}`, `execucao@${FRONT}`, 'revisao', 'testes']);

    const fim = await c.esperarEstado('concluida');
    expect(fim.rodadas.map((x) => `${x.etapa}:${x.resultado ?? '-'}`)).toEqual([
      'estudo:-',
      `execucao@${BACK}:-`,
      `execucao@${FRONT}:-`,
      'revisao:aprovado',
      'testes:aprovado',
    ]);
    expect(fim.rodadas[1]!.nome).toBe(`Execução · ${BACK}`);

    // Cada cópia da execução roda no worktree do seu repositório; as outras etapas, no primeiro.
    const opcoes = c.fake.opcoesRecebidas.filter((o) => o.etapa);
    expect(opcoes.map((o) => [o.etapa, o.cwd])).toEqual([
      ['estudo', c.worktree(BACK)],
      [`execucao@${BACK}`, c.worktree(BACK)],
      [`execucao@${FRONT}`, c.worktree(FRONT)],
      ['revisao', c.worktree(BACK)],
      ['testes', c.worktree(BACK)],
    ]);
    // Os outros repositórios, a pasta da tarefa e os dados do workspace ficam como diretórios adicionais.
    expect(opcoes[2]!.diretoriosAdicionais).toEqual(expect.arrayContaining([c.worktree(BACK), c.pastaTarefa, join(c.ws.raiz, '.bayeux-workspace')]));
    expect(opcoes[2]!.diretoriosAdicionais).not.toContain(c.worktree(FRONT));
    expect(opcoes[2]!.pastaTarefa).toBe('..');
    // O prompt diz o repositório da etapa e cita a pasta da tarefa relativa ao cwd.
    expect(opcoes[2]!.promptSistema).toContain(`Você cuida só da etapa **Execução · ${FRONT}**`);
    expect(opcoes[2]!.promptSistema).toContain(`repositório \`${FRONT}\``);
    expect(opcoes[2]!.promptSistema).toContain('`../execucao-wave-front.md`');
    expect(opcoes[3]!.promptSistema).toContain('`repositorios`');

    // O código foi escrito em cada worktree; os entregáveis, na pasta da tarefa.
    for (const repo of [BACK, FRONT]) expect(await readFile(join(c.worktree(repo), 'src', 'bayeux-teste.txt'), 'utf8')).toContain('agente simulado');
    expect(existsSync(join(c.pastaTarefa, 'execucao-wave-backend-next.md'))).toBe(true);
    expect(existsSync(join(c.pastaTarefa, 'execucao-wave-front.md'))).toBe(true);
    expect(existsSync(join(c.worktree(FRONT), 'execucao-wave-front.md'))).toBe(false);

    // A mensagem de cada execução diz o repositório; o revisor recebe o diff dos dois.
    const doFront = c.fake.chamadas.find((x) => x.mensagem.includes(`Repositório desta etapa: \`${FRONT}\``));
    expect(doFront).toBeDefined();
    const revisor = c.fake.chamadas.find((x) => x.mensagem.includes('Diff da execução'))!.mensagem;
    expect(revisor).toContain(`### ${BACK}`);
    expect(revisor).toContain(`### ${FRONT}`);
    expect(revisor).toContain('bayeux-teste.txt');

    const { etapas } = TarefaDetalhe.parse((await c.http.get(c.rota).set(c.amb.auth).expect(200)).body);
    expect(etapas.filter((e) => e.status === 'concluida').map((e) => e.etapa)).toEqual(['estudo', `execucao@${BACK}`, `execucao@${FRONT}`, 'revisao', 'testes']);
  });

  it('revisão reprova o frontend e a tarefa volta só para execucao@frontend', async () => {
    const roteiro: Roteiros = {
      ...ROTEIRO_WORKSPACE,
      porEtapa: {
        ...ROTEIRO_WORKSPACE.porEtapa,
        revisao: [
          [
            { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'revisando' } },
            {
              tipo: 'bayeux',
              nome: 'concluir_etapa',
              args: { arquivo: 'revisao.md', conteudo: '# Revisão\n\nReprovada.\n', resultado: 'reprovado', motivo: 'O front não mostra o erro.', repositorios: [FRONT] },
            },
          ],
          ROTEIRO_WORKSPACE.porEtapa!.revisao![0]!,
        ],
      },
    };
    const c = await montar(roteiro);
    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({}).expect(201);
    const fim = await c.esperarEstado('concluida');
    expect(fim.retornos).toBe(1);
    expect(fim.rodadas.map((x) => `${x.etapa}#${x.rodada}:${x.resultado ?? '-'}`)).toEqual([
      'estudo#1:-',
      `execucao@${BACK}#1:-`,
      // O retorno continua a conversa do frontend (rodada 2); o backend não roda de novo.
      `execucao@${FRONT}#2:-`,
      'revisao#1:reprovado',
      'revisao#2:aprovado',
      'testes#1:aprovado',
    ]);
    const retorno = c.fake.chamadas.find((x) => x.mensagem.includes('<retorno>'));
    expect(retorno?.mensagem).toContain('O front não mostra o erro.');
    const sessaoFront = c.fake.opcoesRecebidas.filter((o) => o.etapa === `execucao@${FRONT}`);
    expect(sessaoFront.map((o) => o.cwd)).toEqual(sessaoFront.map(() => c.worktree(FRONT)));
  });

  it('verificação roda em cada worktree com os comandos do repositório; a falha só no frontend volta só para execucao@frontend', async () => {
    const c = await montar();
    const projetoDe = (repo: string) => c.ws.repos.find((r) => r.id === repo)!.projetoId;
    const confirmar = (projetoId: string, comandos: { nome: string; argv: string[] }[]) =>
      c.http.put(`/projetos/${projetoId}/verificacao`).set(c.amb.auth).send({ comandos, gitleaks: false, audit: false }).expect(200);
    // A lista do workspace falharia em qualquer repositório: cada um usa a sua.
    await confirmar(c.ws.id, [{ nome: 'quebrado', argv: [process.execPath, '-e', 'process.exit(1)'] }]);
    // Backend: confere o arquivo da execução. Frontend: outro comando, que falha na 1ª vez e passa na 2ª.
    await confirmar(projetoDe(BACK), [{ nome: 'typecheck', argv: [process.execPath, '-e', "require('fs').existsSync('src/bayeux-teste.txt')||process.exit(1)"] }]);
    const contador = join(c.amb.dirBase, 'contador-front');
    const script = `const f=require('fs'),p=${JSON.stringify(contador)};const n=f.existsSync(p)?+f.readFileSync(p,'utf8'):0;f.writeFileSync(p,String(n+1));process.exit(n===0?1:0)`;
    await confirmar(projetoDe(FRONT), [{ nome: 'lint', argv: [process.execPath, '-e', script] }]);

    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({}).expect(201);
    const fim = await c.esperarEstado('concluida');
    expect(fim.retornos).toBe(1);
    expect(fim.rodadas.map((x) => `${x.etapa}#${x.rodada}`)).toEqual(['estudo#1', `execucao@${BACK}#1`, `execucao@${FRONT}#2`, 'revisao#1', 'testes#1']);
    const retorno = c.fake.chamadas.find((x) => x.mensagem.includes('<retorno>'))!.mensagem;
    expect(retorno).toContain(`Repositório ${FRONT}`);
    expect(retorno).toContain('contador-front');
    expect(retorno).not.toContain('-e process.exit(1)');
    // O relatório fica na pasta da tarefa, com uma seção por repositório; nenhum worktree recebe o arquivo.
    const relatorio = await readFile(join(c.pastaTarefa, 'verificacao.md'), 'utf8');
    expect(relatorio).toContain(`## Repositório ${BACK}`);
    expect(relatorio).toContain(`## Repositório ${FRONT}`);
    expect(relatorio).toContain("existsSync('src/bayeux-teste.txt')");
    expect(relatorio).toContain('contador-front');
    expect(relatorio).not.toContain('-e process.exit(1)');
    for (const repo of [BACK, FRONT]) {
      expect(existsSync(join(c.worktree(repo), 'verificacao.md'))).toBe(false);
      expect(existsSync(join(c.worktree(repo), c.tarefa.pasta, 'verificacao.md'))).toBe(false);
    }
  });

  it('depois de reiniciar, a conversa da cópia do frontend retoma no worktree do frontend', async () => {
    const c = await montar({
      ...ROTEIRO_WORKSPACE,
      porEtapa: { ...ROTEIRO_WORKSPACE.porEtapa, [`execucao@${FRONT}`]: [[{ tipo: 'travar' }]] },
    });
    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({}).expect(201);
    await esperar(async () => c.fake.opcoesRecebidas.some((o) => o.etapa === `execucao@${FRONT}`) && c.fake.chamadas.length >= 3);
    await c.amb.fecharApp();

    const fake = new FakeProvider(ROTEIRO_WORKSPACE);
    const amb = await criarAmbiente({ provedor: fake, anterior: c.amb });
    ambientes.push(amb);
    const http = request(amb.app.getHttpServer());
    await http.post(`${c.rota}/sessao/mensagens`).set(amb.auth).send({ texto: 'Continue.' }).expect(200);
    const opts = await esperar(async () => fake.opcoesRecebidas.at(-1));
    expect(opts.etapa).toBe(`execucao@${FRONT}`);
    expect(opts.cwd).toBe(c.worktree(FRONT));
    expect(opts.pastaTarefa).toBe('..');
    expect(opts.promptSistema).toContain('`../execucao-wave-front.md`');
  });

  it('agente único começa no primeiro repositório e vê o outro', async () => {
    const c = await montar();
    await c.http.post(`${c.rota}/iniciar`).set(c.amb.auth).send({ equipe: 'agente-unico' }).expect(201);
    const opts = await esperar(async () => c.fake.opcoesRecebidas.at(-1));
    expect(opts.etapa).toBeUndefined();
    expect(opts.cwd).toBe(c.worktree(BACK));
    expect(opts.diretoriosAdicionais).toEqual(expect.arrayContaining([c.worktree(FRONT), c.pastaTarefa]));
    expect(opts.promptSistema).toContain(`\`${BACK}\``);
    expect(opts.promptSistema).toContain(`\`${FRONT}\``);
  });
});
