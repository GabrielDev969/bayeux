import { describe, expect, it } from 'vitest';
import {
  areasDaTarefa,
  Equipe,
  equipeParaYaml,
  etapaRoda,
  globParaRegex,
  MODELOS_EQUIPE,
  EQUIPE_PADRAO,
  escalar,
  etapaDeRetorno,
  expandirPorRepositorio,
  modeloMenor,
  proximaEtapa,
  resolverEquipe,
  rotearEtapa,
  validarEquipe,
} from '../src/index.js';

const yamlWebJs = {
  nome: 'web-js',
  linguagens: ['js', 'ts'],
  etapas: [
    { estudo: { agente: 'analista' } },
    { execucao: { agente: 'dev-fullstack-ts' } },
    { revisao: { agente: 'revisor-js', se_reprovar: 'execucao' } },
    { testes: { agente: 'testador-jest', se_falhar: 'execucao' } },
  ],
  max_paralelo: 3,
  orcamento_por_tarefa_usd: 2,
  max_retornos: 3,
};

describe('definição de equipe', () => {
  it('normaliza o YAML da especificação', () => {
    const r = validarEquipe(yamlWebJs);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.equipe.etapas).toEqual([
      { etapa: 'estudo', nome: 'Estudo', tipo: 'leitura', entregavel: 'estudo.md', agente: 'analista' },
      { etapa: 'execucao', nome: 'Execução', tipo: 'escrita', entregavel: 'execucao.md', agente: 'dev-fullstack-ts' },
      { etapa: 'revisao', nome: 'Revisão', tipo: 'julgamento', entregavel: 'revisao.md', agente: 'revisor-js', seReprovar: 'execucao' },
      { etapa: 'testes', nome: 'Testes', tipo: 'teste', entregavel: 'testes.md', agente: 'testador-jest', seFalhar: 'execucao' },
    ]);
    expect(r.equipe.maxParalelo).toBe(3);
    expect(r.equipe.orcamentoPorTarefaUsd).toBe(2);
    expect(r.equipe.maxRetornos).toBe(3);
  });

  it('usa padrões para os limites ausentes', () => {
    const r = validarEquipe({ nome: 'mini', etapas: [{ execucao: { agente: 'dev' } }] });
    expect(r.ok && r.equipe).toMatchObject({ maxParalelo: 3, orcamentoPorTarefaUsd: null, maxRetornos: 3 });
  });

  it('recusa retorno para etapa posterior ou inexistente, etapa repetida e etapa desconhecida', () => {
    const depois = validarEquipe({
      nome: 'x',
      etapas: [{ revisao: { agente: 'r', se_reprovar: 'testes' } }, { testes: { agente: 't' } }],
    });
    expect(depois.ok).toBe(false);
    const repetida = validarEquipe({ nome: 'x', etapas: [{ estudo: { agente: 'a' } }, { estudo: { agente: 'b' } }] });
    expect(repetida.ok).toBe(false);
    // Etapa própria sem tipo não passa.
    const semTipo = validarEquipe({ nome: 'x', etapas: [{ execucao: { agente: 'd' } }, { deploy: { agente: 'a' } }] });
    expect(semTipo.ok).toBe(false);
    const duasChaves = validarEquipe({ nome: 'x', etapas: [{ estudo: { agente: 'a' }, execucao: { agente: 'b' } }] });
    expect(duasChaves.ok).toBe(false);
  });

  it('etapas próprias com tipo, nome, entregável, condição e instruções', () => {
    const r = validarEquipe({
      nome: 'com-ux',
      etapas: [
        { execucao: { agente: 'dev' } },
        {
          ux: {
            tipo: 'julgamento',
            nome: 'UX e acessibilidade',
            agente: 'revisor-ux',
            se_reprovar: 'execucao',
            quando: { caminhos: ['apps/web/**'] },
            instrucoes: 'Confira o contraste.',
          },
        },
        { docs: { tipo: 'escrita', agente: 'redator', entregavel: 'documentacao.md' } },
      ],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.equipe.etapas[1]).toEqual({
      etapa: 'ux',
      nome: 'UX e acessibilidade',
      tipo: 'julgamento',
      entregavel: 'ux.md',
      agente: 'revisor-ux',
      seReprovar: 'execucao',
      quando: { caminhos: ['apps/web/**'] },
      instrucoes: 'Confira o contraste.',
    });
    expect(r.equipe.etapas[2]).toMatchObject({ nome: 'Docs', entregavel: 'documentacao.md' });
    // Ida e volta pelo formato do YAML (o editor visual grava assim).
    const volta = validarEquipe(equipeParaYaml(r.equipe));
    expect(volta.ok && volta.equipe).toEqual(r.equipe);
  });

  it('recusa as combinações que quebram o fluxo', () => {
    const erro = (etapas: unknown[]) => {
      const r = validarEquipe({ nome: 'x', etapas });
      return r.ok ? '' : r.erros.join(' | ');
    };
    expect(erro([{ estudo: { agente: 'a' } }])).toMatch(/pelo menos uma etapa de escrita/);
    expect(erro([{ estudo: { agente: 'a', tipo: 'escrita' } }])).toMatch(/sempre do tipo leitura/);
    expect(erro([{ execucao: { agente: 'd' } }, { ux: { agente: 'u', tipo: 'leitura', se_reprovar: 'execucao' } }])).toMatch(/só etapas do tipo julgamento/);
    expect(erro([{ estudo: { agente: 'a' } }, { execucao: { agente: 'd' } }, { revisao: { agente: 'r', se_reprovar: 'estudo' } }])).toMatch(/etapa de escrita/);
    expect(erro([{ execucao: { agente: 'd', quando: { complexidade: ['complexa'] } } }, { revisao: { agente: 'r', se_reprovar: 'execucao' } }])).toMatch(/precisa rodar sempre/);
    expect(erro([{ execucao: { agente: 'd' } }, { pedido: { agente: 'x', tipo: 'leitura' } }])).toMatch(/já está em uso/);
    expect(erro([{ execucao: { agente: 'd' } }, { ux: { agente: 'u', tipo: 'leitura', entregavel: '../fora.md' } }])).toMatch(/nome de arquivo/);
    expect(erro([{ execucao: { agente: 'd', campo: 1 } }])).not.toBe('');
  });

  it('os modelos de equipe são válidos', () => {
    for (const m of Object.values(MODELOS_EQUIPE)) expect(validarEquipe(equipeParaYaml(m.equipe)).ok).toBe(true);
    expect(MODELOS_EQUIPE.enxuta.equipe.etapas.map((e) => e.agente)).toEqual(['dev-completo', 'revisor']);
  });

  it('condição da etapa: complexidade, tipo e caminhos (glob)', () => {
    const t = { complexidade: 'media' as const, tipo: 'bug' as const, arquivos: ['apps/web/app/page.tsx'] };
    expect(etapaRoda({}, t)).toEqual({ roda: true });
    expect(etapaRoda({ quando: { complexidade: ['complexa'] } }, t)).toMatchObject({ roda: false, motivo: expect.stringMatching(/complexa/) });
    expect(etapaRoda({ quando: { tipos: ['bug', 'melhoria'] } }, t).roda).toBe(true);
    expect(etapaRoda({ quando: { caminhos: ['apps/web/**'] } }, t).roda).toBe(true);
    expect(etapaRoda({ quando: { caminhos: ['src/auth/**'] } }, t).roda).toBe(false);
    expect(globParaRegex('**/*.ts').test('a/b/c.ts')).toBe(true);
    expect(globParaRegex('**/*.ts').test('c.ts')).toBe(true);
    expect(globParaRegex('src/*.ts').test('src/a/b.ts')).toBe(false);
    expect(globParaRegex('src/?.ts').test('src/a.ts')).toBe(true);
  });

  it('equipe gravada antes dos tipos ganha nome, tipo e entregável ao ler', () => {
    const antiga = Equipe.parse({ ...EQUIPE_PADRAO, etapas: [{ etapa: 'execucao', agente: 'dev' }, { etapa: 'revisao', agente: 'r', seReprovar: 'execucao' }] });
    expect(antiga.etapas[1]).toMatchObject({ nome: 'Revisão', tipo: 'julgamento', entregavel: 'revisao.md' });
  });

  it('a equipe padrão passa por estudo, execução, revisão e testes, com retornos para a execução', () => {
    expect(EQUIPE_PADRAO.etapas.map((e) => e.etapa)).toEqual(['estudo', 'execucao', 'revisao', 'testes']);
    expect(resolverEquipe(null)).toBe(EQUIPE_PADRAO);
  });
});

