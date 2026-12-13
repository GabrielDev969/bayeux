import { describe, expect, it, vi, type Mock } from 'vitest';
import { definirFerramentas, ErroFerramenta, executarFerramenta, nomeNoProvedor, type ContextoFerramentas } from '../src/index.js';

type Simulado = { [K in keyof ContextoFerramentas]: Mock<ContextoFerramentas[K]> };

function contexto(): Simulado {
  return {
    atualizarStatus: vi.fn(async () => 'ok-status'),
    concluirEtapa: vi.fn(async () => 'ok-etapa'),
    pedirAjuda: vi.fn(async () => 'resposta do usuário'),
    registrarMemoria: vi.fn(async () => 'ok-memoria'),
    entregarParaRevisao: vi.fn(async () => 'ok-entrega'),
  };
}

const achar = (ctx: ContextoFerramentas, nome: string) => {
  const f = definirFerramentas(ctx).find((x) => x.nome === nome);
  if (!f) throw new Error(nome);
  return f;
};

describe('ferramentas MCP do Bayeux', () => {
  it('expõe as ferramentas da v0.5', () => {
    expect(definirFerramentas(contexto()).map((f) => f.nome)).toEqual([
      'atualizar_status',
      'concluir_etapa',
      'pedir_ajuda',
      'entregar_para_revisao',
      'registrar_memoria',
    ]);
    expect(nomeNoProvedor('pedir_ajuda')).toBe('mcp__bayeux__pedir_ajuda');
  });

  it('atualizar_status aceita só os status do agente', async () => {
    const ctx = contexto();
    const f = achar(ctx, 'atualizar_status');
    expect(await executarFerramenta(f, { status: 'testando', motivo: 'rodando os testes' })).toEqual({ texto: 'ok-status', erro: false });
    expect(ctx.atualizarStatus).toHaveBeenCalledWith('testando', 'rodando os testes');
    // Pronto é só do usuário; Para revisar vem da entrega.
    for (const status of ['pronto', 'para-revisar', 'falhou', 'bloqueado', 'aguardando', 'na-fila']) {
      const r = await executarFerramenta(f, { status });
      expect(r.erro).toBe(true);
      expect(r.texto).toMatch(/Entrada inválida/);
    }
  });

  it('concluir_etapa aceita só os entregáveis, sem caminho', async () => {
    const ctx = contexto();
    const f = achar(ctx, 'concluir_etapa');
    expect((await executarFerramenta(f, { arquivo: 'estudo.md' })).erro).toBe(false);
    expect((await executarFerramenta(f, { arquivo: '../../etc/passwd' })).erro).toBe(true);
    expect((await executarFerramenta(f, { arquivo: 'pedido.md' })).erro).toBe(true);
  });

  it('entregar_para_revisao valida a entrega e preenche os padrões', async () => {
    const ctx = contexto();
    const f = achar(ctx, 'entregar_para_revisao');
    expect(await executarFerramenta(f, { resumo: 'Mensagem de cupom vencido no checkout.' })).toEqual({ texto: 'ok-entrega', erro: false });
    expect(ctx.entregarParaRevisao).toHaveBeenCalledWith({ resumo: 'Mensagem de cupom vencido no checkout.', criterios: [], comandos: [], provas: [] });
    expect((await executarFerramenta(f, { resumo: '' })).erro).toBe(true);
    expect((await executarFerramenta(f, { resumo: 'x', criterios: [{ criterio: 'y' }] })).erro).toBe(true);
  });

  it('pedir_ajuda devolve a resposta do usuário', async () => {
    const ctx = contexto();
    expect(await executarFerramenta(achar(ctx, 'pedir_ajuda'), { pergunta: 'Qual cupom?' })).toEqual({
      texto: 'resposta do usuário',
      erro: false,
    });
    expect(ctx.pedirAjuda).toHaveBeenLastCalledWith('Qual cupom?', [], false);
    const opcoes = [{ rotulo: 'Playwright', descricao: 'e2e em 390px' }, { rotulo: 'Vitest' }];
    await executarFerramenta(achar(ctx, 'pedir_ajuda'), { pergunta: 'Qual teste?', opcoes });
    expect(ctx.pedirAjuda).toHaveBeenLastCalledWith('Qual teste?', [opcoes[0], { rotulo: 'Vitest', descricao: '' }], false);
  });

  it('erros viram resposta de erro, sem lançar', async () => {
    const ctx = contexto();
    ctx.registrarMemoria.mockRejectedValueOnce(new ErroFerramenta('Assunto inválido.'));
    expect(await executarFerramenta(achar(ctx, 'registrar_memoria'), { assunto: 'x', texto: 'y' })).toEqual({
      texto: 'Assunto inválido.',
      erro: true,
    });
    ctx.registrarMemoria.mockRejectedValueOnce(new Error('disco cheio'));
    expect((await executarFerramenta(achar(ctx, 'registrar_memoria'), { assunto: 'x', texto: 'y' })).texto).toMatch(/disco cheio/);
  });
});
