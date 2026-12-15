import type { ArquivoInstrucao, EstadoArquivo, GrupoArquivo, RelatorioGeracao } from '@bayeux/core';
import type { StatusAba } from '@/estado/abas';

export const ROTULO_GRUPO: Record<GrupoArquivo, string> = {
  projeto: 'Projeto',
  memoria: 'Memória',
  agentes: 'Agentes',
  skills: 'Skills',
  regras: 'Regras com escopo',
  extras: 'Extras do Claude Code',
  gerados: 'Gerados para o Claude Code',
};

export const ORDEM_GRUPOS: GrupoArquivo[] = ['projeto', 'memoria', 'agentes', 'skills', 'regras', 'extras', 'gerados'];

export const ROTULO_ESTADO: Record<EstadoArquivo, string> = {
  ok: 'Em dia',
  'editado-a-mao': 'Editado à mão',
  'fonte-mudou': 'A fonte mudou: gere de novo',
  ausente: 'Ausente',
  'de-fora': 'Seu arquivo, mantido como está',
};

/** Cor do ponto de estado (reaproveita as cores de status); `null` quando está em dia. */
export function statusDoArquivo(arquivo: Pick<ArquivoInstrucao, 'estado' | 'erro'>): StatusAba | null {
  if (arquivo.erro) return 'falhou';
  if (arquivo.estado === 'editado-a-mao') return 'aguardando';
  if (arquivo.estado === 'fonte-mudou') return 'revisando';
  if (arquivo.estado === 'ausente') return 'falhou';
  return null;
}

/** Nome curto para a lista: `<pasta de dados>/agentes/revisor.md` → `revisor`. */
export function nomeNaLista(arquivo: Pick<ArquivoInstrucao, 'caminho' | 'grupo'>, pastaDados: string): string {
  const c = arquivo.caminho;
  const pasta = `${pastaDados}/`;
  if (c === `${pasta}projeto.md`) return 'Descrição do projeto';
  if (arquivo.grupo === 'agentes') return c.slice(`${pasta}agentes/`.length, -'.md'.length);
  if (arquivo.grupo === 'skills') return c.slice(`${pasta}skills/`.length).split('/')[0] ?? c;
  if (arquivo.grupo === 'memoria') return c.slice(`${pasta}memoria/`.length);
  if (arquivo.grupo === 'regras') return c.slice(`${pasta}regras/`.length, -'.md'.length);
  if (arquivo.grupo === 'extras') return c.slice(`${pasta}adaptadores/claude-code/`.length);
  return c;
}

export type Linguagem = 'markdown' | 'json' | 'yaml' | 'texto';

export function linguagemDe(caminho: string): Linguagem {
  if (caminho.endsWith('.md')) return 'markdown';
  if (caminho.endsWith('.json')) return 'json';
  if (caminho.endsWith('.yaml')) return 'yaml';
  return 'texto';
}

export function agruparArquivos(arquivos: ArquivoInstrucao[]): [GrupoArquivo, ArquivoInstrucao[]][] {
  return ORDEM_GRUPOS.map((g) => [g, arquivos.filter((a) => a.grupo === g)] as [GrupoArquivo, ArquivoInstrucao[]]).filter(
    ([g, lista]) => lista.length > 0 || g === 'agentes' || g === 'skills' || g === 'regras',
  );
}

export function modeloNovoAgente(): string {
  return `---
papel: Descreva em uma frase o que este agente faz e quando usá-lo.
nivel_modelo: medio
esforco: medio
ferramentas: [leitura]
---

Instruções do agente.
`;
}

export function modeloNovaSkill(nome: string): string {
  return `---
name: ${nome}
description: Use quando... (diga em uma frase quando a IA deve carregar esta skill).
---

# ${nome}

Passos da skill.
`;
}

/** Regra com escopo: só entra no contexto quando a IA mexe nos arquivos de `caminhos` (v0.6). */
export function modeloNovaRegra(): string {
  return `---
descricao: Diga em uma frase do que a regra trata.
caminhos:
  - apps/web/**
---

Regras para os arquivos acima (convenções, cuidados, comandos). Elas só entram no contexto quando a IA lê esses arquivos.
`;
}

/** Resumo de uma geração para o usuário. */
export function resumirRelatorio(r: RelatorioGeracao): string {
  const partes: string[] = [];
  if (r.criados.length) partes.push(`${r.criados.length} criado${r.criados.length > 1 ? 's' : ''}`);
  if (r.atualizados.length) partes.push(`${r.atualizados.length} atualizado${r.atualizados.length > 1 ? 's' : ''}`);
  if (r.removidos.length) partes.push(`${r.removidos.length} removido${r.removidos.length > 1 ? 's' : ''}`);
  if (r.importados.length) partes.push(`${r.importados.length} importado${r.importados.length > 1 ? 's' : ''} para a fonte`);
  if (r.pulados.length) partes.push(`${r.pulados.length} editado${r.pulados.length > 1 ? 's' : ''} à mão mantido${r.pulados.length > 1 ? 's' : ''}`);
  if (r.preservados.length) partes.push(`${r.preservados.length} arquivo${r.preservados.length > 1 ? 's' : ''} seu${r.preservados.length > 1 ? 's' : ''} mantido${r.preservados.length > 1 ? 's' : ''}`);
  return partes.length === 0 ? 'Tudo já estava em dia.' : `${partes.join(', ')}.`;
}