describe('passagem do bastão', () => {
  const r = validarEquipe(yamlWebJs);
  if (!r.ok) throw new Error('equipe inválida');
  const eq = r.equipe;

  it('próxima etapa em ordem; depois da última, nenhuma', () => {
    expect(proximaEtapa(eq, 'estudo')).toBe('execucao');
    expect(proximaEtapa(eq, 'testes')).toBeNull();
  });

  it('reprovação volta para a etapa declarada; sem declaração, não volta', () => {
    expect(etapaDeRetorno(eq, 'revisao')).toBe('execucao');
    expect(etapaDeRetorno(eq, 'testes')).toBe('execucao');
    expect(etapaDeRetorno(eq, 'estudo')).toBeNull();
  });
});

describe('equipe numa tarefa com vários repositórios (v0.12)', () => {
  it('expande só as etapas de escrita, uma por repositório, na ordem', () => {
    const eq = expandirPorRepositorio(EQUIPE_PADRAO, ['backend', 'frontend']);
    expect(eq.etapas.map((e) => e.etapa)).toEqual(['estudo', 'execucao@backend', 'execucao@frontend', 'revisao', 'testes']);
    expect(eq.etapas.map((e) => e.repo ?? null)).toEqual([null, 'backend', 'frontend', null, null]);
    expect(eq.etapas[1]).toMatchObject({ tipo: 'escrita', agente: 'dev', nome: 'Execução · backend', entregavel: 'execucao-backend.md' });
    expect(eq.etapas[2]).toMatchObject({ entregavel: 'execucao-frontend.md' });
    // Retornos apontam para a primeira cópia.
    expect(eq.etapas[3]!.seReprovar).toBe('execucao@backend');
    expect(eq.etapas[4]!.seFalhar).toBe('execucao@backend');
    // A equipe expandida continua válida no schema (vai como snapshot para a orquestração).
    expect(Equipe.parse(eq)).toEqual(eq);
  });

  it('com um repositório devolve a equipe igual', () => {
    expect(expandirPorRepositorio(EQUIPE_PADRAO, ['backend'])).toBe(EQUIPE_PADRAO);
    expect(expandirPorRepositorio(EQUIPE_PADRAO, [])).toBe(EQUIPE_PADRAO);
  });

  it('retorno vai para a cópia do repositório reprovado', () => {
    const eq = expandirPorRepositorio(EQUIPE_PADRAO, ['infra', 'backend', 'frontend']);
    expect(etapaDeRetorno(eq, 'revisao', ['frontend'])).toBe('execucao@frontend');
    // Vários: a primeira cópia na ordem da tarefa.
    expect(etapaDeRetorno(eq, 'revisao', ['frontend', 'backend'])).toBe('execucao@backend');
    // Sem repositórios (ou nenhum conhecido): a primeira cópia.
    expect(etapaDeRetorno(eq, 'revisao')).toBe('execucao@infra');
    expect(etapaDeRetorno(eq, 'testes', ['outro'])).toBe('execucao@infra');
  });

  it('entregáveis das cópias nunca se repetem (sufixo igual, corte em 60 letras, entregável de outra etapa)', () => {
    const r = validarEquipe({
      nome: 'x',
      etapas: [{ execucao: { agente: 'dev' } }, { notas: { agente: 'dev', tipo: 'leitura', entregavel: 'execucao-web.md' } }],
    });
    if (!r.ok) throw new Error(r.erros.join(' '));
    const longo = `repo-${'a'.repeat(70)}`;
    const eq = expandirPorRepositorio(r.equipe, ['web', 'api.v1', 'api_v1', longo, `${longo}b`]);
    const nomes = eq.etapas.map((e) => e.entregavel);
    expect(new Set(nomes).size).toBe(nomes.length);
    expect(nomes.slice(0, 5)).toEqual([
      'execucao-web-2.md',
      'execucao-api-v1.md',
      'execucao-api-v1-2.md',
      `execucao-${longo}`.slice(0, 60) + '.md',
      `execucao-${longo}`.slice(0, 58) + '-2.md',
    ]);
    // Continua válida no schema.
    expect(Equipe.parse(eq)).toEqual(eq);
  });

  it('o @ é reservado para as cópias: o equipe.yaml não usa', () => {
    const r = validarEquipe({ nome: 'x', etapas: [{ 'execucao@api': { agente: 'dev' } }] });
    expect(r.ok).toBe(false);
  });
});

