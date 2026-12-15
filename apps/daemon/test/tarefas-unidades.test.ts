import { DetalhesTarefa } from '@bayeux/core';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LIMITES, sugerirComplexidade } from '../src/tarefas/complexidade';
import { carimbo, criarEntregaveis, pastaDaTarefa, registrarPrompt } from '../src/tarefas/entregaveis';
import { REGRAS, montarPrompt, trocarCodigo, type DadosPrompt } from '../src/tarefas/prompt';

const bug = DetalhesTarefa.parse({
  tipo: 'bug',
  atual: 'O total ignora o cupom',
  esperado: 'O total aplica o desconto',
  passos: '1. Adicione um produto\n2. Aplique o cupom DEZ',
  criterios: ['Total com cupom correto'],
});

const base: DadosPrompt = {
  codigo: 'T-012',
  titulo: 'Total do carrinho errado com cupom',
  detalhes: bug,
  complexidade: 'media',
  notas: ['.bayeux/grafo/telas/tela-checkout.md', '.bayeux/grafo/modulos/modulo-cupons.md'],
  arquivos: ['src/components/checkout/CartSummary.tsx', 'src/modules/coupons/coupons.service.ts'],
  docs: [],
  pasta: '.bayeux/tarefas/T-012-total-do-carrinho-errado-com-cupom',
};

describe('prompt gerado', () => {
  it('bug segue a estrutura da especificação', () => {
    expect(montarPrompt(base)).toBe(
      [
        '# Tarefa T-012 — Bug: Total do carrinho errado com cupom',
        'Tipo: bug · Complexidade: média',
        'Contexto: leia .bayeux/grafo/telas/tela-checkout.md e .bayeux/grafo/modulos/modulo-cupons.md',
        'Arquivos prováveis: src/components/checkout/CartSummary.tsx, src/modules/coupons/coupons.service.ts',
        'Comportamento atual: O total ignora o cupom',
        'Comportamento esperado: O total aplica o desconto',
        'Passos para reproduzir:\n1. Adicione um produto\n2. Aplique o cupom DEZ',
        'Critérios de aceite:',
        '- [ ] Total com cupom correto',
        'Entregáveis: .bayeux/tarefas/T-012-total-do-carrinho-errado-com-cupom/ (pedido.md, estudo.md, execucao.md, revisao.md, testes.md)',
        REGRAS,
        '',
      ].join('\n'),
    );
  });

  it('usa caminhos simples, sem @-menção', () => {
    expect(montarPrompt(base)).not.toMatch(/@\S/);
  });

  it('cita docs da stack quando existem', () => {
    expect(montarPrompt({ ...base, docs: ['.bayeux/docs/stripe-node@17'] })).toContain('Docs da stack: .bayeux/docs/stripe-node@17');
  });

  it('sem lugar escolhido aponta para o mapa e omite arquivos', () => {
    const p = montarPrompt({ ...base, notas: [], arquivos: [] });
    expect(p).toContain('Contexto: nenhum lugar do grafo foi escolhido; comece pelo mapa em .bayeux/grafo/');
    expect(p).not.toContain('Arquivos prováveis');
  });

  it.each([
    [{ tipo: 'feature', ondeEntra: 'Checkout', esperado: 'Parcelar', regras: 'Até 12x' }, ['Tipo: nova feature', 'Onde entra: Checkout', 'Regras de negócio: Até 12x', '- [ ] Há testes para o novo comportamento']],
    [{ tipo: 'melhoria', incomoda: 'Lento', desejado: 'Rápido' }, ['Tipo: melhoria', 'O que incomoda: Lento', 'Resultado desejado: Rápido']],
    [{ tipo: 'refatoracao', desejado: 'Serviço único', naoPodeMudar: 'A API' }, ['Tipo: refatoração', 'O que não pode mudar: A API']],
    [{ tipo: 'documentacao', objetivo: 'README da API' }, ['Tipo: documentação', 'Objetivo: README da API', '- [ ] O objetivo foi atingido']],
    [{ tipo: 'outro', objetivo: 'Atualizar dependências', esperado: 'Tudo verde' }, ['Tipo: outro', 'Resultado esperado: Tudo verde']],
  ])('campos do tipo %#', (detalhes, trechos) => {
    const p = montarPrompt({ ...base, detalhes: DetalhesTarefa.parse(detalhes) });
    for (const t of trechos) expect(p).toContain(t);
    expect(p).not.toContain('Comportamento atual');
  });

  it('troca o código no título e na pasta', () => {
    const p = trocarCodigo(montarPrompt(base), 'T-012', 'T-013', '.bayeux/tarefas');
    expect(p).toContain('# Tarefa T-013 — Bug');
    expect(p).toContain('.bayeux/tarefas/T-013-total');
    expect(p).not.toContain('T-012');
  });
});

