import type { Coluna, ColunaDaTarefa, QuadroBoard, Tarefa } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import {
  agruparPorColuna,
  colunasDiferentes,
  envioPendente,
  estadoDiverge,
  juntarTarefa,
  moverParaColuna,
  quadroDaTarefa,
  quadroInicial,
  soLeitura,
  tarefasDoQuadro,
} from '@/tarefas/quadro';
import {
  diaMes,
  labelsDoCartao,
  labelsDoTexto,
  opcoesDosCampos,
  pontosDoTexto,
} from '@/tarefas/campos';

const LOCAL = '00000000-0000-4000-8000-0000000000a1';
const GITHUB = '00000000-0000-4000-8000-0000000000a2';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const coluna = (n: number, quadroId: string, papel: Coluna['papel'], ordem = n): Coluna => ({
  id: id(100 + n),
  quadroId,
  nome: `Col ${n}`,
  cor: 'na-fila',
  ordem,
  papel,
  opcaoId: null,
});

const quadro = (qid: string, tipo: 'local' | 'github', colunas: Coluna[], ordem = 0) =>
  ({
    id: qid,
    tipo,
    nome: tipo === 'local' ? 'Só no Bayeux' : 'Wave Painel',
    ordem,
    colunas,
  }) as QuadroBoard;

const linha = (
  quadroId: string,
  colunaId: string,
  porRepositorio: ColunaDaTarefa['porRepositorio'] = [],
): ColunaDaTarefa => ({
  quadroId,
  colunaId,
  mudadaEm: '2026-12-15T10:00:00.000Z',
  origem: 'usuario',
  porRepositorio,
});

const tarefa = (
  n: number,
  status: Tarefa['status'] = 'na-fila',
  colunas: ColunaDaTarefa[] = [],
): Tarefa => ({
  id: id(n),
  projetoId: '00000000-0000-4000-8000-0000000000aa',
  numero: n,
  codigo: `T-00${n}`,
  titulo: `Tarefa ${n}`,
  tipo: 'bug',
  status,
  complexidade: 'media',
  complexidadeSugerida: 'media',
  locais: [],
  detalhes: { tipo: 'bug', atual: 'a', esperado: 'b', passos: '', logs: '', criterios: [] },
  prompt: '# Tarefa',
  pasta: `.bayeux/tarefas/T-00${n}`,
  contaId: null,
  modelo: null,
  esforco: null,
  mcps: null,
  origem: null,
  equipe: null,
  urgente: false,
  repositorios: [],
  campos: {
    labels: [],
    inicio: null,
    entrega: null,
    prioridade: null,
    tamanho: null,
    pontos: null,
    tipoNoBoard: null,
  },
  colunas,
  issues: [],
  camposDoBoard: [],
  raiz: null,
  filhas: [],
  avisoBoard: null,
  criadaEm: '2026-12-13T10:00:00.000Z',
  atualizadaEm: '2026-12-13T10:00:00.000Z',
});

// Quadro local: Pronto (ordem 0, papel pronto) vem antes de Na fila, para provar que "primeira esperando" é pelo papel.
const pronto = coluna(1, LOCAL, 'pronto', 0);
const naFila = coluna(2, LOCAL, 'esperando', 1);
const outraFila = coluna(3, LOCAL, 'esperando', 2);
const local = quadro(LOCAL, 'local', [outraFila, naFila, pronto]);
const ready = coluna(4, GITHUB, 'esperando', 0);
const doing = coluna(5, GITHUB, 'trabalhando', 1);
const board = quadro(GITHUB, 'github', [ready, doing], 1);

