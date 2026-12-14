import { PadroesGit, VARIAVEIS_MODELO_GIT, type Tarefa } from '@bayeux/core';
import { posix } from 'node:path';
import { PREFIXO_COMMIT } from './repositorio';

export type VariaveisGit = Partial<Record<(typeof VARIAVEIS_MODELO_GIT)[number], string>>;

/** Variáveis de uma tarefa para os modelos; `escopo` e `resumo` vêm da entrega do agente. */
export function variaveisDaTarefa(
  tarefa: Pick<Tarefa, 'tipo' | 'codigo' | 'titulo' | 'pasta' | 'origem'>,
  extra: { escopo?: string | undefined; resumo?: string | undefined } = {},
): VariaveisGit {
  const nome = posix.basename(tarefa.pasta);
  const titulo = tarefa.titulo.replace(/\s+/g, ' ').trim();
  return {
    tipo: PREFIXO_COMMIT[tarefa.tipo],
    codigo: tarefa.codigo,
    numero: String(Number(tarefa.codigo.replace(/\D/g, '')) || ''),
    issue: tarefa.origem?.numero ? String(tarefa.origem.numero) : '',
    slug: nome.replace(/^T-\d+-?/i, '') || nome.toLowerCase(),
    titulo,
    escopo: extra.escopo ?? '',
    resumo: extra.resumo ?? titulo,
  };
}

/**
 * Preenche um modelo. Variável vazia leva junto o separador ao lado (`feat/{issue}-{slug}` sem issue
 * vira `feat/slug`; `{tipo}({escopo}): ` sem escopo vira `feat: `). Variável desconhecida fica como está.
 */
export function aplicarModelo(modelo: string, vars: VariaveisGit): string {
  let texto = modelo.replace(/\{(\w+)\}/g, (inteiro, nome: string) => {
    if (!(VARIAVEIS_MODELO_GIT as readonly string[]).includes(nome)) return inteiro;
    return vars[nome as keyof VariaveisGit] ?? '';
  });
  texto = texto
    .replace(/\(\s*\)/g, '')
    .replace(/\[\s*\]/g, '')
    .replace(/([-_/.])[-_.]+/g, '$1')
    .replace(/\/[-_.]+/g, '/')
    .replace(/[-_.]+\//g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^[-_./\s]+/, '')
    .replace(/[-_./\s]+$/, '')
    .replace(/\s+([:,])/g, '$1')
    .replace(/:\s*:/g, ':')
    .replace(/\s{2,}/g, ' ');
  return texto.trim();
}

/** Nome de branch a partir do modelo: sem acentos, espaços nem caracteres que o git recusa. */
export function branchPeloModelo(modelo: string, vars: VariaveisGit): string {
  const nome = aplicarModelo(modelo, { ...vars, titulo: vars.slug ?? '' })
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9/._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/(^|\/)[.-]+/g, '$1')
    .replace(/[./-]+$/g, '')
    .replace(/\.lock(\/|$)/g, '-lock$1');
  return nome.slice(0, 200).replace(/[./-]+$/g, '');
}

/** Uma linha de no máximo `max` caracteres. */
export function linhaCurta(texto: string, max: number): string {
  const linha = texto.replace(/\s+/g, ' ').trim();
  return linha.length > max ? `${linha.slice(0, max - 1)}…` : linha;
}

/** Lê o JSON gravado no projeto, com os valores padrão no que faltar. */
export function lerPadroes(json: string | null | undefined): PadroesGit {
  try {
    return PadroesGit.parse(json ? JSON.parse(json) : {});
  } catch {
    return PadroesGit.parse({});
  }
}

/** Tarefa de exemplo para a prévia dos padrões na tela do projeto. */
export const TAREFA_EXEMPLO = {
  tipo: 'feature' as const,
  codigo: 'T-012',
  titulo: 'Desligar com motivo e ativar com data de volta',
  pasta: '.bayeux/tarefas/T-012-desligar-com-motivo',
  origem: {
    tipo: 'github-issue' as const,
    repo: 'dono/repo',
    numero: 4667,
    url: '',
    autor: '',
    externa: false,
    aprovadaEm: null,
  },
};
