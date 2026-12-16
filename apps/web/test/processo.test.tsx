import { PROCESSO_PADRAO, type AndamentoProcesso, type ConversaPedido, type Pergunta, type Processo } from '@bayeux/core';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ErroDaemon } from '../src/api/cliente';
import { CartaoGithubVisao } from '../src/chat/CartaoGithub';
import { VideoProva } from '../src/chat/CartaoEntrega';
import { MSG_ENTREGA_MUDOU, erroDeRespostaGithub } from '../src/chat/github';
import { ListaAndamento } from '../src/processo/AndamentoProcesso';
import { acoesDoPasso, diagnostico, mudarPasso } from '../src/processo/modelo';
import { VisaoProcesso } from '../src/processo/TelaProcesso';
import { VisaoConversaPedido } from '../src/tarefas/ConversaPedido';
import { VisaoHistoricoPedido } from '../src/tarefas/HistoricoPedido';

/** Telas do processo e do andamento (v0.14, Task 9). Sem DOM: renderiza em texto e percorre a árvore dos botões. */

const dados = (processo: Processo, padrao: boolean) => ({ processo, padrao, avisos: [], conflitos: [] });
const ctx = { skills: [], agentes: [], equipes: [], colunas: null };

/** Acha, na árvore de elementos de um componente sem hooks, o botão com o texto. */
function achar(no: ReactNode, texto: string): ReactElement<{ onClick?: () => void }> | null {
  if (!isValidElement(no)) return Array.isArray(no) ? (no.map((x) => achar(x, texto)).find(Boolean) ?? null) : null;
  const el = no as ReactElement<{ children?: ReactNode; onClick?: () => void }>;
  const filhos = el.props.children;
  const textoDe = (n: ReactNode): string => (Array.isArray(n) ? n.map(textoDe).join('') : typeof n === 'string' ? n : '');
  if (el.props.onClick && textoDe(filhos).trim() === texto) return el;
  return Array.isArray(filhos) ? ((filhos.map((x) => achar(x, texto)).find(Boolean) as ReactElement<{ onClick?: () => void }> | undefined) ?? null) : achar(filhos, texto);
}