describe('quadro por colunas', () => {
  it('agrupa por coluna em ordem de número; tarefa sem linha cai na primeira coluna esperando', () => {
    const g = agruparPorColuna(
      [
        tarefa(3, 'na-fila', [linha(LOCAL, naFila.id)]),
        tarefa(1),
        tarefa(2, 'pronto', [linha(LOCAL, pronto.id)]),
      ],
      local,
    );
    expect(Object.keys(g).sort()).toEqual([naFila.id, outraFila.id, pronto.id].sort());
    expect(g[naFila.id]!.map((t) => t.numero)).toEqual([1, 3]);
    expect(g[pronto.id]!.map((t) => t.numero)).toEqual([2]);
    expect(g[outraFila.id]).toEqual([]);
  });

  it('linha numa coluna que não existe mais também cai na primeira esperando', () => {
    const g = agruparPorColuna([tarefa(1, 'na-fila', [linha(LOCAL, id(999))])], local);
    expect(g[naFila.id]!.map((t) => t.numero)).toEqual([1]);
  });

  it('quadro local exclui tarefa com coluna em quadro do GitHub; o do GitHub só mostra as dele', () => {
    const soLocal = tarefa(1, 'na-fila', [linha(LOCAL, naFila.id)]);
    const noBoard = tarefa(2, 'na-fila', [linha(LOCAL, naFila.id), linha(GITHUB, ready.id)]);
    const semLinha = tarefa(3);
    const todas = [soLocal, noBoard, semLinha];
    expect(tarefasDoQuadro(todas, local, [local, board]).map((t) => t.numero)).toEqual([1, 3]);
    expect(tarefasDoQuadro(todas, board, [local, board]).map((t) => t.numero)).toEqual([2]);
  });

  it('estado diverge quando o papel do estado interno não é o da coluna', () => {
    expect(estadoDiverge(tarefa(1, 'trabalhando'), naFila)).toBe(true);
    expect(estadoDiverge(tarefa(1, 'estudando'), doing)).toBe(false);
    expect(estadoDiverge(tarefa(1, 'na-fila'), ready)).toBe(false);
  });

  it('move de forma otimista só a linha do quadro pedido', () => {
    const t = tarefa(1, 'na-fila', [
      linha(LOCAL, naFila.id),
      linha(GITHUB, ready.id, [{ repoId: 'backend', colunaId: ready.id }]),
    ]);
    const lista = [t, tarefa(2)];
    const depois = moverParaColuna(lista, t.id, GITHUB, doing.id);
    const movida = depois.find((x) => x.id === t.id)!;
    expect(movida.colunas.find((c) => c.quadroId === LOCAL)?.colunaId).toBe(naFila.id);
    expect(movida.colunas.find((c) => c.quadroId === GITHUB)?.colunaId).toBe(doing.id);
    expect(movida.colunas.find((c) => c.quadroId === GITHUB)?.porRepositorio).toEqual([]);
    expect(depois[1]).toBe(lista[1]);
    expect(moverParaColuna(lista, t.id, LOCAL, naFila.id)).toBe(lista);
  });

  it('move cria a linha quando a tarefa ainda não está no quadro', () => {
    const movida = moverParaColuna([tarefa(1)], id(1), LOCAL, pronto.id)[0]!;
    expect(movida.colunas).toHaveLength(1);
    expect(movida.colunas[0]).toMatchObject({
      quadroId: LOCAL,
      colunaId: pronto.id,
      origem: 'usuario',
    });
  });

  it('junta a resposta do daemon', () => {
    const lista = [tarefa(1), tarefa(2)];
    expect(juntarTarefa(lista, tarefa(3)).map((t) => t.numero)).toEqual([1, 2, 3]);
    expect(juntarTarefa(lista, tarefa(1, 'pronto'))[0]?.status).toBe('pronto');
  });

  it('colunas de cada repositório só quando discordam', () => {
    const iguais = linha(GITHUB, ready.id, [
      { repoId: 'backend', colunaId: ready.id },
      { repoId: 'frontend', colunaId: ready.id },
    ]);
    expect(colunasDiferentes(iguais, board)).toBeNull();
    const diferentes = linha(GITHUB, doing.id, [
      { repoId: 'backend', colunaId: ready.id },
      { repoId: 'frontend', colunaId: doing.id },
    ]);
    expect(colunasDiferentes(diferentes, board)).toBe('backend: Col 4 · frontend: Col 5');
  });

  it('quadro inicial: o guardado se ainda existe, senão o local', () => {
    expect(quadroInicial([local, board], GITHUB)?.id).toBe(GITHUB);
    expect(quadroInicial([board, local], id(999))?.id).toBe(LOCAL);
    expect(quadroInicial([board, local], null)?.id).toBe(LOCAL);
    expect(quadroInicial([], null)).toBeNull();
  });

  it('quadro da tarefa: o preferido se ela está nele, senão o primeiro onde está', () => {
    const t = tarefa(1, 'na-fila', [linha(GITHUB, ready.id)]);
    expect(quadroDaTarefa(t, [local, board], GITHUB)?.id).toBe(GITHUB);
    expect(quadroDaTarefa(t, [local, board], LOCAL)?.id).toBe(GITHUB);
    expect(
      quadroDaTarefa(tarefa(2, 'na-fila', [linha(LOCAL, naFila.id)]), [local, board], GITHUB)?.id,
    ).toBe(LOCAL);
    expect(quadroDaTarefa(tarefa(3), [local, board], null)?.id).toBe(LOCAL);
  });
});

