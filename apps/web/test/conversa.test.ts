import { Sessao as SchemaSessao, type Mensagem, type Pergunta, type Sessao } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import { aplicarEvento, eventoDaTarefa, formatarCusto, juntarDetalhe, type Conversa } from '@/chat/conversa';
import { formatarDuracao } from '@/chat/duracao';
import { ESTADO_INICIAL, novaAba, reduzirAbas } from '@/estado/abas';

const P = '00000000-0000-4000-8000-000000000001';
const T = '00000000-0000-4000-8000-000000000002';
const S = '00000000-0000-4000-8000-000000000003';
const OUTRA = '00000000-0000-4000-8000-000000000009';
const EM = '2026-12-13T10:00:00.000Z';

const sessao: Sessao = {
  id: S,
  tarefaId: T,
  projetoId: P,
  provedor: 'fake',
  sessaoExterna: 'x',
  estado: 'rodando',
  modo: 'aceitar-edicoes',
  contaId: '00000000-0000-4000-8000-00000000c1a0',
  custoUsd: 0,
  tokensEntrada: 0,
  tokensSaida: 0,
  modelo: 'sonnet',
  esforco: 'baixo',
  contextoTokens: 0,
  contextoJanela: 0,
  etapa: null,
  agente: null,
  rodada: 1,
  degrau: 0,
  criadaEm: EM,
  atualizadaEm: EM,
};
const msg = (ordem: number, conteudo: Mensagem['conteudo'], sessaoId = S): Mensagem => ({
  id: `00000000-0000-4000-8000-0000000001${String(ordem).padStart(2, '0')}`,
  sessaoId,
  ordem,
  em: EM,
  conteudo,
});
const pergunta: Pergunta = {
  id: '00000000-0000-4000-8000-000000000200',
  sessaoId: S,
  tarefaId: T,
  conteudo: { tipo: 'ajuda', texto: 'Qual mensagem?', opcoes: [], multipla: false },
  estado: 'pendente',
  resposta: null,
  criadaEm: EM,
  respondidaEm: null,
};
const inicial: Conversa = { detalhe: { sessao, mensagens: [msg(1, { papel: 'usuario', texto: 'faça' })], perguntas: [] }, parcial: '' };

describe('conversa do chat', () => {
  it('junta o texto ao vivo e o troca pela mensagem completa do agente', () => {
    let c = aplicarEvento(inicial, T, { tipo: 'sessao.delta', projetoId: P, tarefaId: T, sessaoId: S, texto: 'Olá, ' });
    c = aplicarEvento(c, T, { tipo: 'sessao.delta', projetoId: P, tarefaId: T, sessaoId: S, texto: 'vou começar' });
    expect(c.parcial).toBe('Olá, vou começar');
    c = aplicarEvento(c, T, { tipo: 'sessao.mensagem', projetoId: P, tarefaId: T, mensagem: msg(2, { papel: 'agente', texto: 'Olá, vou começar.' }) });
    expect(c.parcial).toBe('');
    expect(c.detalhe.mensagens.map((m) => m.ordem)).toEqual([1, 2]);
  });

  it('não duplica mensagem que já veio pela API e mantém a ordem', () => {
    const m3 = msg(3, { papel: 'agente', texto: 'c' });
    let c = aplicarEvento(inicial, T, { tipo: 'sessao.mensagem', projetoId: P, tarefaId: T, mensagem: m3 });
    c = aplicarEvento(c, T, { tipo: 'sessao.mensagem', projetoId: P, tarefaId: T, mensagem: m3 });
    c = aplicarEvento(c, T, { tipo: 'sessao.mensagem', projetoId: P, tarefaId: T, mensagem: msg(2, { papel: 'agente', texto: 'b' }) });
    expect(c.detalhe.mensagens.map((m) => m.ordem)).toEqual([1, 2, 3]);
  });

  it('a resposta de uma ação, mais antiga que os eventos, não apaga o que já chegou ao vivo', () => {
    const respondida = { ...pergunta, estado: 'respondida' as const, resposta: { tipo: 'ajuda' as const, texto: 'ok' }, respondidaEm: EM };
    let c = aplicarEvento(inicial, T, { tipo: 'sessao.pergunta.atualizada', projetoId: P, pergunta: respondida });
    c = aplicarEvento(c, T, { tipo: 'sessao.mensagem', projetoId: P, tarefaId: T, mensagem: msg(3, { papel: 'sistema', nivel: 'info', texto: 'Modo: Aceitar edições.' }) });
    const retrato = { sessao, mensagens: [msg(1, { papel: 'usuario', texto: 'faça' }), msg(2, { papel: 'pergunta', perguntaId: pergunta.id })], perguntas: [pergunta] };
    const j = juntarDetalhe(c, retrato);
    expect(j.detalhe.mensagens.map((m) => m.ordem)).toEqual([1, 2, 3]);
    expect(j.detalhe.perguntas[0]?.estado).toBe('respondida');
    expect(juntarDetalhe(null, retrato).detalhe).toBe(retrato);
  });

  it('pergunta nova entra e a resposta atualiza o cartão', () => {
    let c = aplicarEvento(inicial, T, { tipo: 'sessao.pergunta', projetoId: P, codigo: 'T-001', titulo: 't', pergunta });
    expect(c.detalhe.perguntas).toHaveLength(1);
    c = aplicarEvento(c, T, {
      tipo: 'sessao.pergunta.atualizada',
      projetoId: P,
      pergunta: { ...pergunta, estado: 'respondida', resposta: { tipo: 'ajuda', texto: 'Cupom vencido' }, respondidaEm: EM },
    });
    expect(c.detalhe.perguntas[0]?.estado).toBe('respondida');
  });

  it('agente parado descarta o texto parcial; eventos de outra sessão não mudam nada', () => {
    let c = aplicarEvento(inicial, T, { tipo: 'sessao.delta', projetoId: P, tarefaId: T, sessaoId: S, texto: 'meio' });
    expect(aplicarEvento(c, T, { tipo: 'sessao.delta', projetoId: P, tarefaId: T, sessaoId: OUTRA, texto: 'x' })).toBe(c);
    c = aplicarEvento(c, T, { tipo: 'sessao.atualizada', projetoId: P, sessao: { ...sessao, estado: 'interrompida' } });
    expect(c.parcial).toBe('');
    expect(c.detalhe.sessao.estado).toBe('interrompida');
  });

  it('reconhece os eventos da tarefa', () => {
    expect(eventoDaTarefa({ tipo: 'sessao.atualizada', projetoId: P, sessao }, T)).toBe(true);
    expect(eventoDaTarefa({ tipo: 'sessao.atualizada', projetoId: P, sessao }, OUTRA)).toBe(false);
    expect(eventoDaTarefa({ tipo: 'sessao.pergunta', projetoId: P, codigo: 'T-001', titulo: 't', pergunta }, T)).toBe(true);
    expect(eventoDaTarefa({ tipo: 'daemon.status', versao: '0.5.0' } as never, T)).toBe(false);
  });

  it('sessão de um daemon anterior ao modo (dev) ainda abre, em "aceitar edições"', () => {
    const { modo: _, ...antiga } = sessao;
    expect(SchemaSessao.parse(antiga).modo).toBe('aceitar-edicoes');
  });

  it('formata o custo', () => {
    expect(formatarCusto(0)).toBe('US$ 0,00');
    expect(formatarCusto(0.0004)).toBe('< US$ 0,01');
    expect(formatarCusto(1.234)).toBe('US$ 1,23');
  });
});