describe('TelaProcesso', () => {
  it('sem arquivo mostra o padrão, só para leitura, com os 3 passos e "Personalizar"', () => {
    const html = renderToStaticMarkup(<VisaoProcesso dados={dados(PROCESSO_PADRAO, true)} contexto={ctx} />);
    expect(html.match(/data-passo="/g)).toHaveLength(3);
    for (const nome of ['Código', 'Aprovação', 'Publicar']) expect(html).toContain(nome);
    expect(html).toContain('Personalizar');
    expect(html).toContain('Montar com o Bay');
    // Cadeado da trava e nada de editor em modo leitura.
    expect(html).toContain('Trava ligada');
    expect(html).not.toContain('Aplicar');
  });

  it('desligar a trava de um passo que publica mostra a faixa de aviso', () => {
    const sem = renderToStaticMarkup(<VisaoProcesso dados={dados({ ...PROCESSO_PADRAO }, false)} contexto={ctx} />);
    expect(sem).not.toContain('Este passo publica no GitHub sem perguntar');
    const desligado = mudarPasso(PROCESSO_PADRAO, 'publicar', { trava: false });
    expect(desligado.passos.find((p) => p.id === 'publicar')!.trava).toBe(false);
    const html = renderToStaticMarkup(<VisaoProcesso dados={dados(desligado, false)} contexto={ctx} />);
    expect(html).toContain('Este passo publica no GitHub sem perguntar');
    expect(html).toContain('Trava desligada');
    expect(html).toContain('status-falhou');
  });

  it('mostra os avisos da validação (passo que muda o código depois da aprovação) e os conflitos por skill e linha', () => {
    const p: Processo = {
      ...PROCESSO_PADRAO,
      passos: [
        PROCESSO_PADRAO.passos[0]!,
        PROCESSO_PADRAO.passos[1]!,
        { id: 'ajuste', nome: 'Ajuste', quem: 'agente', skill: 'x', campos: [], provas: [] },
        PROCESSO_PADRAO.passos[2]!,
      ],
    };
    expect(diagnostico(p, ctx).avisos.join(' ')).toMatch(/muda o código depois da aprovação/);
    const html = renderToStaticMarkup(
      <VisaoProcesso
        dados={{ processo: p, padrao: false, avisos: [], conflitos: [{ skill: 'wave-entregar', trechos: [{ linha: 12, trecho: 'git push origin', motivo: 'push' }] }] }}
        contexto={ctx}
      />,
    );
    expect(html).toContain('muda o código depois da aprovação');
    expect(html).toContain('wave-entregar');
    expect(html).toContain('linha 12');
    expect(html).toContain('git push origin');
    expect(html).toContain('este passo é do Bayeux no processo');
  });

  it('o editor valida na hora: acao faltando num passo do Bayeux é erro', () => {
    const ruim = mudarPasso(PROCESSO_PADRAO, 'publicar', { acao: undefined });
    expect(diagnostico(ruim, ctx).erros.join(' ')).toMatch(/diga a ação/);
    expect(diagnostico(PROCESSO_PADRAO, ctx).erros).toEqual([]);
  });
});

const andamento = (estado: AndamentoProcesso['passos'][number]['estado'], extra: Partial<AndamentoProcesso['passos'][number]> = {}): AndamentoProcesso => ({
  processo: PROCESSO_PADRAO,
  padrao: true,
  passoAtual: 'codigo',
  passos: PROCESSO_PADRAO.passos.map((p, i) => ({ id: p.id, estado: i === 0 ? estado : 'pendente', rodadas: 1, iniciadoEm: null, terminadoEm: null, aviso: null, ...(i === 0 ? extra : {}) })),
});

describe('AndamentoProcesso', () => {
  it('mostra o estado de cada passo', () => {
    const html = renderToStaticMarkup(<ListaAndamento andamento={andamento('esperando-gatilho')} ocupado={false} aoAgir={() => undefined} aoAbrirPr={() => undefined} />);
    expect(html).toContain('Esperando revisão no PR');
    expect(html).toContain('Pendente');
    const rodando = renderToStaticMarkup(<ListaAndamento andamento={andamento('rodando')} ocupado={false} aoAgir={() => undefined} aoAbrirPr={() => undefined} />);
    expect(rodando).toContain('Rodando');
  });

  it('revisão retida vem do andamento (sobrevive a recarregar) e leva à aba do PR', () => {
    const abrir = vi.fn();
    const arvore = (
      ListaAndamento as unknown as (p: Parameters<typeof ListaAndamento>[0]) => ReactNode
    )({ andamento: andamento('esperando-gatilho', { retida: { numero: 7, itens: [{ id: 921, tipo: 'revisao', autor: 'estranho', motivo: 'não é do repositório' }] } }), ocupado: false, aoAgir: () => undefined, aoAbrirPr: abrir });
    const html = renderToStaticMarkup(arvore);
    expect(html).toContain('Revisão retida: de fora ou suspeita');
    expect(html).toContain('@estranho: não é do repositório');
    achar(arvore, 'Ver no PR')!.props.onClick!();
    expect(abrir).toHaveBeenCalledOnce();
  });

  it('as ações do passo vêm do estado: Continuar, Pular e Feito, sem Pular na aprovação', () => {
    const ag = { id: 'a', nome: 'A', quem: 'agente' as const, campos: [], provas: [] };
    const conf = { id: 'c', nome: 'C', quem: 'usuario' as const, acao: 'confirmar' as const, campos: [], provas: [] };
    const apr = { id: 'p', nome: 'P', quem: 'usuario' as const, acao: 'aprovar-entrega' as const, campos: [], provas: [] };
    expect(acoesDoPasso(ag, 'falhou')).toEqual(['continuar', 'pular']);
    expect(acoesDoPasso(conf, 'aguardando-usuario')).toEqual(['feito', 'pular']);
    expect(acoesDoPasso(apr, 'aguardando-usuario')).toEqual([]);
    expect(acoesDoPasso(ag, 'rodando')).toEqual([]);
    expect(acoesDoPasso(ag, 'aguardando-usuario')).toEqual(['forcar', 'pular']);
  });

  it('"Feito" aparece pelo andamento, sem depender de pergunta em memória (depois de reiniciar o app)', () => {
    const p: Processo = { ...PROCESSO_PADRAO, passos: [{ id: 'conferir', nome: 'Conferir', quem: 'usuario', acao: 'confirmar', texto: 'Abra o app.', campos: [], provas: [] }, PROCESSO_PADRAO.passos[2]!] };
    const a: AndamentoProcesso = { processo: p, padrao: false, passoAtual: 'conferir', passos: [{ id: 'conferir', estado: 'aguardando-usuario', rodadas: 1, iniciadoEm: null, terminadoEm: null, aviso: null }, { id: 'publicar', estado: 'pendente', rodadas: 0, iniciadoEm: null, terminadoEm: null, aviso: null }] };
    const aoAgir = vi.fn();
    const arvore = (ListaAndamento as unknown as (p: Parameters<typeof ListaAndamento>[0]) => ReactNode)({ andamento: a, ocupado: false, aoAgir, aoAbrirPr: () => undefined });
    expect(renderToStaticMarkup(arvore)).toContain('Feito');
    achar(arvore, 'Feito')!.props.onClick!();
    expect(aoAgir).toHaveBeenCalledWith('conferir', 'feito');
  });
});

const perguntaGithub = (previa: string, acao: 'comentario' | 'campos' | 'publicar' | 'tirar-rascunho' = 'comentario'): Pergunta =>
  ({ id: 'p1', sessaoId: 's', tarefaId: 't', estado: 'pendente', conteudo: { tipo: 'github', acao, alvo: 'dono/loja#12', previa }, resposta: null }) as unknown as Pergunta;

describe('CartaoGithub', () => {
  it('mostra a prévia e o alvo', () => {
    const html = renderToStaticMarkup(<CartaoGithubVisao pergunta={perguntaGithub('vai comentar na issue #12: pronto para revisar')} aberta responder={async () => undefined} />);
    expect(html).toContain('vai comentar na issue #12: pronto para revisar');
    expect(html).toContain('dono/loja#12');
    expect(html).toContain('Permitir');
    expect(html).toContain('Negar');
  });

  it('"Permitir" envia a permissão e "Negar" a nega', () => {
    const responder = vi.fn(async () => undefined);
    const arvore = (CartaoGithubVisao as unknown as (p: Parameters<typeof CartaoGithubVisao>[0]) => ReactNode)({ pergunta: perguntaGithub('x'), aberta: true, responder });
    achar(arvore, 'Permitir')!.props.onClick!();
    expect(responder).toHaveBeenLastCalledWith({ tipo: 'permissao', decisao: 'permitir', motivo: '' });
    achar(arvore, 'Negar')!.props.onClick!();
    expect(responder).toHaveBeenLastCalledWith({ tipo: 'permissao', decisao: 'negar', motivo: '' });
  });

  it('409 na resposta vira "A entrega mudou desde a prévia; veja de novo"', () => {
    expect(MSG_ENTREGA_MUDOU).toBe('A entrega mudou desde a prévia; veja de novo.');
    expect(erroDeRespostaGithub(new ErroDaemon('x', 409), 'github')?.message).toBe(MSG_ENTREGA_MUDOU);
    expect(erroDeRespostaGithub(new ErroDaemon('x', 409), 'permissao')).toBeNull();
    expect(erroDeRespostaGithub(new ErroDaemon('x', 500), 'github')).toBeNull();
    expect(erroDeRespostaGithub(new Error('x'), 'github')).toBeNull();
  });
});

describe('VideoProva', () => {
  it('não cria o blob durante a renderização (o StrictMode revogaria a URL memoizada)', () => {
    const criar = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', { createObjectURL: criar, revokeObjectURL: vi.fn() });
    renderToStaticMarkup(<VideoProva prova={{ arquivo: 'v.mp4', tipo: 'video/mp4', base64: 'AAAA' }} rotulo="Vídeo" />);
    expect(criar).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('ConversaPedido e HistoricoPedido (v0.14, Task 11)', () => {
  const conversa = (extra: Partial<ConversaPedido> = {}): ConversaPedido => ({
    id: 'c1',
    tarefaId: 't1',
    mensagens: [
      {
        papel: 'usuario',
        texto: 'Mostre um aviso para o cupom vencido',
        em: '2026-12-15T10:00:00.000Z',
      },
      {
        papel: 'ia',
        texto: 'Entendi. Vale para os outros fluxos?',
        em: '2026-12-15T10:00:05.000Z',
      },
    ],
    proposta: {
      resumo: 'Acrescenta o aviso',
      pedido: '# Pedido\nTotal errado\nMostrar aviso do cupom\n',
    },
    aceitaEm: null,
    ...extra,
  });

  it('mostra a conversa, a proposta com o diff e os botões', () => {
    const html = renderToStaticMarkup(
      <VisaoConversaPedido
        conversa={conversa()}
        pedidoAtual={'# Pedido\nTotal errado\n'}
        aoAceitar={() => {}}
        aoEstaBom={() => {}}
        aoDesfazer={() => {}}
        aoEnviar={() => {}}
      />,
    );
    expect(html).toContain('Mostre um aviso para o cupom vencido');
    expect(html).toContain('Vale para os outros fluxos?');
    expect(html).toContain('Acrescenta o aviso');
    // O diff: a linha nova com "+", as que ficaram sem marca.
    expect(html).toMatch(/\+<\/span>Mostrar aviso do cupom/);
    expect(html).toContain('Aceitar');
    expect(html).toContain('O pedido está bom');
    expect(html).toContain('Desfazer');
  });

  it('sem proposta não há "Aceitar"; aceito mostra o aviso', () => {
    const sem = renderToStaticMarkup(
      <VisaoConversaPedido
        conversa={conversa({ proposta: null, aceitaEm: '2026-12-15T10:05:00.000Z' })}
        pedidoAtual="x"
        aoAceitar={() => {}}
        aoEstaBom={() => {}}
        aoDesfazer={() => {}}
        aoEnviar={() => {}}
      />,
    );
    expect(sem).not.toContain('>Aceitar<');
    expect(sem).toContain('Pedido aceito');
  });

  it('os botões chamam as ações', () => {
    const aoAceitar = vi.fn();
    const aoEstaBom = vi.fn();
    const aoDesfazer = vi.fn();
    const arvore = VisaoConversaPedido({
      conversa: conversa(),
      pedidoAtual: 'x',
      aoAceitar,
      aoEstaBom,
      aoDesfazer,
      aoEnviar: () => {},
    });
    achar(arvore, 'Aceitar')!.props.onClick!();
    achar(arvore, 'O pedido está bom')!.props.onClick!();
    achar(arvore, 'Desfazer')!.props.onClick!();
    expect([aoAceitar, aoEstaBom, aoDesfazer].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);
  });

  it('o histórico lista as versões e mostra o diff entre duas', () => {
    const versoes = [
      { arquivo: 'T-001-20261215-100000.md', em: '2026-12-15T10:00:00.000Z' },
      { arquivo: 'T-001-20261215-110000.md', em: '2026-12-15T11:00:00.000Z' },
    ];
    const html = renderToStaticMarkup(
      <VisaoHistoricoPedido
        versoes={versoes}
        de={versoes[0]!.arquivo}
        para={versoes[1]!.arquivo}
        diff={[
          { tipo: 'igual', texto: 'Total errado' },
          { tipo: 'menos', texto: 'velho' },
          { tipo: 'mais', texto: 'novo' },
        ]}
        aoEscolher={() => {}}
      />,
    );
    expect(html).toContain('T-001-20261215-100000.md');
    expect(html).toContain('T-001-20261215-110000.md');
    expect(html).toMatch(/\+<\/span>novo/);
    expect(html).toMatch(/-<\/span>velho/);
  });

  it('o histórico vazio explica', () => {
    expect(
      renderToStaticMarkup(
        <VisaoHistoricoPedido
          versoes={[]}
          de={null}
          para={null}
          diff={null}
          aoEscolher={() => {}}
        />,
      ),
    ).toContain('Ainda não há versões');
  });
});
