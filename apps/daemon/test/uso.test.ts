import {
  EstimativaTarefa,
  LimitesConta,
  McpsProjeto,
  RespostaLimites,
  RespostaUso,
  SessaoDetalhe,
  TarefaDetalhe,
  type Complexidade,
  type Evento,
} from '@bayeux/core';
import { FakeProvider, type Roteiros } from '@bayeux/providers';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { limitesFalsos } from '../src/agentes/provedor';
import { BANCO, type Banco } from '../src/banco/banco';
import { registrosUso } from '../src/banco/schema';
import { EventosService } from '../src/eventos/eventos.service';
import { criarAmbiente, type Ambiente } from './ajudantes';

const ambientes: Ambiente[] = [];
afterEach(async () => {
  for (const a of ambientes.splice(0).reverse()) await a.fechar();
});

/** Agente que passa por estudo, execução e testes sem perguntar nada. */
const ROTEIRO: Roteiros = {
  inicial: [
    { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'estudando' } },
    { tipo: 'texto', texto: 'Estudando.' },
    { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'trabalhando' } },
    { tipo: 'texto', texto: 'Trabalhando.' },
    { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'testando' } },
    { tipo: 'texto', texto: 'Testando.' },
  ],
  seguinte: [{ tipo: 'texto', texto: 'Recebi: {mensagem}' }],
};

const hora = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

async function esperar<T>(
  achar: () => T | undefined | false | Promise<T | undefined | false>,
  ms = 5000,
): Promise<T> {
  const inicio = Date.now();
  for (;;) {
    const r = await achar();
    if (r) return r;
    if (Date.now() - inicio > ms) throw new Error('tempo esgotado');
    await new Promise((ok) => setTimeout(ok, 10));
  }
}

interface Cenario {
  amb: Ambiente;
  http: ReturnType<typeof request>;
  fake: FakeProvider;
  eventos: Evento[];
  projetoId: string;
}

async function abrir(fake: FakeProvider, anterior?: Ambiente) {
  const amb = await criarAmbiente({ provedor: fake, ...(anterior ? { anterior } : {}) });
  ambientes.push(amb);
  const eventos: Evento[] = [];
  amb.app.get(EventosService).ouvir((e) => eventos.push(e));
  return { amb, http: request(amb.app.getHttpServer()), eventos };
}

async function cenario(fake = new FakeProvider(ROTEIRO)): Promise<Cenario> {
  const { amb, http, eventos } = await abrir(fake);
  const dir = join(amb.dirProjetos, 'loja');
  await mkdir(dir);
  const { body } = await http
    .post('/projetos/abrir')
    .set(amb.auth)
    .send({ caminho: dir })
    .expect(200);
  return { amb, http, fake, eventos, projetoId: body.projeto.id as string };
}

async function criarTarefa(
  c: Pick<Cenario, 'amb' | 'http' | 'projetoId'>,
  complexidade: Complexidade,
  extra: Record<string, unknown> = {},
) {
  const form = {
    titulo: `Tarefa ${complexidade}`,
    locais: [],
    complexidade,
    detalhes: { tipo: 'bug', atual: 'Nada acontece', esperado: 'Mostra uma mensagem' },
  };
  const previa = (
    await c.http
      .post(`/projetos/${c.projetoId}/tarefas/prompt`)
      .set(c.amb.auth)
      .send(form)
      .expect(200)
  ).body;
  return TarefaDetalhe.parse(
    (
      await c.http
        .post(`/projetos/${c.projetoId}/tarefas`)
        .set(c.amb.auth)
        .send({ ...form, ...extra, prompt: previa.prompt })
        .expect(201)
    ).body,
  ).tarefa;
}

const rota = (c: Pick<Cenario, 'projetoId'>, tarefaId: string) =>
  `/projetos/${c.projetoId}/tarefas/${tarefaId}/sessao`;