describe('campos da tarefa', () => {
  const comBoard = {
    ...board,
    correspondencia: { prioridade: 'f-prio', tamanho: 'f-size', tipoNoBoard: 'f-type' },
    campos: [
      {
        id: 'f-prio',
        nome: 'Priority',
        tipo: 'single_select',
        opcoes: [
          { id: 'a', nome: 'P0' },
          { id: 'b', nome: 'P1' },
        ],
      },
      { id: 'f-size', nome: 'Size', tipo: 'single_select', opcoes: [{ id: 'c', nome: 'S' }] },
      {
        id: 'f-type',
        nome: 'Item Type',
        tipo: 'single_select',
        opcoes: [{ id: 'd', nome: 'Bug' }],
      },
    ],
    padrao: {
      labels: [
        { repo: 'org/backend', nome: 'bug', cor: 'ff0000', descricao: '' },
        { repo: 'org/frontend', nome: 'bug', cor: 'ff0000', descricao: '' },
        { repo: 'org/frontend', nome: 'ui', cor: '00ff00', descricao: '' },
      ],
      milestones: [],
      modelos: [],
      padraoTitulo: null,
    },
  } as QuadroBoard;

  it('sem board: valores padrão, labels livres e sem Item Type', () => {
    const o = opcoesDosCampos(null);
    expect(o.prioridades).toEqual(['Crítica', 'Alta', 'Média', 'Baixa']);
    expect(o.tamanhos).toEqual(['XS', 'S', 'M', 'L', 'XL']);
    expect(o.labels).toBeNull();
    expect(o.itemTypes).toBeNull();
  });

  it('com board: valores dos campos ligados e labels do padrão sem repetir', () => {
    const o = opcoesDosCampos(comBoard);
    expect(o.prioridades).toEqual(['P0', 'P1']);
    expect(o.tamanhos).toEqual(['S']);
    expect(o.itemTypes).toEqual(['Bug']);
    expect(o.labels).toEqual(['bug', 'ui']);
  });

  it('entrega em dd/mm e até 3 labels no cartão', () => {
    expect(diaMes('2026-12-05')).toBe('05/12');
    expect(labelsDoCartao(['a', 'b'])).toEqual({ visiveis: ['a', 'b'], mais: 0 });
    expect(labelsDoCartao(['a', 'b', 'c', 'd', 'e'])).toEqual({
      visiveis: ['a', 'b', 'c'],
      mais: 2,
    });
  });

  it('labels em texto livre: separadas por vírgula, sem vazias nem repetidas', () => {
    expect(labelsDoTexto(' bug, ui ,, bug ')).toEqual(['bug', 'ui']);
  });
});

describe('pontos digitados', () => {
  it('vazio é sem pontos; número inválido ou fora da faixa é erro, nunca null', () => {
    expect(pontosDoTexto('')).toEqual({ ok: true, valor: null });
    expect(pontosDoTexto(' 3,5 ')).toEqual({ ok: true, valor: 3.5 });
    expect(pontosDoTexto('', true)).toMatchObject({ ok: false });
    expect(pontosDoTexto('abc')).toMatchObject({ ok: false });
    expect(pontosDoTexto('2000')).toMatchObject({ ok: false });
  });
});

describe('envio ao GitHub pendente', () => {
  const issue = (itemId: string | null, quadroId: string | null) => ({
    repoId: 'backend',
    repo: 'org/backend',
    numero: 7,
    url: 'https://github.com/org/backend/issues/7',
    issueId: 'I_7',
    itemId,
    quadroId,
    pontos: null,
    papel: 'filha' as const,
  });

  it('sem board: nada; sem issue: enviar', () => {
    expect(envioPendente(tarefa(1), [local])).toBeNull();
    expect(envioPendente(tarefa(1), [local, board])).toBe('enviar');
  });

  it('issue sem item no Project ou sem linha num quadro do GitHub: concluir', () => {
    expect(envioPendente({ ...tarefa(1), issues: [issue(null, null)] }, [local, board])).toBe(
      'concluir',
    );
    expect(envioPendente({ ...tarefa(1), issues: [issue('PVTI_1', GITHUB)] }, [local, board])).toBe(
      'concluir',
    );
    const completa = {
      ...tarefa(1, 'na-fila', [linha(GITHUB, ready.id)]),
      issues: [issue('PVTI_1', GITHUB)],
    };
    expect(envioPendente(completa, [local, board])).toBeNull();
  });

  it('issue importada sem board (sem id do GitHub e sem quadro) não é envio pendente: não daria para concluir', () => {
    const importada = { ...issue(null, null), issueId: '' };
    expect(envioPendente({ ...tarefa(1), issues: [importada] }, [local, board])).toBeNull();
    // Com uma issue de verdade sem item ao lado, ainda há o que concluir.
    expect(
      envioPendente(
        { ...tarefa(1), issues: [importada, { ...issue(null, null), repo: 'org/front' }] },
        [local, board],
      ),
    ).toBe('concluir');
  });

  it('issue no board mas a tarefa só com coluna no quadro local: concluir', () => {
    const t = {
      ...tarefa(1, 'na-fila', [linha(LOCAL, naFila.id)]),
      issues: [issue('PVTI_1', GITHUB)],
    };
    expect(envioPendente(t, [local, board])).toBe('concluir');
  });
});

describe('soLeitura', () => {
  it('local move; board sem configurar ou sem escrita não move e diz o motivo', () => {
    expect(soLeitura({ tipo: 'local', configurado: true, permissoes: null })).toBeNull();
    expect(soLeitura({ tipo: 'github', configurado: false, permissoes: null })).toBe(
      'sem-configurar',
    );
    expect(
      soLeitura({
        tipo: 'github',
        configurado: true,
        permissoes: { ler: true, escrever: true, falta: null },
      }),
    ).toBeNull();
    expect(
      soLeitura({
        tipo: 'github',
        configurado: true,
        permissoes: { ler: true, escrever: false, falta: 'O token precisa da permissão project.' },
      }),
    ).toBe(
      'Só leitura: O token precisa da permissão project. O Bayeux lê o board, mas não move cartões nele.',
    );
  });
});
