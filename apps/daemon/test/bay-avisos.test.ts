import { describe, expect, it } from 'vitest';
import type { ConteudoPergunta, Evento } from '@bayeux/core';
import { avisoDoEvento, emSilencio, errosDaResposta, perguntaPorExtenso } from '../src/bay/avisos';

const P = '11111111-1111-4111-8111-111111111111';
const T = '22222222-2222-4222-8222-222222222222';
const nome = (id: string) => (id === P ? 'PersonalOrganizer' : undefined);

const pergunta = (conteudo: ConteudoPergunta): Evento => ({
  tipo: 'sessao.pergunta',
  projetoId: P,
  codigo: 'T-003',
  titulo: 'Cupom vencido',
  pergunta: {
    id: '33333333-3333-4333-8333-333333333333',
    sessaoId: '44444444-4444-4444-8444-444444444444',
    tarefaId: T,
    conteudo,
    estado: 'pendente',
    resposta: null,
    criadaEm: new Date().toISOString(),
    respondidaEm: null,
  },
});

const ajuda: ConteudoPergunta = {
  tipo: 'ajuda',
  texto: 'Qual mensagem devo mostrar?',
  opcoes: [
    { rotulo: 'Cupom vencido', descricao: 'Curta.' },
    { rotulo: 'Este cupom venceu', descricao: '' },
  ],
  multipla: false,
};
const escolha: ConteudoPergunta = {
  tipo: 'escolha',
  itens: [{ pergunta: 'Qual banco?', titulo: '', opcoes: [{ rotulo: 'SQLite', descricao: '' }, { rotulo: 'Postgres', descricao: '' }], multipla: false }],
};
const entrega: ConteudoPergunta = { tipo: 'entrega', resumo: 'Mensagem pronta e testada.', arquivos: [], semGit: false } as unknown as ConteudoPergunta;

describe('Bay: texto dos avisos (D-019)', () => {
  it('agente esperando, com e sem nome', () => {
    expect(avisoDoEvento(pergunta(ajuda), 'Gabriel', nome)).toMatchObject({
      categoria: 'esperando',
      texto: 'Gabriel, o agente da T-003 do PersonalOrganizer está esperando você: tem uma pergunta para você. Quer que eu leia?',
      projetoId: P,
      tarefaId: T,
    });
    expect(avisoDoEvento(pergunta(ajuda), '  ', nome)!.texto).toMatch(/^o agente da T-003/);
    expect(
      avisoDoEvento(pergunta({ tipo: 'permissao', ferramenta: 'Bash', resumo: 'pnpm test', motivo: '', podeLembrar: true, regra: null }), '', nome)!.texto,
    ).toContain('pede permissão para usar Bash');
    expect(avisoDoEvento(pergunta({ tipo: 'plano', plano: '1. ...' }), '', nome)!.texto).toContain('mostrou o plano');
  });

  it('entrega vira "terminou"', () => {
    const a = avisoDoEvento(pergunta(entrega), 'Gabriel', nome)!;
    expect(a.categoria).toBe('terminou');
    expect(a.texto).toBe('Gabriel, o agente terminou a T-003 do PersonalOrganizer e entregou para revisão. Quer saber como ficou?');
  });

  it('falhas e PR viram aviso; o resto não', () => {
    const n = (evento: string): Evento =>
      ({ tipo: 'notificacao', notificacao: { evento, prioridade: 'alta', titulo: 'T-003 falhou', corpo: 'O CI quebrou no lint', projetoId: P, tarefaId: T } }) as Evento;
    expect(avisoDoEvento(n('ci-falhou'), 'Gabriel', nome)).toMatchObject({ categoria: 'falhou', texto: 'Gabriel, T-003 falhou. O CI quebrou no lint. Quer ver o que houve?' });
    expect(avisoDoEvento(n('pr-aberto'), '', nome)!.categoria).toBe('pr');
    for (const ev of ['pronto', 'limite', 'teste', 'equipe-liberada', 'pergunta']) expect(avisoDoEvento(n(ev), '', nome)).toBeNull();
    expect(avisoDoEvento({ tipo: 'projeto.docs', projetoId: P }, '', nome)).toBeNull();
  });
});

describe('Bay: horário de silêncio', () => {
  const as = (h: number, m = 0) => new Date(2026, 11, 14, h, m);
  it('atravessa a meia-noite', () => {
    const s = { inicio: '22:00', fim: '08:00' };
    expect(emSilencio(s, as(23))).toBe(true);
    expect(emSilencio(s, as(3))).toBe(true);
    expect(emSilencio(s, as(7, 59))).toBe(true);
    expect(emSilencio(s, as(8))).toBe(false);
    expect(emSilencio(s, as(21, 59))).toBe(false);
  });
  it('no mesmo dia, desligado e intervalo vazio', () => {
    expect(emSilencio({ inicio: '12:00', fim: '14:00' }, as(13))).toBe(true);
    expect(emSilencio({ inicio: '12:00', fim: '14:00' }, as(15))).toBe(false);
    expect(emSilencio(null, as(3))).toBe(false);
    expect(emSilencio({ inicio: '10:00', fim: '10:00' }, as(10))).toBe(false);
  });
});

describe('Bay: responder a pergunta do agente', () => {
  it('confere a forma e as opções', () => {
    expect(errosDaResposta(ajuda, { tipo: 'ajuda', texto: 'Cupom vencido' })).toEqual([]);
    expect(errosDaResposta(ajuda, { tipo: 'permissao', decisao: 'permitir', motivo: '' })).toHaveLength(1);
    expect(errosDaResposta(escolha, { tipo: 'escolha', respostas: { 'Qual banco?': 'SQLite' } })).toEqual([]);
    expect(errosDaResposta(escolha, { tipo: 'escolha', respostas: { 'Qual base?': 'SQLite' } })).toHaveLength(2);
  });
  it('a entrega só volta com ajustes; aprovar é no app', () => {
    expect(errosDaResposta(entrega, { tipo: 'permissao', decisao: 'permitir', motivo: '' })[0]).toMatch(/no app/);
    expect(errosDaResposta(entrega, { tipo: 'permissao', decisao: 'negar', motivo: '' })).toHaveLength(1);
    expect(errosDaResposta(entrega, { tipo: 'permissao', decisao: 'negar', motivo: 'Use a frase completa.' })).toEqual([]);
  });
  it('a pergunta github só se aprova no app; pelo Bay só dá para negar', () => {
    const github: ConteudoPergunta = { tipo: 'github', acao: 'comentario', alvo: '#12', previa: 'vai comentar na issue #12' };
    expect(errosDaResposta(github, { tipo: 'permissao', decisao: 'permitir', motivo: '' })[0]).toMatch(/no app/);
    expect(errosDaResposta(github, { tipo: 'permissao', decisao: 'permitir-sempre', motivo: '' })[0]).toMatch(/no app/);
    expect(errosDaResposta(github, { tipo: 'permissao', decisao: 'negar', motivo: '' })).toEqual([]);
    expect(errosDaResposta(github, { tipo: 'ajuda', texto: 'sim' })).toHaveLength(1);
  });
  it('lê a pergunta com as opções numeradas', () => {
    expect(perguntaPorExtenso(ajuda)).toBe('pergunta: Qual mensagem devo mostrar?\n  1. Cupom vencido — Curta.\n  2. Este cupom venceu (responde-se com texto: o rótulo da opção ou a resposta livre)');
    expect(perguntaPorExtenso(escolha)).toBe('escolha: "Qual banco?"\n  1. SQLite\n  2. Postgres');
  });
});