async function rodarAteParar(
  c: Pick<Cenario, 'amb' | 'http' | 'projetoId'>,
  tarefaId: string,
): Promise<SessaoDetalhe> {
  return esperar(async () => {
    const s = SessaoDetalhe.parse(
      (await c.http.get(rota(c, tarefaId)).set(c.amb.auth).expect(200)).body,
    );
    return s.sessao.estado === 'ociosa' ? s : undefined;
  });
}

describe('roteamento de modelo e esforço', () => {
  it('tarefa simples roda com o modelo menor da tabela; complexa com o maior; a escolha do usuário vale', async () => {
    const c = await cenario();
    const simples = await criarTarefa(c, 'simples');
    const complexa = await criarTarefa(c, 'complexa');
    const escolhida = await criarTarefa(c, 'complexa', { modelo: 'haiku', esforco: 'medio' });

    for (const t of [simples, complexa, escolhida]) {
      await c.http.post(rota(c, t.id)).set(c.amb.auth).expect(201);
      await rodarAteParar(c, t.id);
    }
    expect(c.fake.opcoesRecebidas.map((o) => [o.modelo, o.esforco])).toEqual([
      ['sonnet', 'low'],
      ['opus', 'high'],
      ['haiku', 'medium'],
    ]);
    const s = SessaoDetalhe.parse(
      (await c.http.get(rota(c, simples.id)).set(c.amb.auth).expect(200)).body,
    );
    expect(s.sessao).toMatchObject({ modelo: 'sonnet', esforco: 'baixo' });
  });

  it('modelo e esforço ficam fixos na conversa: mudar a tarefa depois não muda a conversa que já existe, nem ao retomar', async () => {
    const fake = new FakeProvider(ROTEIRO);
    const c = await cenario(fake);
    const t = await criarTarefa(c, 'simples');
    await c.http.post(rota(c, t.id)).set(c.amb.auth).expect(201);
    await rodarAteParar(c, t.id);

    const mudada = TarefaDetalhe.parse(
      (
        await c.http
          .patch(`/projetos/${c.projetoId}/tarefas/${t.id}/economia`)
          .set(c.amb.auth)
          .send({ modelo: 'opus' })
          .expect(200)
      ).body,
    );
    expect(mudada.tarefa).toMatchObject({ modelo: 'opus', esforco: null });
    await c.http
      .patch(`/projetos/${c.projetoId}/tarefas/${t.id}/economia`)
      .set(c.amb.auth)
      .send({ modelo: 'gpt' })
      .expect(400);

    // Reinicia o daemon: a conversa retoma com o modelo do começo.
    await c.amb.fecharApp();
    const fake2 = new FakeProvider(ROTEIRO);
    const r = await abrir(fake2, c.amb);
    await r.http
      .post(`${rota(c, t.id)}/mensagens`)
      .set(r.amb.auth)
      .send({ texto: 'continue' })
      .expect(200);
    await rodarAteParar({ ...r, projetoId: c.projetoId }, t.id);
    expect(fake2.opcoesRecebidas.map((o) => [o.modelo, o.esforco])).toEqual([['sonnet', 'low']]);
  });
});

