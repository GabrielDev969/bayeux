import {
  CamposTarefa,
  FormularioTarefa,
  type Complexidade,
  type LocalTarefa,
  type TipoTarefa,
} from '@bayeux/core';

/** Passos do formulário (especificação, "Gerador de prompt e tarefas"). */
export const PASSOS = ['tipo', 'onde', 'detalhes', 'complexidade', 'saida'] as const;
export type Passo = (typeof PASSOS)[number];

export const ROTULO_PASSO: Record<Passo, string> = {
  tipo: 'Tipo',
  onde: 'Onde',
  detalhes: 'Detalhes',
  complexidade: 'Complexidade',
  saida: 'Prompt',
};

export interface CampoDetalhe {
  chave: string;
  rotulo: string;
  dica: string;
  obrigatorio?: boolean;
  /** Várias linhas (textarea). */
  longo?: boolean;
}

const CAMPOS_MELHORIA: CampoDetalhe[] = [
  { chave: 'incomoda', rotulo: 'O que incomoda', dica: 'O problema de hoje.', longo: true },
  {
    chave: 'desejado',
    rotulo: 'Resultado desejado',
    dica: 'Como deve ficar.',
    obrigatorio: true,
    longo: true,
  },
  {
    chave: 'naoPodeMudar',
    rotulo: 'O que não pode mudar',
    dica: 'APIs, comportamentos ou contratos que devem continuar iguais.',
    longo: true,
  },
];

const CAMPOS_GENERICOS: CampoDetalhe[] = [
  {
    chave: 'objetivo',
    rotulo: 'Objetivo',
    dica: 'O que precisa ser feito.',
    obrigatorio: true,
    longo: true,
  },
  {
    chave: 'esperado',
    rotulo: 'Resultado esperado',
    dica: 'Como saber que terminou.',
    longo: true,
  },
];

/** Campos do passo "Detalhes" de cada tipo (as chaves são as de `DetalhesTarefa`). */
export const CAMPOS_DO_TIPO: Record<TipoTarefa, CampoDetalhe[]> = {
  bug: [
    {
      chave: 'atual',
      rotulo: 'O que acontece',
      dica: 'O comportamento errado de hoje.',
      obrigatorio: true,
      longo: true,
    },
    {
      chave: 'esperado',
      rotulo: 'Como deveria funcionar',
      dica: 'O comportamento certo.',
      obrigatorio: true,
      longo: true,
    },
    {
      chave: 'passos',
      rotulo: 'Passos para reproduzir',
      dica: '1. Abra…\n2. Clique…',
      longo: true,
    },
    {
      chave: 'logs',
      rotulo: 'Logs ou prints',
      dica: 'Mensagem de erro, trecho do log ou caminho do print.',
      longo: true,
    },
  ],
  feature: [
    {
      chave: 'ondeEntra',
      rotulo: 'Onde entra',
      dica: 'Tela, fluxo ou módulo onde a feature aparece.',
    },
    {
      chave: 'esperado',
      rotulo: 'Comportamento esperado',
      dica: 'O que o usuário consegue fazer.',
      obrigatorio: true,
      longo: true,
    },
    {
      chave: 'regras',
      rotulo: 'Regras de negócio',
      dica: 'Limites, permissões, casos especiais.',
      longo: true,
    },
  ],
  melhoria: CAMPOS_MELHORIA,
  refatoracao: CAMPOS_MELHORIA,
  documentacao: CAMPOS_GENERICOS,
  outro: CAMPOS_GENERICOS,
};

export interface Rascunho {
  tipo: TipoTarefa;
  titulo: string;
  locais: LocalTarefa[];
  campos: Record<string, string>;
  /** Um critério por linha. */
  criterios: string;
  /** `null`: usar a sugestão do sistema. */
  complexidade: Complexidade | null;
  /** Campos da tarefa (labels, datas, prioridade, tamanho, pontos, Item Type; v0.13). `campos` já é dos detalhes. */
  camposTarefa: CamposTarefa;
}

export const RASCUNHO_INICIAL: Rascunho = {
  tipo: 'bug',
  titulo: '',
  locais: [],
  campos: {},
  criterios: '',
  complexidade: null,
  camposTarefa: CamposTarefa.parse({}),
};

/** Algum campo da tarefa preenchido. */
export function temCampos(c: CamposTarefa): boolean {
  return c.labels.length > 0 || Object.entries(c).some(([k, v]) => k !== 'labels' && v !== null);
}

/** Chave do lugar; no workspace, o repositório entra nela (o mesmo caminho pode existir em dois repositórios). */
export function chaveLocal(local: Pick<LocalTarefa, 'noId' | 'componente' | 'projetoId'>): string {
  const no = local.componente ? `${local.noId}#${local.componente}` : local.noId;
  return local.projetoId ? `${local.projetoId}:${no}` : no;
}

/** Marca ou desmarca um lugar no seletor "Onde". */
export function alternarLocal(locais: LocalTarefa[], local: LocalTarefa): LocalTarefa[] {
  const chave = chaveLocal(local);
  return locais.some((l) => chaveLocal(l) === chave)
    ? locais.filter((l) => chaveLocal(l) !== chave)
    : [...locais, local];
}

export function criteriosDe(texto: string): string[] {
  return texto
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*]\s*)?(?:\[ ?\]\s*)?/, '').trim())
    .filter(Boolean);
}

/** Corpo de `POST /tarefas/prompt` (e base do `POST /tarefas`, que usa os `campos` da tarefa quando há algum). */
export function paraFormulario(
  r: Rascunho,
  comComplexidade = true,
): FormularioTarefa & { campos?: CamposTarefa } {
  const campos = Object.fromEntries(
    CAMPOS_DO_TIPO[r.tipo].map((c) => [c.chave, (r.campos[c.chave] ?? '').trim()]),
  );
  const formulario = FormularioTarefa.parse({
    titulo: r.titulo,
    locais: r.locais,
    detalhes: { tipo: r.tipo, ...campos, criterios: criteriosDe(r.criterios) },
    ...(comComplexidade && r.complexidade ? { complexidade: r.complexidade } : {}),
  });
  return temCampos(r.camposTarefa) ? { ...formulario, campos: r.camposTarefa } : formulario;
}

/** Mensagem que impede avançar do passo, ou `null`. */
export function erroDoPasso(passo: Passo, r: Rascunho): string | null {
  if (passo === 'tipo' && !r.titulo.trim()) return 'Dê um título à tarefa.';
  if (passo === 'detalhes') {
    const faltando = CAMPOS_DO_TIPO[r.tipo].find(
      (c) => c.obrigatorio && !(r.campos[c.chave] ?? '').trim(),
    );
    if (faltando) return `Preencha "${faltando.rotulo}".`;
  }
  return null;
}