describe('escalada e modelo menor', () => {
  it('sobe o esforço até alto, depois o modelo', () => {
    expect(escalar({ modelo: 'sonnet', esforco: 'baixo' }, 1)).toEqual({ modelo: 'sonnet', esforco: 'medio' });
    expect(escalar({ modelo: 'sonnet', esforco: 'baixo' }, 2)).toEqual({ modelo: 'sonnet', esforco: 'alto' });
    expect(escalar({ modelo: 'sonnet', esforco: 'alto' }, 1)).toEqual({ modelo: 'opus', esforco: 'alto' });
    expect(escalar({ modelo: 'opus', esforco: 'alto' }, 3)).toEqual({ modelo: 'opus', esforco: 'alto' });
    expect(escalar({ modelo: 'haiku', esforco: 'muito-alto' }, 1)).toEqual({ modelo: 'sonnet', esforco: 'muito-alto' });
    expect(escalar({ modelo: 'sonnet', esforco: 'medio' }, 0)).toEqual({ modelo: 'sonnet', esforco: 'medio' });
  });

  it('modelo menor desce um degrau; haiku fica', () => {
    expect(modeloMenor('opus')).toBe('sonnet');
    expect(modeloMenor('sonnet')).toBe('haiku');
    expect(modeloMenor('haiku')).toBe('haiku');
    expect(modeloMenor('fable')).toBe('opus');
  });

  it('roteia a etapa: agente define, senão a complexidade; escalada a cada duas falhas; perto do limite, rotineira desce', () => {
    const base = { complexidade: 'media' as const, escolha: null, falhas: 0, pertoDoLimite: false };
    expect(rotearEtapa({ ...base, etapa: 'estudo', tipo: 'leitura', agente: { modelo: 'haiku', esforco: 'baixo' } })).toMatchObject({
      modelo: 'haiku',
      esforco: 'baixo',
      degrau: 0,
    });
    expect(rotearEtapa({ ...base, etapa: 'execucao', tipo: 'escrita', agente: { modelo: null, esforco: null } })).toMatchObject({
      modelo: 'sonnet',
      esforco: 'medio',
    });
    expect(
      rotearEtapa({ ...base, etapa: 'execucao', tipo: 'escrita', agente: { modelo: null, esforco: null }, falhas: 2 }),
    ).toMatchObject({ modelo: 'sonnet', esforco: 'alto', degrau: 1 });
    expect(
      rotearEtapa({ ...base, etapa: 'execucao', tipo: 'escrita', agente: { modelo: null, esforco: null }, escolha: { modelo: 'opus', esforco: null } }),
    ).toMatchObject({ modelo: 'opus' });
    expect(
      rotearEtapa({ ...base, etapa: 'testes', tipo: 'teste', agente: { modelo: 'sonnet', esforco: 'baixo' }, pertoDoLimite: true }),
    ).toMatchObject({ modelo: 'haiku', reduzido: true });
    expect(
      rotearEtapa({ ...base, etapa: 'execucao', tipo: 'escrita', agente: { modelo: 'sonnet', esforco: 'medio' }, pertoDoLimite: true }),
    ).toMatchObject({ modelo: 'sonnet', reduzido: false });
    // Estudo de tarefa simples desce um modelo; nas outras complexidades, fica o do agente.
    expect(rotearEtapa({ ...base, complexidade: 'simples', etapa: 'estudo', tipo: 'leitura', agente: { modelo: 'sonnet', esforco: 'medio' } })).toMatchObject({
      modelo: 'haiku',
    });
    expect(rotearEtapa({ ...base, complexidade: 'media', etapa: 'estudo', tipo: 'leitura', agente: { modelo: 'sonnet', esforco: 'medio' } })).toMatchObject({
      modelo: 'sonnet',
    });
  });
});

describe('áreas do grafo', () => {
  const modulos = [
    { nome: 'checkout', pasta: 'apps/api/src/checkout' },
    { nome: 'usuarios', pasta: 'apps/api/src/usuarios' },
  ];

  it('arquivo dentro de um módulo vira o módulo; fora, a pasta do arquivo', () => {
    expect(areasDaTarefa(['apps/api/src/checkout/checkout.service.ts'], modulos)).toEqual(['modulo:checkout']);
    expect(areasDaTarefa(['apps/web/app/carrinho/page.tsx', 'apps/web/app/carrinho/x.tsx'], modulos)).toEqual([
      'pasta:apps/web/app/carrinho',
    ]);
    expect(areasDaTarefa(['README.md'], modulos)).toEqual(['pasta:.']);
    expect(areasDaTarefa([], modulos)).toEqual([]);
  });

  it('não confunde prefixo de nome com pasta', () => {
    expect(areasDaTarefa(['apps/api/src/checkout-v2/a.ts'], modulos)).toEqual(['pasta:apps/api/src/checkout-v2']);
  });
});