describe('registro de uso', () => {
  it('uma linha por etapa e modelo; a soma bate com o custo da conversa e não infla ao retomar depois de reiniciar', async () => {
    const fake = new FakeProvider(ROTEIRO);
    const c = await cenario(fake);
    const t = await criarTarefa(c, 'media');
    await c.http.post(rota(c, t.id)).set(c.amb.auth).expect(201);
    const s1 = await rodarAteParar(c, t.id);
    expect(s1.sessao.custoUsd).toBeCloseTo(0.001);

    const banco = c.amb.app.get<Banco>(BANCO);
    const linhas = banco.select().from(registrosUso).all();
    expect(new Set(linhas.map((l) => l.etapa)).size).toBeGreaterThan(1);
    expect(
      linhas.every(
        (l) =>
          l.modelo === 'sonnet' &&
          l.esforco === 'medio' &&
          l.tipoTarefa === 'bug' &&
          l.complexidade === 'media',
      ),
    ).toBe(true);
    expect(linhas.every((l) => l.resultado === 'sucesso')).toBe(true);
    expect(linhas.reduce((a, l) => a + l.custoUsd, 0)).toBeCloseTo(0.001);
    expect(linhas.reduce((a, l) => a + l.tokensEntrada, 0)).toBe(100);

    // Reinicia: o FakeProvider novo recebe o acumulado salvo e só a diferença conta.
    await c.amb.fecharApp();
    const fake2 = new FakeProvider(ROTEIRO);
    const r = await abrir(fake2, c.amb);
    await r.http
      .post(`${rota(c, t.id)}/mensagens`)
      .set(r.amb.auth)
      .send({ texto: 'mais uma' })
      .expect(200);
    const s2 = await rodarAteParar({ ...r, projetoId: c.projetoId }, t.id);
    expect(fake2.opcoesRecebidas[0]?.usoAcumulado).toEqual({
      sonnet: {
        tokensEntrada: 100,
        tokensSaida: 20,
        tokensCacheLido: 0,
        tokensCacheCriado: 0,
        usd: 0.001,
      },
    });
    expect(s2.sessao.custoUsd).toBeCloseTo(0.002);
    const banco2 = r.amb.app.get<Banco>(BANCO);
    expect(
      banco2
        .select()
        .from(registrosUso)
        .all()
        .reduce((a, l) => a + l.custoUsd, 0),
    ).toBeCloseTo(0.002);

    // Consumo agrupado.
    const porEtapa = RespostaUso.parse(
      (await r.http.get('/uso?agrupar=etapa&dias=7').set(r.amb.auth).expect(200)).body,
    );
    expect(porEtapa.total.custoUsd).toBeCloseTo(0.002);
    expect(porEtapa.grupos.map((g) => g.chave)).toContain('testes');
    const porProjeto = RespostaUso.parse(
      (await r.http.get('/uso?agrupar=projeto').set(r.amb.auth).expect(200)).body,
    );
    expect(porProjeto.grupos).toEqual([
      expect.objectContaining({ chave: c.projetoId, rotulo: 'loja' }),
    ]);
    await r.http.get('/uso?agrupar=nada').set(r.amb.auth).expect(400);

    // Contexto da conversa (anel interno).
    expect(s2.sessao.contextoJanela).toBe(200_000);
    expect(s2.sessao.contextoTokens).toBeGreaterThan(0);
  });

  it('etapas contam as tentativas (1 = feita de primeira)', async () => {
    const c = await cenario();
    const t = await criarTarefa(c, 'simples');
    await c.http.post(rota(c, t.id)).set(c.amb.auth).expect(201);
    await rodarAteParar(c, t.id);
    const d = TarefaDetalhe.parse(
      (await c.http.get(`/projetos/${c.projetoId}/tarefas/${t.id}`).set(c.amb.auth).expect(200))
        .body,
    );
    expect(Object.fromEntries(d.etapas.map((e) => [e.etapa, e.tentativas]))).toEqual({
      estudo: 1,
      execucao: 1,
      revisao: 0,
      testes: 1,
    });
  });
});

