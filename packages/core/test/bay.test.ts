import { describe, expect, it } from 'vitest';
import {
  AnexoBay,
  CampoBay,
  ClassificacaoFrase,
  DadosAcaoBay,
  MensagemBay,
  MensagemParaBay,
  ROTULO_ACAO_BAY,
  TIPOS_ACAO_BAY,
} from '../src/schemas/bay.js';

const projeto = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('ações novas do Bay (v0.15)', () => {
  it('todo tipo novo tem rótulo', () => {
    for (const t of TIPOS_ACAO_BAY) expect(ROTULO_ACAO_BAY[t]).toBeTruthy();
    expect(TIPOS_ACAO_BAY).toContain('mover_coluna');
  });

  it('adicionar_repositorio aceita só um de link e caminho', () => {
    const base = { tipo: 'adicionar_repositorio', projeto };
    expect(DadosAcaoBay.safeParse({ ...base, link: 'https://github.com/a/b' }).success).toBe(true);
    expect(DadosAcaoBay.safeParse({ ...base, caminho: '/x/y', papel: 'backend' }).success).toBe(true);
    expect(DadosAcaoBay.safeParse({ ...base, link: 'https://github.com/a/b', caminho: '/x' }).success).toBe(false);
    expect(DadosAcaoBay.safeParse(base).success).toBe(false);
  });

  it('mover_coluna exige coluna e código da tarefa', () => {
    expect(DadosAcaoBay.safeParse({ tipo: 'mover_coluna', projeto, tarefa: 'T-001' }).success).toBe(false);
    expect(DadosAcaoBay.safeParse({ tipo: 'mover_coluna', projeto, tarefa: 'T-001', coluna: 'Done' }).success).toBe(true);
  });

  it('criar_workspace aceita até 10 links', () => {
    const links = (n: number) => Array.from({ length: n }, (_, i) => `https://github.com/a/r${i}`);
    const dados = (n: number) => ({ tipo: 'criar_workspace', nome: 'W', pasta: '/tmp/w', repositorios: links(n) });
    expect(DadosAcaoBay.safeParse(dados(10)).success).toBe(true);
    expect(DadosAcaoBay.safeParse(dados(0)).success).toBe(true);
    expect(DadosAcaoBay.safeParse(dados(11)).success).toBe(false);
  });

  it('as demais ações novas validam', () => {
    const ok = (d: unknown) => expect(DadosAcaoBay.safeParse(d).success).toBe(true);
    ok({ tipo: 'importar_issues', projeto, filtro: {}, issues: [{ repo: 'a/b', numero: 3 }] });
    ok({ tipo: 'ligar_board', projeto, link: 'https://github.com/orgs/o/projects/1' });
    ok({ tipo: 'importar_issues_novas', projeto, todas: true });
    ok({ tipo: 'dispensar_issues_novas', projeto, itens: [{ repo: 'a/b', numero: 1 }] });
    ok({ tipo: 'abrir_projeto', caminho: '/x', criar: { nome: 'P' } });
    ok({ tipo: 'importar_skills', projeto, pasta: '/x' });
    ok({ tipo: 'gerar_instrucoes', projeto });
    ok({ tipo: 'reindexar_grafo', projeto, completo: true });
    expect(DadosAcaoBay.safeParse({ tipo: 'dispensar_issues_novas', projeto }).success).toBe(false);
  });
});

describe('campo, anexo e classificação', () => {
  it('CampoBay recusa tipo senha', () => {
    expect(CampoBay.safeParse({ tipo: 'senha', para: 'ligar_board', rotulo: 'x' }).success).toBe(false);
    expect(CampoBay.safeParse({ tipo: 'link', para: 'ligar_board', rotulo: 'Link do board' }).success).toBe(true);
  });

  it('MensagemBay antiga lê com campo null', () => {
    const m = MensagemBay.parse({ papel: 'bay', texto: 'oi', em: new Date().toISOString() });
    expect(m.campo).toBeNull();
  });

  it('MensagemParaBay aceita anexo, mas exige texto', () => {
    expect(MensagemParaBay.safeParse({ texto: '(link colado)', anexo: { tipo: 'link', valor: 'https://x.y' } }).success).toBe(true);
    expect(MensagemParaBay.safeParse({ texto: '', anexo: { tipo: 'link', valor: 'https://x.y' } }).success).toBe(false);
    expect(AnexoBay.safeParse({ tipo: 'link', valor: '  ' }).success).toBe(false);
  });

  it('ClassificacaoFrase', () => {
    expect(ClassificacaoFrase.options).toEqual(['confirma', 'pergunta', 'muda', 'nega', 'outro']);
  });
});
