import { describe, expect, it } from 'vitest';
import {
  EntradaEntrega,
  Evento,
  lerProcessoYaml,
  PROCESSO_PADRAO,
  processoParaYaml,
  travaDoPasso,
  validarProcesso,
  ConteudoPergunta,
  type Processo,
} from '../src/index.js';

const exemploPainelWave = `
nome: POP do Devlytics
trava: true
pedidoAceito: false
passos:
  - pegar-issue:
      quem: agente
      skill: wave-pegar-issue
      campos: [responsavel, inicio, pontos]
  - preparar-git:
      quem: bayeux
      acao: preparar-git
      coluna: In progress
  - codigo:
      quem: equipe
  - portoes:
      quem: agente
      skill: wave-entregar
      provas: [saida-testes, prints]
  - aprovacao:
      quem: usuario
      acao: aprovar-entrega
  - publicar:
      quem: bayeux
      acao: publicar
      rascunho: true
      coluna: In review
  - revisao:
      quem: agente
      skill: wave-revisao-e-merge
      gatilho: revisao-no-pr
`;

const ctx = {
  skills: ['wave-pegar-issue', 'wave-entregar', 'wave-revisao-e-merge'],
  agentes: [],
  equipes: [],
  colunas: null,
};

function com(passos: Processo['passos']): Processo {
  return { nome: 'x', trava: true, pedidoAceito: false, passos };
}
const passo = (id: string, extra: Record<string, unknown>) =>
  ({ id, nome: id, campos: [], provas: [], ...extra }) as unknown as Processo['passos'][number];