describe('limites das contas', () => {
  it('as janelas de 5 horas e semanal aparecem depois da primeira resposta; o aviso de 80% sai uma vez por ciclo', async () => {
    const fake = new FakeProvider(ROTEIRO);
    const c = await cenario(fake);
    const vazio = RespostaLimites.parse(
      (await c.http.get('/limites').set(c.amb.auth).expect(200)).body,
    );
    expect(vazio.contas[0]?.janelas).toEqual([]);

    const cinco = hora(2);
    fake.limites = [
      { janela: 'five_hour', utilizacao: 0.42, renovaEm: cinco, status: 'allowed' },
      { janela: 'seven_day', utilizacao: 0.1, renovaEm: hora(72), status: 'allowed' },
    ];
    const t1 = await criarTarefa(c, 'simples');
    await c.http.post(rota(c, t1.id)).set(c.amb.auth).expect(201);
    await rodarAteParar(c, t1.id);

    const r = RespostaLimites.parse(
      (await c.http.get('/limites').set(c.amb.auth).expect(200)).body,
    );
    const conta = r.contas[0]!;
    expect(conta.janelas.map((j) => [j.janela, j.utilizacao, j.origem])).toEqual([
      ['five_hour', 0.42, 'sessao'],
      ['seven_day', 0.1, 'sessao'],
    ]);
    expect(conta.janelas[0]?.ritmo).toBeCloseTo(0.42 / 0.6);
    expect(conta.custo5h).toBeCloseTo(0.001);
    expect(c.eventos.some((e) => e.tipo === 'limites.atualizados')).toBe(true);
    expect(c.eventos.some((e) => e.tipo === 'limites.alerta')).toBe(false);

    // Passa de 80% duas vezes no mesmo ciclo: um aviso só.
    fake.limites = [
      { janela: 'five_hour', utilizacao: 0.85, renovaEm: cinco, status: 'allowed_warning' },
    ];
    for (const n of [1, 2]) {
      const t = await criarTarefa(c, 'simples');
      await c.http.post(rota(c, t.id)).set(c.amb.auth).expect(201);
      await rodarAteParar(c, t.id);
      expect(c.eventos.filter((e) => e.tipo === 'limites.alerta')).toHaveLength(1);
      void n;
    }
    expect(c.eventos.find((e) => e.tipo === 'limites.alerta')).toMatchObject({
      janela: 'five_hour',
      limiar: 80,
      nome: 'Claude Code (padrão)',
    });
  });

  it('"Atualizar agora" grava a amostra da verificação e o uso da chamada', async () => {
    const fake = new FakeProvider(ROTEIRO);
    fake.limites = [{ janela: 'five_hour', utilizacao: 0.3, renovaEm: hora(4), status: 'allowed' }];
    const c = await cenario(fake);
    const contaId = RespostaLimites.parse(
      (await c.http.get('/limites').set(c.amb.auth).expect(200)).body,
    ).contas[0]!.contaId;
    const l = LimitesConta.parse(
      (await c.http.post(`/contas/${contaId}/limites/atualizar`).set(c.amb.auth).expect(200)).body,
    );
    expect(l.janelas).toMatchObject([
      { janela: 'five_hour', utilizacao: 0.3, origem: 'verificacao' },
    ]);
    expect(fake.verificacoes).toHaveLength(1);
    const uso = RespostaUso.parse(
      (await c.http.get('/uso?agrupar=etapa').set(c.amb.auth).expect(200)).body,
    );
    expect(uso.grupos).toEqual([
      expect.objectContaining({ chave: 'verificacao-limites', custoUsd: 0.0003 }),
    ]);
    await c.http
      .post('/contas/00000000-0000-4000-8000-000000000000/limites/atualizar')
      .set(c.amb.auth)
      .expect(404);
  });

  it('estimativa: avisa quando o limite restante provavelmente não basta', async () => {
    const fake = new FakeProvider(ROTEIRO);
    const c = await cenario(fake);
    const t = await criarTarefa(c, 'complexa');
    const sem = EstimativaTarefa.parse(
      (
        await c.http
          .get(`/projetos/${c.projetoId}/tarefas/${t.id}/estimativa`)
          .set(c.amb.auth)
          .expect(200)
      ).body,
    );
    expect(sem).toMatchObject({ custoUsd: 5, baseadoEm: 0, basta: null });

    // Duas amostras no mesmo ciclo com custo entre elas: 0,001 US$ subiu a janela em 0,5 → 5 US$ não cabem.
    const ciclo = hora(3);
    fake.limites = [{ janela: 'five_hour', utilizacao: 0.2, renovaEm: ciclo, status: 'allowed' }];
    const a = await criarTarefa(c, 'simples');
    await c.http.post(rota(c, a.id)).set(c.amb.auth).expect(201);
    await rodarAteParar(c, a.id);
    fake.limites = [{ janela: 'five_hour', utilizacao: 0.7, renovaEm: ciclo, status: 'allowed' }];
    const b = await criarTarefa(c, 'simples');
    await c.http.post(rota(c, b.id)).set(c.amb.auth).expect(201);
    await rodarAteParar(c, b.id);

    const e = EstimativaTarefa.parse(
      (
        await c.http
          .get(`/projetos/${c.projetoId}/tarefas/${t.id}/estimativa`)
          .set(c.amb.auth)
          .expect(200)
      ).body,
    );
    expect(e).toMatchObject({ janela: 'five_hour', utilizacao: 0.7, basta: false });
  });
});

