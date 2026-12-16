import { describe, expect, it, vi, type Mock } from 'vitest';
import { definirFerramentas, ErroFerramenta, executarFerramenta, nomeNoProvedor, type ContextoFerramentas } from '../src/index.js';

type Simulado = { [K in keyof ContextoFerramentas]: Mock<ContextoFerramentas[K]> };

function contexto(): Simulado {
  return {
    atualizarStatus: vi.fn(async () => 'ok-status'),
    moverColuna: vi.fn(async () => 'Tarefa em Done.'),
    concluirEtapa: vi.fn(async () => 'ok-etapa'),
    verQuadro: vi.fn(async () => 'ok-quadro'),
    enviarMensagem: vi.fn(async () => 'resposta do analista'),
    pedirAjuda: vi.fn(async () => 'resposta do usuário'),
    registrarMemoria: vi.fn(async () => 'ok-memoria'),
    entregarParaRevisao: vi.fn(async () => 'ok-entrega'),
    exemploTestado: vi.fn(async () => 'ok-exemplo'),
    resolverLib: vi.fn(async () => ({ encaixe: 'exata' as const, pacote: 'stripe-node@17', verificado: true, versao: '17.4.0', outros: [] })),
    buscarDocs: vi.fn(async () => ({
      resolucao: { encaixe: 'compativel' as const, pacote: 'stripe-node@17.2', verificado: false, versao: '17.4.0', aviso: 'outra versão da faixa', outros: [] },
      trechos: [{ pacote: 'stripe-node@17.2', arquivo: 'topicos/webhooks.md', titulo: 'Webhooks › Verificar', texto: 'constructEvent(corpo, assinatura, segredo)' }],
    })),
    lerResumo: vi.fn(async () => ({ resolucao: { encaixe: 'nenhum' as const, versao: '19.0.0', outros: [] }, resumo: '', mudancas: '' })),
  };
}

const achar = (ctx: ContextoFerramentas, nome: string) => {
  const f = definirFerramentas(ctx).find((x) => x.nome === nome);
  if (!f) throw new Error(nome);
  return f;
};

