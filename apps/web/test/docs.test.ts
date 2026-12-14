import { describe, expect, it } from 'vitest';
import {
  agruparArquivosPacote,
  caminhoNovoValido,
  emAndamento,
  faixaSugerida,
  idDoPacote,
  lerDependencias,
  linguagemArquivoPacote,
  progresso,
  versaoDoPacote,
} from '@/biblioteca/docs/modelos';

describe('pacotes de docs na interface', () => {
  it('faixa sugerida igual à do daemon', () => {
    expect(faixaSugerida('17')).toBe('>=17.0.0 <18.0.0');
    expect(faixaSugerida('17.2')).toBe('>=17.2.0 <18.0.0');
    expect(faixaSugerida('0.4')).toBe('>=0.4.0 <0.5.0');
    expect(faixaSugerida('abc')).toBe('');
  });

  it('id, versão e dependências do pedido de criação', () => {
    expect(idDoPacote('@nestjs/core')).toBe('nestjs-core');
    expect(idDoPacote('Stripe')).toBe('stripe');
    expect(versaoDoPacote('17.4.0')).toBe('17');
    expect(versaoDoPacote('0.4.2')).toBe('0.4');
    expect(versaoDoPacote(null)).toBe('');
    expect(lerDependencias('stripe, @stripe/stripe-js  stripe')).toEqual(['stripe', '@stripe/stripe-js']);
  });

  it('progresso da criação', () => {
    expect(progresso({ etapa: 'coletando', feitos: 0, total: 0 })).toBeNull();
    expect(progresso({ etapa: 'gerando', feitos: 2, total: 4 })).toBe(0.5);
    expect(progresso({ etapa: 'previa', feitos: 0, total: 0 })).toBe(1);
    expect(emAndamento({ etapa: 'ajustando' })).toBe(true);
    expect(emAndamento({ etapa: 'previa' })).toBe(false);
  });

  it('arquivos agrupados na ordem do formato', () => {
    const grupos = agruparArquivosPacote([
      { caminho: 'exemplos/b.ts' },
      { caminho: 'topicos/webhooks.md' },
      { caminho: 'armadilhas.md' },
      { caminho: 'resumo.md' },
      { caminho: 'topicos/checkout.md' },
    ]);
    expect(grupos.map(([g, l]) => [g, l.map((a) => a.caminho)])).toEqual([
      ['geral', ['resumo.md', 'armadilhas.md']],
      ['topicos', ['topicos/checkout.md', 'topicos/webhooks.md']],
      ['exemplos', ['exemplos/b.ts']],
    ]);
  });

  it('caminhos aceitos e linguagem do editor', () => {
    expect(caminhoNovoValido('topicos/webhooks.md')).toBe(true);
    expect(caminhoNovoValido('exemplos/webhook.ts')).toBe(true);
    expect(caminhoNovoValido('../fora.md')).toBe(false);
    expect(caminhoNovoValido('topicos/')).toBe(false);
    expect(linguagemArquivoPacote('resumo.md')).toBe('markdown');
    expect(linguagemArquivoPacote('exemplos/x.ts')).toBe('texto');
  });
});