describe('servidores MCP por tarefa', () => {
  it('servidores vistos entram no projeto; os fora da lista vão desligados na conversa', async () => {
    const fake = new FakeProvider(ROTEIRO);
    fake.mcps = ['playwright', 'github'];
    const c = await cenario(fake);
    const t1 = await criarTarefa(c, 'simples');
    await c.http.post(rota(c, t1.id)).set(c.amb.auth).expect(201);
    await rodarAteParar(c, t1.id);
    expect(fake.opcoesRecebidas[0]?.mcpsDesligados).toEqual([]);

    const mcps = McpsProjeto.parse(
      (await c.http.get(`/projetos/${c.projetoId}/mcps`).set(c.amb.auth).expect(200)).body,
    );
    expect(mcps).toEqual({ vistos: ['github', 'playwright'], padrao: null, conjuntoPadrao: null });

    // Padrão do projeto: só o navegador.
    await c.http
      .put(`/projetos/${c.projetoId}/mcps`)
      .set(c.amb.auth)
      .send({ padrao: ['playwright', 'bayeux'] })
      .expect(200);
    const t2 = await criarTarefa(c, 'simples');
    await c.http.post(rota(c, t2.id)).set(c.amb.auth).expect(201);
    await rodarAteParar(c, t2.id);
    expect(fake.opcoesRecebidas[1]?.mcpsDesligados).toEqual(['github']);

    // A tarefa escolhe outra lista.
    const t3 = await criarTarefa(c, 'simples', { mcps: [] });
    await c.http.post(rota(c, t3.id)).set(c.amb.auth).expect(201);
    await rodarAteParar(c, t3.id);
    expect(fake.opcoesRecebidas[2]?.mcpsDesligados).toEqual(['github', 'playwright']);
  });

  it('conjuntos salvos valem para todos os projetos; o padrão liga só o conjunto nos projetos sem lista própria', async () => {
    const fake = new FakeProvider(ROTEIRO);
    fake.mcps = ['playwright', 'github'];
    const c = await cenario(fake);
    const t1 = await criarTarefa(c, 'simples');
    await c.http.post(rota(c, t1.id)).set(c.amb.auth).expect(201);
    await rodarAteParar(c, t1.id);

    expect((await c.http.get('/mcps/conjuntos').set(c.amb.auth).expect(200)).body).toEqual({
      conjuntos: [],
      padrao: null,
    });
    await c.http
      .put('/mcps/conjuntos')
      .set(c.amb.auth)
      .send({
        conjuntos: [
          { id: 'a', nome: 'X', mcps: [] },
          { id: 'b', nome: 'x', mcps: [] },
        ],
        padrao: null,
      })
      .expect(400);
    await c.http
      .put('/mcps/conjuntos')
      .set(c.amb.auth)
      .send({ conjuntos: [], padrao: 'nao-existe' })
      .expect(400);
    const salvos = (
      await c.http
        .put('/mcps/conjuntos')
        .set(c.amb.auth)
        .send({
          conjuntos: [
            { id: 'front', nome: 'Front com navegador', mcps: ['playwright', 'bayeux'] },
            { id: 'nada', nome: 'Nada', mcps: [] },
          ],
          padrao: 'front',
        })
        .expect(200)
    ).body;
    expect(salvos.conjuntos[0]).toEqual({
      id: 'front',
      nome: 'Front com navegador',
      mcps: ['playwright'],
    });

    const mcps = McpsProjeto.parse(
      (await c.http.get(`/projetos/${c.projetoId}/mcps`).set(c.amb.auth).expect(200)).body,
    );
    expect(mcps).toMatchObject({ padrao: null, conjuntoPadrao: { id: 'front' } });
    const t2 = await criarTarefa(c, 'simples');
    await c.http.post(rota(c, t2.id)).set(c.amb.auth).expect(201);
    await rodarAteParar(c, t2.id);
    expect(fake.opcoesRecebidas[1]?.mcpsDesligados).toEqual(['github']);

    // A lista do projeto vence o conjunto padrão.
    await c.http
      .put(`/projetos/${c.projetoId}/mcps`)
      .set(c.amb.auth)
      .send({ padrao: ['github'] })
      .expect(200);
    const t3 = await criarTarefa(c, 'simples');
    await c.http.post(rota(c, t3.id)).set(c.amb.auth).expect(201);
    await rodarAteParar(c, t3.id);
    expect(fake.opcoesRecebidas[2]?.mcpsDesligados).toEqual(['playwright']);
  });
});

