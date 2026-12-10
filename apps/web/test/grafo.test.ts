import { describe, expect, it } from 'vitest';
import { hashUnitario, iteracoesPara, posicaoInicial, tamanhoDoNo } from '@/grafo/layout';
import { converterWikilinks, noDoLink, semSecoes, semTituloPrincipal } from '@/grafo/wikilinks';

describe('links [[...]] das notas', () => {
  it('vira link interno com o id do nó', () => {
    expect(converterWikilinks('- chama [[rota-api-post-api-pagamentos]] · `a.ts:3`')).toBe(
      '- chama [rota-api-post-api-pagamentos](#no:rota-api-post-api-pagamentos) · `a.ts:3`',
    );
    expect(converterWikilinks('[[modulo-lib|Biblioteca]]')).toBe('[Biblioteca](#no:modulo-lib)');
  });

  it('não mexe em código', () => {
    expect(converterWikilinks('`[[x]]` e ```\n[[y]]\n``` mas [[z]]')).toBe('`[[x]]` e ```\n[[y]]\n``` mas [z](#no:z)');
  });

  it('lê o id de volta do link', () => {
    expect(noDoLink('#no:tela-checkout')).toBe('tela-checkout');
    expect(noDoLink('https://exemplo.com')).toBeNull();
    expect(noDoLink(undefined)).toBeNull();
  });

  it('tira as seções que o painel já mostra', () => {
    const nota = '> aviso\n\n## Arquivos\n\n- a.ts\n\n## Símbolos\n\n- `f` · a.ts:1\n\n## Depende de\n\n- importa [[x]]\n';
    expect(semSecoes(nota, ['Arquivos', 'Depende de'])).toBe('> aviso\n\n## Símbolos\n\n- `f` · a.ts:1');
  });

  it('tira só o título principal', () => {
    expect(semTituloPrincipal('# Tela: /x\n\n> aviso\n\n## Arquivos')).toBe('> aviso\n\n## Arquivos');
  });
});

describe('layout', () => {
  it('posição inicial é estável e fica no setor do tipo', () => {
    expect(posicaoInicial('tela-a', 'tela')).toEqual(posicaoInicial('tela-a', 'tela'));
    expect(hashUnitario('x')).toBeGreaterThanOrEqual(0);
    expect(hashUnitario('x')).toBeLessThan(1);
  });

  it('usa menos iterações por quadro em grafos grandes', () => {
    expect(iteracoesPara(100, true).porQuadro).toBeGreaterThan(iteracoesPara(3000, true).porQuadro);
    expect(tamanhoDoNo(0)).toBe(3);
    expect(tamanhoDoNo(1000)).toBe(9);
  });
});
