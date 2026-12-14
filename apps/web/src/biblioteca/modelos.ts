import {
  LINGUAGENS,
  type Linguagem,
  type MetadadosItem,
  type OrigemItem,
  type TipoItem,
} from '@bayeux/core';
import {
  modeloNovaRegra,
  modeloNovaSkill,
  modeloNovoAgente,
  type Linguagem as LinguagemEditor,
} from '@/instrucoes/modelos';

export const ROTULO_LINGUAGEM: Record<Linguagem, string> = {
  js: 'JavaScript',
  ts: 'TypeScript',
  java: 'Java',
  python: 'Python',
};
export const ORDEM_LINGUAGENS = LINGUAGENS;

export const ROTULO_PLURAL: Record<TipoItem, string> = {
  padrao: 'Padrões',
  skill: 'Skills',
  agente: 'Agentes',
  equipe: 'Equipes',
};
export const ORDEM_TIPOS: TipoItem[] = ['agente', 'skill', 'padrao', 'equipe'];

/** O arquivo editado na tela (o principal de cada tipo). */
export const ARQUIVO_PRINCIPAL: Record<TipoItem, string> = {
  padrao: 'padrao.md',
  skill: 'SKILL.md',
  agente: 'agente.md',
  equipe: 'equipe.yaml',
};

export const DESCRICAO_TIPO: Record<TipoItem, string> = {
  agente: 'Vai para .bayeux/agentes/ e vira .claude/agents/ no projeto.',
  skill: 'Vai para .bayeux/skills/ e vira .claude/skills/ no projeto.',
  padrao:
    'Vira uma regra em .bayeux/regras/ (.claude/rules/), carregada só nos arquivos indicados.',
  equipe: 'Vai para .bayeux/equipes/. Quem roda as etapas é o orquestrador (v0.10).',
};

export const linguagemDoEditor = (tipo: TipoItem): LinguagemEditor =>
  tipo === 'equipe' ? 'yaml' : 'markdown';

export function modeloDoTipo(tipo: TipoItem, id: string): string {
  const nome = id || 'nome-do-item';
  if (tipo === 'agente') return modeloNovoAgente();
  if (tipo === 'skill') return modeloNovaSkill(nome);
  if (tipo === 'padrao') return modeloNovaRegra();
  return `nome: ${nome}
linguagens: [js, ts]
etapas:
  - estudo:   { agente: analista }
  - execucao: { agente: dev-fullstack-ts }
  - revisao:  { agente: revisor-js, se_reprovar: execucao }
max_paralelo: 3
max_retornos: 3
`;
}

export function metadadosVazios(tipo: TipoItem): MetadadosItem {
  return {
    id: '',
    tipo,
    versao: '1.0.0',
    linguagens: [],
    frameworks: [],
    tags: [],
    descricao: '',
    noPerfil: false,
  };
}

/** `next, nestjs` → `['next', 'nestjs']`. */
export function lerLista(texto: string): string[] {
  return [
    ...new Set(
      texto
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ];
}

export function textoOrigem(origem: OrigemItem | null): string {
  if (!origem) return 'fora da biblioteca';
  return origem.nivel === 'global' ? 'global' : `perfil ${origem.perfil}`;
}

export function rotuloLinguagens(linguagens: readonly Linguagem[]): string {
  return linguagens.length === 0
    ? 'Qualquer linguagem'
    : linguagens.map((l) => ROTULO_LINGUAGEM[l]).join(', ');
}