describe('atividade do agente', () => {
  const ferramenta = msg(2, { papel: 'ferramenta', nome: 'Bash', resumo: 'pnpm test', ferramentaId: 't1' });
  const terminada = msg(2, { papel: 'ferramenta', nome: 'Bash', resumo: 'pnpm test', ferramentaId: 't1', fim: EM, erro: false, saida: 'ok' });

  it('a mesma mensagem regravada (ferramenta terminou) troca a anterior, e o retrato atrasado não desfaz', () => {
    let c = aplicarEvento(inicial, T, { tipo: 'sessao.mensagem', projetoId: P, tarefaId: T, mensagem: ferramenta });
    c = aplicarEvento(c, T, { tipo: 'sessao.mensagem', projetoId: P, tarefaId: T, mensagem: terminada });
    expect(c.detalhe.mensagens).toHaveLength(2);
    expect(c.detalhe.mensagens[1]?.conteudo).toMatchObject({ fim: EM, saida: 'ok' });
    const atrasado = juntarDetalhe(c, { sessao, mensagens: [inicial.detalhe.mensagens[0]!, ferramenta], perguntas: [] });
    expect(atrasado.detalhe.mensagens[1]?.conteudo).toMatchObject({ fim: EM });
  });

  it('sessao.atividade entra na conversa da tarefa', () => {
    const atividade = { sessaoId: S, vezDesde: EM, ferramenta: null, fundo: [{ id: 'b1', tipo: 'local_bash', descricao: 'pnpm dev', desde: EM }] };
    const e = { tipo: 'sessao.atividade' as const, projetoId: P, tarefaId: T, atividade };
    expect(eventoDaTarefa(e, T)).toBe(true);
    expect(aplicarEvento(inicial, T, e).detalhe.atividade).toEqual(atividade);
    expect(aplicarEvento(inicial, T, { ...e, atividade: { ...atividade, sessaoId: OUTRA } }).detalhe.atividade).toBeUndefined();
  });

  it('duração legível', () => {
    expect(formatarDuracao(300)).toBe('agora');
    expect(formatarDuracao(45_000)).toBe('45 s');
    expect(formatarDuracao(192_000)).toBe('3 min 12 s');
    expect(formatarDuracao(3_900_000)).toBe('1 h 05 min');
  });
});

describe('abas de agentes que já estavam trabalhando', () => {
  it('garantir acrescenta sem trocar a ativa nem duplicar', () => {
    const a1 = novaAba({ tipo: 'agente', projetoId: P, tarefaId: 't1' }, 'T-001');
    const a2 = novaAba({ tipo: 'agente', projetoId: P, tarefaId: 't2' }, 'T-002');
    let e = reduzirAbas(ESTADO_INICIAL, { tipo: 'abrir', aba: a1 });
    e = reduzirAbas(e, { tipo: 'garantir', aba: a2 });
    e = reduzirAbas(e, { tipo: 'garantir', aba: a2 });
    expect(e.abas.map((a) => a.id)).toEqual(['agente:t1', 'agente:t2']);
    expect(e.ativa).toBe('agente:t1');
  });
});
