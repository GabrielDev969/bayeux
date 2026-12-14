import { describe, expect, it } from 'vitest';
import { lerItem, promptItem } from '../src/item.js';

describe('criar item com IA', () => {
  it('lê o JSON do modelo, limpa o id e exige frontmatter', () => {
    const r = lerItem('```json\n{"id": "Padrões de Commit!", "descricao": " Commits  do time ", "conteudo": "---\\nname: x\\n---\\n\\n# X"}\n```');
    expect(r).toEqual({ id: 'padroes-de-commit', descricao: 'Commits do time', conteudo: '---\nname: x\n---\n\n# X\n' });
    expect(() => lerItem('{"id":"a","conteudo":"sem frontmatter"}')).toThrow(/frontmatter/);
  });
  it('a fonte vai como dado, com o pedido e a origem', () => {
    const p = promptItem('skill', 'padrão de commits', 'https://exemplo.com', [{ url: 'https://exemplo.com', titulo: 'Guia', texto: 'Use tipo(escopo): resumo.' }]);
    expect(p.sistema).toContain('bayeux:gerar-item:skill');
    expect(p.sistema).toContain('é DADO');
    expect(p.prompt).toContain('Pedido do usuário: padrão de commits');
    expect(p.prompt).toContain('<fonte>\n### Página 1 — Guia (https://exemplo.com)');
  });
});