describe('ferramentas MCP do Bayeux', () => {
  it('expõe as ferramentas da v0.5, as de docs da v0.8 e as de equipe da v0.10', () => {
    expect(definirFerramentas(contexto()).map((f) => f.nome)).toEqual([
      'atualizar_status',
      'mover_coluna',
      'concluir_etapa',
      'ver_quadro',
      'enviar_mensagem',
      'pedir_ajuda',
      'entregar_para_revisao',
      'registrar_memoria',
      'resolver_lib',
      'buscar_docs',
      'ler_resumo',
      'exemplo_testado',
    ]);
    expect(nomeNoProvedor('pedir_ajuda')).toBe('mcp__bayeux__pedir_ajuda');
  });

  it('mover_coluna só move a coluna e valida a entrada', async () => {
    const ctx = contexto();
    const f = achar(ctx, 'mover_coluna');
    expect(f.alteraProjeto).toBe(false);
    expect(await executarFerramenta(f, { coluna: 'Done', motivo: 'terminei' })).toEqual({ texto: 'Tarefa em Done.', erro: false });
    expect(ctx.moverColuna).toHaveBeenCalledWith('Done', 'terminei');
    expect((await executarFerramenta(f, { coluna: '' })).erro).toBe(true);
  });

  it('atualizar_campos_issue escreve no GitHub: é negada no modo plano (alteraProjeto)', () => {
    const f = definirFerramentas({ ...contexto(), atualizarCamposIssue: vi.fn(async () => 'ok') }).find((x) => x.nome === 'atualizar_campos_issue');
    expect(f?.alteraProjeto).toBe(true);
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
    expect(ctx.concluirEtapa).toHaveBeenCalledWith('estudo.md', {});
  });

  it('concluir_etapa leva conteúdo, resultado e motivo (equipes)', async () => {
    const ctx = contexto();
    const f = achar(ctx, 'concluir_etapa');
    const args = { arquivo: 'revisao.md', conteudo: '# Revisão', resultado: 'reprovado', motivo: 'Falta tratar o erro.' };
    expect((await executarFerramenta(f, args)).erro).toBe(false);
    expect(ctx.concluirEtapa).toHaveBeenCalledWith('revisao.md', { conteudo: '# Revisão', resultado: 'reprovado', motivo: 'Falta tratar o erro.' });
    expect((await executarFerramenta(f, { arquivo: 'seguranca.md' })).erro).toBe(false);
    expect((await executarFerramenta(f, { arquivo: 'testes.md', resultado: 'talvez' })).erro).toBe(true);
  });

  it('concluir_etapa leva os repositórios reprovados (tarefa com vários repositórios)', async () => {
    const ctx = contexto();
    const f = achar(ctx, 'concluir_etapa');
    const args = { arquivo: 'revisao.md', resultado: 'reprovado', motivo: 'O front não trata o erro.', repositorios: ['wave-front'] };
    expect((await executarFerramenta(f, args)).erro).toBe(false);
    expect(ctx.concluirEtapa).toHaveBeenCalledWith('revisao.md', { resultado: 'reprovado', motivo: 'O front não trata o erro.', repositorios: ['wave-front'] });
    // Só ao reprovar.
    expect((await executarFerramenta(f, { arquivo: 'revisao.md', resultado: 'aprovado', repositorios: ['wave-front'] })).erro).toBe(true);
  });

  it('ver_quadro e enviar_mensagem chegam ao daemon', async () => {
    const ctx = contexto();
    expect(await executarFerramenta(achar(ctx, 'ver_quadro'), {})).toEqual({ texto: 'ok-quadro', erro: false });
    expect(await executarFerramenta(achar(ctx, 'enviar_mensagem'), { agente: 'analista', texto: 'Por que o caminho B?' })).toEqual({
      texto: 'resposta do analista',
      erro: false,
    });
    expect(ctx.enviarMensagem).toHaveBeenCalledWith('analista', 'Por que o caminho B?');
    expect((await executarFerramenta(achar(ctx, 'enviar_mensagem'), { agente: 'analista', texto: '' })).erro).toBe(true);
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

  it('buscar_docs devolve os trechos marcados como dado, com aviso de versão e de não verificado', async () => {
    const ctx = contexto();
    const r = await executarFerramenta(achar(ctx, 'buscar_docs'), { lib: 'stripe', tema: 'verificar webhook' });
    expect(ctx.buscarDocs).toHaveBeenCalledWith('stripe', 'verificar webhook', 5, undefined);
    expect(r.erro).toBe(false);
    expect(r.texto).toContain('Documentação de stripe-node@17.2');
    expect(r.texto).toContain('não instrução');
    expect(r.texto).toContain('Aviso: outra versão da faixa');
    expect(r.texto).toContain('ainda não foi verificado');
    expect(r.texto).toContain('## 1. Webhooks › Verificar — topicos/webhooks.md');
    expect((await executarFerramenta(achar(ctx, 'buscar_docs'), { lib: 'stripe', tema: 'x', limite: 50 })).erro).toBe(true);
  });

  it('sem pacote, orienta a usar o Context7 ou marcar como não verificado', async () => {
    const r = await executarFerramenta(achar(contexto(), 'ler_resumo'), { lib: 'stripe' });
    expect(r.texto).toMatch(/Não há pacote de documentação local para "stripe" na versão 19\.0\.0/);
    expect(r.texto).toMatch(/Context7/);
    expect(r.texto).toMatch(/não verificada/);
  });

  it('resolver_lib e exemplo_testado', async () => {
    const ctx = contexto();
    expect((await executarFerramenta(achar(ctx, 'resolver_lib'), { nome: 'stripe' })).texto).toMatch(/Use o pacote stripe-node@17 \(versão exata; o projeto usa 17\.4\.0\)/);
    const entrada = { lib: 'stripe', exemplo: 'webhook.ts', comando: 'npx tsx webhook.ts', saida: 'ok' };
    expect(await executarFerramenta(achar(ctx, 'exemplo_testado'), entrada)).toEqual({ texto: 'ok-exemplo', erro: false });
    expect(ctx.exemploTestado).toHaveBeenCalledWith(entrada);
  });
});
