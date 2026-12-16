import { DndContext } from '@dnd-kit/core';
import type { QuadroBoard, Tarefa } from '@bayeux/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { labelsDoCartao } from '../src/tarefas/campos';
import { ResumoDaEquipe } from '../src/tarefas/SecaoEquipe';
import { ALTURA_CARTAO, Cartao } from '../src/tarefas/Kanban';

/** Cartões do Kanban com altura padrão (v0.14, Task 13). Sem DOM: renderiza em texto. */

const quadro = {
  id: 'local',
  tipo: 'local',
  colunas: [{ id: 'c1', nome: 'Ready', cor: 'pendente' }],
  campos: [],
} as unknown as QuadroBoard;

const base = {
  id: 't1',
  codigo: 'T-001',
  titulo: 'Cupom vencido',
  tipo: 'feature',
  complexidade: 'media',
  status: 'pendente',
  repositorios: [],
  colunas: [],
  issues: [],
  filhas: [],
  raiz: null,
  urgente: false,
  avisoBoard: null,
  campos: { labels: [], prioridade: null, tamanho: null, pontos: null, entrega: null },
} as unknown as Tarefa;

const cheia = {
  ...base,
  id: 't2',
  codigo: 'T-002',
  titulo: 'Um título bem comprido '.repeat(8),
  repositorios: ['api', 'web'],
  campos: {
    labels: ['a', 'b', 'c', 'd', 'e', 'f'],
    prioridade: 'P1',
    tamanho: 'M',
    pontos: 3,
    entrega: '2026-12-20',
  },
} as unknown as Tarefa;

const render = (tarefa: Tarefa) =>
  renderToStaticMarkup(
    <DndContext>
      <Cartao tarefa={tarefa} quadro={quadro} coluna={quadro.colunas[0]} />
    </DndContext>,
  );

const conta = (html: string, testid: string) => html.split(`data-testid="${testid}"`).length - 1;

describe('Cartao do Kanban', () => {
  it('cartão cheio e cartão vazio têm as mesmas três linhas e a mesma altura', () => {
    for (const html of [render(cheia), render(base)]) {
      expect(conta(html, 'cartao-titulo')).toBe(1);
      expect(conta(html, 'cartao-meta')).toBe(1);
      expect(conta(html, 'cartao-campos')).toBe(1);
      expect(html).toContain('line-clamp-2');
      expect(html).toContain(ALTURA_CARTAO);
    }
  });

  it('a linha de campos existe, vazia, quando não há campos', () => {
    const vazio = render(base);
    expect(vazio).toMatch(/data-testid="cartao-campos"[^>]*><\/span>/);
  });

  it('labels além de 2 viram +N', () => {
    expect(labelsDoCartao(['a', 'b', 'c', 'd', 'e', 'f'])).toEqual({
      visiveis: ['a', 'b'],
      mais: 4,
    });
    const html = render(cheia);
    expect(html).toContain('+4');
    const rotulos = [...html.matchAll(/data-testid="cartao-label"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(rotulos).toEqual(['a', 'b']);
  });

  it('o title traz os detalhes completos', () => {
    const html = render(cheia);
    const title = /<article[^>]*title="([^"]*)"/.exec(html)?.[1] ?? '';
    for (const trecho of ['T-002', 'api · web', 'P1', 'M', '3 pts', '20/12', 'a, b, c, d, e, f'])
      expect(title).toContain(trecho);
    expect(html).toContain('aria-label="T-002 Um título');
  });
});

describe('ResumoDaEquipe', () => {
  const orq = (degrau: number) =>
    ({
      tarefaId: 't1',
      estado: 'concluida',
      retornos: 1,
      degrau,
      rodada: 1,
      equipe: { maxRetornos: 3, orcamentoPorTarefaUsd: null },
      etapas: [],
      custoUsd: 0,
    }) as never;
  it('mostra Retornos e só mostra Escalada quando há degrau', () => {
    const com = renderToStaticMarkup(<ResumoDaEquipe orq={orq(2)} />);
    expect(com).toContain('Retornos');
    expect(com).toContain('Escalada');
    expect(com).toContain('2 degrau(s) acima do agente');
    expect(renderToStaticMarkup(<ResumoDaEquipe orq={orq(0)} />)).not.toContain('Escalada');
  });
});