describe('pausar e compactar', () => {
  it('grava o resumo na pasta da tarefa, conta o uso e a conversa continua depois', async () => {
    const fake = new FakeProvider(ROTEIRO);
    const c = await cenario(fake);
    const t = await criarTarefa(c, 'simples');
    await c.http
      .post(`${rota(c, t.id)}/pausar`)
      .set(c.amb.auth)
      .expect(404);
    await c.http.post(rota(c, t.id)).set(c.amb.auth).expect(201);
    await rodarAteParar(c, t.id);

    const s = SessaoDetalhe.parse(
      (
        await c.http
          .post(`${rota(c, t.id)}/pausar`)
          .set(c.amb.auth)
          .expect(200)
      ).body,
    );
    expect(fake.compactacoes).toHaveLength(1);
    expect(s.sessao.custoUsd).toBeCloseTo(0.002);
    expect(s.mensagens.at(-1)?.conteudo).toMatchObject({
      papel: 'sistema',
      texto: expect.stringMatching(/resumo-sessao\.md/),
    });
    const { readFile } = await import('node:fs/promises');
    const pasta = join(c.amb.dirProjetos, 'loja', t.pasta);
    expect(await readFile(join(pasta, 'resumo-sessao.md'), 'utf8')).toMatch(
      /Resumo simulado da conversa/,
    );

    await c.http
      .post(`${rota(c, t.id)}/mensagens`)
      .set(c.amb.auth)
      .send({ texto: 'segue' })
      .expect(200);
    const depois = await rodarAteParar(c, t.id);
    expect(depois.sessao.custoUsd).toBeCloseTo(0.003);
  });
});

describe('BAYEUX_FAKE_LIMITES', () => {
  it('vira as janelas de 5 horas e semanal do agente simulado', () => {
    const agora = Date.parse('2026-12-13T12:00:00.000Z');
    expect(limitesFalsos('0.42,0.10', agora)).toEqual([
      {
        janela: 'five_hour',
        utilizacao: 0.42,
        renovaEm: '2026-12-13T14:00:00.000Z',
        status: 'allowed',
      },
      {
        janela: 'seven_day',
        utilizacao: 0.1,
        renovaEm: '2026-12-16T12:00:00.000Z',
        status: 'allowed',
      },
    ]);
    expect(limitesFalsos('0.5', agora)).toHaveLength(1);
    expect(limitesFalsos('', agora)).toBeNull();
    expect(limitesFalsos('abc', agora)).toBeNull();
  });
});
