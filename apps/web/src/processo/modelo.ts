import {
  AGENTE_EXECUTOR_SKILL,
  AGENTE_UNICO,
  ID_EQUIPE_PADRAO,
  MODELOS_EQUIPE,
  Processo,
  travaDoPasso,
  validarProcesso,
  type AcaoPasso,
  type ContextoProcesso,
  type EstadoPasso,
  type PassoProcesso,
  type QuemPasso,
  type TipoProva,
} from '@bayeux/core';

export const ROTULO_QUEM: Record<QuemPasso, string> = {
  bayeux: 'Bayeux',
  agente: 'Agente',
  equipe: 'Equipe',
  usuario: 'Você',
};

export const ROTULO_ACAO: Record<AcaoPasso, string> = {
  'preparar-git': 'Preparar o git',
  publicar: 'Publicar (push e PR)',
  'tirar-rascunho': 'Tirar o PR de rascunho',
  'aprovar-entrega': 'Aprovar a entrega',
  confirmar: 'Pedir confirmação',
};

export const ROTULO_PROVA: Record<TipoProva, string> = {
  prints: 'Prints',
  video: 'Vídeo',
  'saida-testes': 'Saída de testes',
  nenhuma: 'Nenhuma',
};

export const ROTULO_ESTADO: Record<EstadoPasso, string> = {
  pendente: 'Pendente',
  'esperando-gatilho': 'Esperando revisão no PR',
  rodando: 'Rodando',
  'aguardando-usuario': 'Esperando você',
  concluido: 'Concluído',
  falhou: 'Falhou',
  pulado: 'Pulado',
};

/** Passo que escreve no GitHub: o que a trava protege. */
export const publicaNoGithub = (passo: PassoProcesso): boolean => passo.acao === 'publicar' || passo.acao === 'tirar-rascunho';

export const TEXTO_SEM_TRAVA = 'Este passo publica no GitHub sem perguntar';

/** Aviso do passo que publica com a trava desligada (por ele ou pelo processo); `null` nos demais. */
export function avisoSemTrava(processo: Processo, passo: PassoProcesso): string | null {
  return publicaNoGithub(passo) && !travaDoPasso(processo, passo) ? TEXTO_SEM_TRAVA : null;
}

/** Cópia do processo com o passo `id` mudado. */
export function mudarPasso(processo: Processo, id: string, mudanca: Partial<PassoProcesso>): Processo {
  return { ...processo, passos: processo.passos.map((p) => (p.id === id ? { ...p, ...mudanca } : p)) };
}

export function moverPasso(processo: Processo, id: string, delta: -1 | 1): Processo {
  const i = processo.passos.findIndex((p) => p.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= processo.passos.length) return processo;
  const passos = [...processo.passos];
  [passos[i], passos[j]] = [passos[j]!, passos[i]!];
  return { ...processo, passos };
}

export function tirarPasso(processo: Processo, id: string): Processo {
  return { ...processo, passos: processo.passos.filter((p) => p.id !== id) };
}

/** Passo novo (do agente, que é o mais comum), com um id que ainda não existe. */
export function incluirPasso(processo: Processo): { processo: Processo; id: string } {
  let n = processo.passos.length + 1;
  while (processo.passos.some((p) => p.id === `passo-${n}`)) n++;
  const id = `passo-${n}`;
  return { processo: { ...processo, passos: [...processo.passos, { id, nome: `Passo ${n}`, quem: 'agente', campos: [], provas: [] }] }, id };
}

/** Erros e avisos de um rascunho: o formato (zod) e as regras do core (as mesmas do daemon ao gravar). */
export function diagnostico(processo: Processo, ctx: ContextoProcesso): { erros: string[]; avisos: string[] } {
  const formato = Processo.safeParse(processo);
  if (!formato.success) return { erros: formato.error.issues.map((i) => `${i.path.join('.') || 'processo'}: ${i.message}`), avisos: [] };
  return validarProcesso(processo, ctx);
}

/**
 * O que a tela sabe do projeto para validar na hora. O daemon confere de novo ao gravar; aqui só falta o que a tela não
 * lista (agentes e equipes embutidos), então esses entram sempre.
 */
export function contextoDaTela(dados: {
  skills: string[];
  agentes: string[];
  equipes: string[];
  colunas: string[] | null;
}): ContextoProcesso {
  return {
    skills: dados.skills,
    agentes: [...new Set([...dados.agentes, AGENTE_EXECUTOR_SKILL])],
    equipes: [...new Set([AGENTE_UNICO, ID_EQUIPE_PADRAO, ...Object.keys(MODELOS_EQUIPE), ...dados.equipes])],
    colunas: dados.colunas,
  };
}

export type AcaoDoPassoNaTela = 'continuar' | 'pular' | 'feito' | 'forcar';

export const ROTULO_ACAO_DO_PASSO: Record<AcaoDoPassoNaTela, string> = {
  continuar: 'Continuar',
  pular: 'Pular passo',
  feito: 'Feito',
  forcar: 'Começar assim mesmo',
};

/**
 * Ações do passo na tarefa, só pelo estado do andamento (vale depois de reiniciar o app, sem pergunta em memória).
 * `aprovar-entrega` nunca se pula; a aprovação é a pergunta da entrega.
 */
export function acoesDoPasso(passo: PassoProcesso, estado: EstadoPasso): AcaoDoPassoNaTela[] {
  const confirmar = passo.quem === 'usuario' && passo.acao === 'confirmar';
  const pulavel = passo.quem === 'agente' || confirmar;
  const acoes: AcaoDoPassoNaTela[] = [];
  if (estado === 'falhou' && passo.quem !== 'usuario') acoes.push('continuar');
  if (estado === 'aguardando-usuario' && confirmar) acoes.push('feito');
  if (estado === 'aguardando-usuario' && (passo.quem === 'agente' || passo.quem === 'equipe')) acoes.push('forcar');
  if (pulavel && (estado === 'falhou' || estado === 'aguardando-usuario')) acoes.push('pular');
  return acoes;
}
