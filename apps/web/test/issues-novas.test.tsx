import type { IssueNova } from '@bayeux/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { VisaoIssuesNovas, textoIssuesNovas } from '../src/quadros/AvisoIssuesNovas';

/** Aviso das issues novas no Kanban (v0.14, Task 12). */

const issue = (n: number): IssueNova => ({ repo: 'org/painel', numero: n, titulo: `Issue ${n}`, url: `https://github.com/org/painel/issues/${n}` });
const nada = () => undefined;

describe('aviso das issues novas', () => {
  it('escreve o texto no plural e no singular', () => {
    expect(textoIssuesNovas(2, 'PainelWave')).toBe('2 issues novas para você no PainelWave');
    expect(textoIssuesNovas(1, 'PainelWave')).toBe('1 issue nova para você no PainelWave');
  });

  it('lista as issues com importar e dispensar', () => {
    const html = renderToStaticMarkup(<VisaoIssuesNovas issues={[issue(2), issue(3)]} quadro="PainelWave" aoImportar={nada} aoDispensar={nada} />);
    expect(html).toContain('2 issues novas para você no PainelWave');
    expect(html).toContain('org/painel#2');
    expect(html).toContain('org/painel#3');
    expect(html).toContain('Importar todas');
    expect(html.match(/Dispensar/g)).toHaveLength(2);
  });

  it('sem issues novas não mostra nada', () => {
    expect(renderToStaticMarkup(<VisaoIssuesNovas issues={[]} quadro="PainelWave" aoImportar={nada} aoDispensar={nada} />)).toBe('');
  });
});