describe('processo de entrega', () => {
  it('lê o exemplo do PainelWave', () => {
    const p = lerProcessoYaml(exemploPainelWave);
    expect(p.passos).toHaveLength(7);
    expect(p.passos[3]!.provas).toEqual(['saida-testes', 'prints']);
    expect(p.passos[5]!.rascunho).toBe(true);
    expect(p.passos[0]!.nome).toBe('pegar-issue');
    expect(validarProcesso(p, ctx).erros).toEqual([]);
  });

  it('ida e volta do YAML', () => {
    const p = lerProcessoYaml(exemploPainelWave);
    expect(lerProcessoYaml(processoParaYaml(p))).toEqual(p);
  });

  it('lança com mensagem do zod em chave desconhecida', () => {
    expect(() => lerProcessoYaml('nome: x\npassos:\n  - a:\n      quem: robo\n')).toThrow();
  });

  it('recusa publicar sem aprovar-entrega antes, com a trava ligada', () => {
    const p = com([passo('codigo', { quem: 'equipe' }), passo('publicar', { quem: 'bayeux', acao: 'publicar' })]);
    const r = validarProcesso(p, ctx);
    expect(r.erros.join(' ')).toContain('aprovar-entrega');
  });

  it('aceita com trava false no passo, com aviso', () => {
    const p = com([passo('codigo', { quem: 'equipe' }), passo('publicar', { quem: 'bayeux', acao: 'publicar', trava: false })]);
    const r = validarProcesso(p, ctx);
    expect(r.erros).toEqual([]);
    expect(r.avisos.length).toBeGreaterThan(0);
  });

  it('recusa ids repetidos, duas equipes e gatilho antes de publicar', () => {
    expect(validarProcesso(com([passo('a', { quem: 'equipe' }), passo('a', { quem: 'usuario', acao: 'confirmar' })]), ctx).erros.join(' ')).toContain('"a"');
    expect(validarProcesso(com([passo('a', { quem: 'equipe' }), passo('b', { quem: 'equipe' })]), ctx).erros.join(' ')).toMatch(/equipe/);
    const g = com([passo('a', { quem: 'agente', skill: 'wave-entregar', gatilho: 'revisao-no-pr' }), passo('ap', { quem: 'usuario', acao: 'aprovar-entrega' }), passo('p', { quem: 'bayeux', acao: 'publicar' })]);
    expect(validarProcesso(g, ctx).erros.join(' ')).toMatch(/gatilho/);
  });

  it('skill desconhecida vira aviso', () => {
    const r = validarProcesso(com([passo('a', { quem: 'agente', skill: 'inexistente' }), ...PROCESSO_PADRAO.passos.slice(1)]), ctx);
    expect(r.erros).toEqual([]);
    expect(r.avisos.join(' ')).toContain('inexistente');
  });

  it('recusa erro de digitação dentro de quando', () => {
    expect(() => lerProcessoYaml('nome: x\npassos:\n  - a:\n      quem: equipe\n      quando:\n        tipo: [bug]\n')).toThrow();
    expect(() => lerProcessoYaml('nome: x\npassos:\n  - a:\n      quem: equipe\n      quando:\n        tipos: [bug]\n')).not.toThrow();
  });

  it('cada publicação consome uma aprovação', () => {
    const ap = (id: string) => passo(id, { quem: 'usuario', acao: 'aprovar-entrega' });
    const pub = (id: string) => passo(id, { quem: 'bayeux', acao: 'publicar' });
    const tira = passo('t', { quem: 'bayeux', acao: 'tirar-rascunho' });
    expect(validarProcesso(com([ap('a'), pub('p1'), pub('p2')]), ctx).erros.join(' ')).toContain('aprovar-entrega');
    expect(validarProcesso(com([ap('a'), pub('p1'), tira]), ctx).erros.join(' ')).toContain('aprovar-entrega');
    const ok = com([passo('codigo', { quem: 'equipe' }), ap('a'), pub('p1'), passo('rev', { quem: 'agente', skill: 'wave-entregar', gatilho: 'revisao-no-pr' }), ap('b'), pub('p2')]);
    expect(validarProcesso(ok, ctx).erros).toEqual([]);
  });

  it('recusa aprovar-entrega sem um passo que entrega antes (nada a aprovar)', () => {
    const ap = passo('aprovacao', { quem: 'usuario', acao: 'aprovar-entrega' });
    const pub = passo('publicar', { quem: 'bayeux', acao: 'publicar' });
    expect(validarProcesso(com([ap, pub]), ctx).erros).toContain(
      'passos.0.aprovacao: a aprovação precisa vir depois de um passo que entrega (equipe ou agente).',
    );
    const soConfirmar = com([passo('conferir', { quem: 'usuario', acao: 'confirmar' }), ap, pub]);
    expect(validarProcesso(soConfirmar, ctx).erros.join(' ')).toContain('a aprovação precisa vir depois de um passo que entrega');
    expect(validarProcesso(com([passo('conferir', { quem: 'usuario', acao: 'confirmar' }), passo('codigo', { quem: 'equipe' }), ap, pub]), ctx).erros).toEqual([]);
  });

  it('processo que começa por confirmar é válido', () => {
    const p = com([passo('conferir', { quem: 'usuario', acao: 'confirmar', texto: 'A issue segue o modelo?' }), ...PROCESSO_PADRAO.passos]);
    expect(validarProcesso(p, ctx).erros).toEqual([]);
  });

  it('PROCESSO_PADRAO é válido', () => {
    expect(PROCESSO_PADRAO.passos.map((x) => x.id)).toEqual(['codigo', 'aprovacao', 'publicar']);
    expect(validarProcesso(PROCESSO_PADRAO, { skills: [], agentes: [], equipes: [], colunas: null })).toEqual({ erros: [], avisos: [] });
  });

  it('travaDoPasso: o passo sobrescreve o processo', () => {
    const pub = passo('p', { quem: 'bayeux', acao: 'publicar' });
    expect(travaDoPasso(com([pub]), pub)).toBe(true);
    const solto = passo('p', { quem: 'bayeux', acao: 'publicar', trava: false });
    expect(travaDoPasso(com([solto]), solto)).toBe(false);
    expect(travaDoPasso({ ...com([pub]), trava: false }, pub)).toBe(false);
  });

  it('prova sem tipo vira imagem', () => {
    const e = EntradaEntrega.parse({ resumo: 'x', provas: [{ arquivo: 'a.png' }] });
    expect(e.provas[0]!.tipo).toBe('imagem');
  });

  it('pergunta github e eventos novos', () => {
    expect(ConteudoPergunta.safeParse({ tipo: 'github', acao: 'comentario', alvo: '#1', previa: 'x' }).success).toBe(true);
    const id = '8b1c1d3e-5a64-4f0e-9f27-2f3c3a1a7c11';
    const andamento = { processo: PROCESSO_PADRAO, padrao: true, passoAtual: null, passos: [] };
    expect(Evento.safeParse({ tipo: 'tarefa.processo', projetoId: id, tarefaId: id, andamento }).success).toBe(true);
    expect(Evento.safeParse({ tipo: 'board.issues-novas', projetoId: id, quadroId: id, issues: [{ repo: 'a/b', numero: 1, titulo: 't', url: 'https://x' }] }).success).toBe(true);
  });
});

describe('passo que muda o código depois da aprovação', () => {
  it('agente ou equipe entre aprovar-entrega e a publicação com trava vira aviso', () => {
    const ap = passo('ap', { quem: 'usuario', acao: 'aprovar-entrega' });
    const pub = passo('pub', { quem: 'bayeux', acao: 'publicar' });
    const meio = passo('meio', { quem: 'agente', skill: 'wave-entregar' });
    const r = validarProcesso(com([passo('codigo', { quem: 'equipe' }), ap, meio, pub]), ctx);
    expect(r.erros).toEqual([]);
    expect(r.avisos).toContain('passos.2.meio: este passo muda o código depois da aprovação; a publicação vai pedir aprovação de novo.');
    // Antes da aprovação, depois da publicação ou com a trava desligada na publicação: sem aviso.
    const semAviso = (ps: ReturnType<typeof passo>[]) => validarProcesso(com(ps), ctx).avisos.filter((a) => a.includes('depois da aprovação'));
    expect(semAviso([meio, ap, pub])).toEqual([]);
    expect(semAviso([ap, pub, passo('rev', { quem: 'agente', skill: 'wave-entregar', gatilho: 'revisao-no-pr' })])).toEqual([]);
    expect(semAviso([ap, meio, passo('pub', { quem: 'bayeux', acao: 'publicar', trava: false })])).toEqual([]);
  });
});
