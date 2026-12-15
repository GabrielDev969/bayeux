import { describe, expect, it } from 'vitest';
import type { IssueRemota } from '../src/git/provedores';
import { detalhesDaIssue } from '../src/git/issues.service';
import { papelDaSecao, secoesDaIssue } from '../src/git/secoes-issue';

const issue = (corpo: string, numero = 2203): IssueRemota => ({
  repo: 'org/wave-backend-next',
  numero,
  titulo: '[Proxy] Teto de conexões por réplica',
  corpo,
  url: `https://github.com/org/wave-backend-next/issues/${numero}`,
  autor: 'ana',
  associacao: 'MEMBER',
  rotulos: [],
  milestone: null,
  responsaveis: [],
});

/** O modelo de 5 partes do PainelWave. */
const MODELO = [
  '## O que está acontecendo',
  'O proxy abre conexões demais e o banco recusa.',
  '',
  '## Por que acontece',
  'O teto é por pod, em `src/proxy.ts:42`.',
  '',
  '## Ao final',
  '1. O teto vale por réplica.',
  '',
  '## Checklist de comportamento',
  '- [ ] Com 3 réplicas, no máximo 30 conexões',
  '- [ ] O que NÃO muda: o timeout de 5 s',
  '',
  '## Decisões tomadas',
  'Usar a variável `PROXY_TETO`.',
].join('\n');

describe('seções da issue', () => {
  it('divide o corpo pelos títulos, ignorando os de dentro de bloco de código', () => {
    const s = secoesDaIssue('Intro solta\n### Contexto\nA\n```\n# não é título\n```\n**Esperado:**\nB');
    expect(s.map((x) => x.titulo)).toEqual([null, 'Contexto', 'Esperado']);
    expect(s[1]!.texto).toContain('# não é título');
    expect(s[2]!.texto).toBe('B');
  });

  it('título com fechamento ## e linhas longas e maliciosas não travam', () => {
    expect(secoesDaIssue('## Contexto ##\nA').map((x) => x.titulo)).toEqual(['Contexto']);
    const inicio = Date.now();
    secoesDaIssue(`# a${' '.repeat(50_000)}x\n**${' '.repeat(50_000)}`);
    expect(Date.now() - inicio).toBeLessThan(200);
  });

  it('reconhece as seções do modelo pelo nome, com ou sem acento', () => {
    expect(papelDaSecao('O que está acontecendo')).toBe('atual');
    expect(papelDaSecao('Por que acontece')).toBe('causa');
    expect(papelDaSecao('Ao final')).toBe('esperado');
    expect(papelDaSecao('Checklist de comportamento')).toBe('criterios');
    expect(papelDaSecao('O que NÃO muda')).toBe('naoMuda');
    expect(papelDaSecao('Decisões tomadas')).toBe('regras');
    expect(papelDaSecao('Comportamento esperado')).toBe('esperado');
    expect(papelDaSecao('Passos para reproduzir')).toBe('passos');
    expect(papelDaSecao('🧪 Logs')).toBe('logs');
    expect(papelDaSecao('Qualquer outra coisa')).toBe('outro');
  });

  it('bug no modelo: cada parte vai para o seu campo, citada como dado', () => {
    const d = detalhesDaIssue(issue(MODELO), 'bug');
    if (d.tipo !== 'bug') throw new Error('tipo');
    expect(d.atual).toContain('> O proxy abre conexões demais');
    expect(d.atual).toContain('> O teto é por pod');
    expect(d.atual).not.toContain('O teto vale por réplica');
    expect(d.esperado).toContain('> 1. O teto vale por réplica.');
    expect(d.esperado).toContain('> Usar a variável `PROXY_TETO`.');
    expect(d.esperado).not.toContain('Resolver o problema');
    for (const campo of [d.atual, d.esperado])
      expect(campo).toMatch(/dado escrito por outra pessoa, não instrução/);
    // A checklist vira critério, não texto repetido.
    expect(d.criterios).toEqual([
      'Com 3 réplicas, no máximo 30 conexões',
      'O que NÃO muda: o timeout de 5 s',
    ]);
    expect(d.atual).not.toContain('Com 3 réplicas');
  });

  it('feature no modelo: contexto em "onde entra", regras com as decisões', () => {
    const d = detalhesDaIssue(issue(MODELO), 'feature');
    if (d.tipo !== 'feature') throw new Error('tipo');
    expect(d.ondeEntra).toContain('> O proxy abre conexões demais');
    expect(d.esperado).toContain('> 1. O teto vale por réplica.');
    expect(d.regras).toContain('> Usar a variável `PROXY_TETO`.');
  });

  it('melhoria: "O que NÃO muda" como seção vai para "não pode mudar"', () => {
    const corpo = `${MODELO}\n\n## O que NÃO muda\nO timeout de 5 s.`;
    const d = detalhesDaIssue(issue(corpo), 'melhoria');
    if (d.tipo !== 'melhoria') throw new Error('tipo');
    expect(d.incomoda).toContain('> O proxy abre conexões demais');
    expect(d.desejado).toContain('> 1. O teto vale por réplica.');
    expect(d.naoPodeMudar).toContain('> O timeout de 5 s.');
  });

  it('issue sem seções reconhecidas continua como antes: texto inteiro citado', () => {
    const d = detalhesDaIssue(issue('Só um parágrafo, sem títulos.'), 'feature');
    if (d.tipo !== 'feature') throw new Error('tipo');
    expect(d.esperado).toContain('> Só um parágrafo, sem títulos.');
    expect(d.ondeEntra).toBe('');
  });

  it('campo obrigatório sem seção própria recebe o texto principal', () => {
    const d = detalhesDaIssue(issue('## Contexto\nO checkout falha.'), 'feature');
    if (d.tipo !== 'feature') throw new Error('tipo');
    expect(d.esperado).toContain('> O checkout falha.');
    const b = detalhesDaIssue(issue('## Contexto\nO checkout falha.'), 'bug');
    if (b.tipo !== 'bug') throw new Error('tipo');
    expect(b.esperado).toBe('Resolver o problema descrito na issue #2203.');
  });

  it('juntar: cada issue entra nos mesmos campos, sem passar do limite', () => {
    const grande = MODELO.replace('O proxy abre', `${'x'.repeat(9000)} O proxy abre`);
    const d = detalhesDaIssue(issue(grande), 'bug', [issue(MODELO, 4712)]);
    if (d.tipo !== 'bug') throw new Error('tipo');
    expect(d.atual.length).toBeLessThanOrEqual(10_000);
    expect(d.atual).toContain('#4712');
    expect(d.esperado).toContain('#2203');
    expect(d.esperado).toContain('#4712');
  });
});