describe('sugestão de complexidade', () => {
  const sinais = { detalhes: bug, locais: 1, arquivos: 2, vizinhos: 2 };

  it('bug pequeno e localizado é simples', () => {
    expect(sugerirComplexidade(sinais).nivel).toBe('simples');
  });

  it('sem lugar escolhido sobe para média', () => {
    const s = sugerirComplexidade({ ...sinais, locais: 0, arquivos: 0 });
    expect(s.nivel).toBe('media');
    expect(s.motivos.join(' ')).toMatch(/Nenhum lugar/);
  });

  it('muitos lugares, arquivos e palavras difíceis viram complexa', () => {
    const detalhes = DetalhesTarefa.parse({ tipo: 'bug', atual: 'Às vezes o total some', esperado: 'Nunca some' });
    const s = sugerirComplexidade({ detalhes, locais: LIMITES.locaisDemais, arquivos: LIMITES.arquivosDemais + 1, vizinhos: 0 });
    expect(s.nivel).toBe('complexa');
    expect(s.motivos.join(' ')).toContain('"as vezes"');
  });

  it('documentação desce um nível', () => {
    const detalhes = DetalhesTarefa.parse({ tipo: 'documentacao', objetivo: 'README' });
    expect(sugerirComplexidade({ ...sinais, detalhes, locais: 0 }).nivel).toBe('simples');
  });
});

describe('pasta de entregáveis', () => {
  let raiz: string;
  beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-entregaveis-'));
  });
  afterEach(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  it('nome com código e slug do título', () => {
    expect(pastaDaTarefa('T-001', 'Total do carrinho: errado!', '.bayeux/tarefas')).toBe('.bayeux/tarefas/T-001-total-do-carrinho-errado');
    expect(pastaDaTarefa('T-002', '!!!', '.bayeux/tarefas')).toBe('.bayeux/tarefas/T-002');
    expect(pastaDaTarefa('T-003', 'a'.repeat(80), '.bayeux/tarefas').length).toBeLessThanOrEqual('.bayeux/tarefas/T-003-'.length + 48);
  });

  it('cria pedido.md com o prompt e os demais vazios, sem sobrescrever', async () => {
    const pasta = '.bayeux/tarefas/T-001-x';
    await mkdir(join(raiz, pasta), { recursive: true });
    await writeFile(join(raiz, pasta, 'estudo.md'), 'já existia');
    const criados = await criarEntregaveis(raiz, pasta, '# Tarefa T-001\n');
    expect(criados).not.toContain(`${pasta}/estudo.md`);
    expect((await readdir(join(raiz, pasta))).sort()).toEqual(['estudo.md', 'execucao.md', 'pedido.md', 'revisao.md', 'testes.md']);
    expect(await readFile(join(raiz, pasta, 'pedido.md'), 'utf8')).toBe('# Tarefa T-001\n');
    expect(await readFile(join(raiz, pasta, 'estudo.md'), 'utf8')).toBe('já existia');
    expect(await readFile(join(raiz, pasta, 'testes.md'), 'utf8')).toBe('');
  });

  it('histórico de prompts com carimbo e sem colisão', async () => {
    const data = new Date(2026, 11, 13, 9, 5, 7);
    expect(carimbo(data)).toBe('20261213-090507');
    const a = await registrarPrompt(raiz, '.bayeux', 'T-001', 'v1', data);
    const b = await registrarPrompt(raiz, '.bayeux', 'T-001', 'v2', data);
    expect(a).toBe('.bayeux/prompts/T-001-20261213-090507.md');
    expect(b).toBe('.bayeux/prompts/T-001-20261213-090507-2.md');
    expect(await readFile(join(raiz, b), 'utf8')).toBe('v2');
  });

  it('recusa gravar por link simbólico', async () => {
    const fora = await mkdtemp(join(tmpdir(), 'bayeux-fora-'));
    await mkdir(join(raiz, '.bayeux'), { recursive: true });
    await symlink(fora, join(raiz, '.bayeux', 'tarefas'));
    await expect(criarEntregaveis(raiz, '.bayeux/tarefas/T-001-x', 'p')).rejects.toMatchObject({ response: { mensagem: expect.stringMatching(/link simbólico/) } });
    expect(await readdir(fora)).toEqual([]);
    await rm(fora, { recursive: true, force: true });
  });
});
