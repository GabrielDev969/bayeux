import type { AcaoBay } from '@bayeux/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CartaoAcao } from '../src/bay/Bay';

const acao = (corpo: string, raiz: { corpo: string } | null = null): AcaoBay => ({
  n: 0,
  tipo: 'enviar_tarefa_github',
  dados: { envio: { issues: [{ repo: 'dono/api', corpo }], raiz } },
  titulo: 'Enviar T-001 ao GitHub',
  detalhes: ['Board: Painel', 'Corpo: começo do corpo'],
  aviso: null,
  erros: [],
  estado: 'pendente',
  resultado: null,
  projetoId: null,
  tarefaId: null,
  anterior: null,
  confirmadaPor: null,
});

describe('cartão do envio ao GitHub', () => {
  it('mostra o trecho e o corpo completo recolhível', () => {
    const longo = `${'a'.repeat(700)}FIM-DO-CORPO`;
    const html = renderToStaticMarkup(<CartaoAcao a={acao(longo)} ocupado={false} decidir={() => {}} abrir={null} />);
    expect(html).toContain('Corpo: começo do corpo');
    expect(html).toContain('Ver corpo completo (dono/api)');
    expect(html).toContain('FIM-DO-CORPO');
  });

  it('o corpo completo da issue raiz também pode ser lido', () => {
    const html = renderToStaticMarkup(<CartaoAcao a={acao('x', { corpo: 'CORPO-DA-RAIZ' })} ocupado={false} decidir={() => {}} abrir={null} />);
    expect(html).toContain('Ver corpo completo (issue raiz)');
    expect(html).toContain('CORPO-DA-RAIZ');
  });

  it('outras ações não ganham o recolhível', () => {
    const html = renderToStaticMarkup(<CartaoAcao a={{ ...acao('x'), tipo: 'pausar' }} ocupado={false} decidir={() => {}} abrir={null} />);
    expect(html).not.toContain('Ver corpo completo');
  });
});
