import { z } from 'zod';

export const Tema = z.enum(['sistema', 'claro', 'escuro']);
export type Tema = z.infer<typeof Tema>;

export const PosicaoAbas = z.enum(['topo', 'vertical']);
export type PosicaoAbas = z.infer<typeof PosicaoAbas>;

export const Idioma = z.enum(['pt-BR']);

/** Ícone do app no Dock: versão escura (padrão), clara ou a do tema efetivo. */
export const IconeApp = z.enum(['escuro', 'claro', 'tema']);
export type IconeApp = z.infer<typeof IconeApp>;

/** O que o Bay anuncia falando (v0.11): tarefa entregue, agente esperando, falha, PR e CI. */
export const CATEGORIAS_AVISO_BAY = ['terminou', 'esperando', 'falhou', 'pr'] as const;
export const CategoriaAvisoBay = z.enum(CATEGORIAS_AVISO_BAY);
export type CategoriaAvisoBay = z.infer<typeof CategoriaAvisoBay>;
export const ROTULO_CATEGORIA_AVISO_BAY: Record<CategoriaAvisoBay, string> = {
  terminou: 'Um agente terminou (para revisar)',
  esperando: 'Um agente está esperando você',
  falhou: 'Tarefa, CI ou equipe falhou',
  pr: 'PR e CI (aberto, passou, aprovado, comentários)',
};

const Hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM.');
/** Horário em que o Bay não fala os avisos (pode atravessar a meia-noite). */
export const SilencioBay = z.object({ inicio: Hora, fim: Hora });
export type SilencioBay = z.infer<typeof SilencioBay>;

export const Configuracoes = z.object({
  tema: Tema,
  idioma: Idioma,
  posicaoAbas: PosicaoAbas,
  barraLateralRecolhida: z.boolean(),
  iconeApp: IconeApp,
  /** Biblioteca global separada por conta (padrão) ou uma só para todas (v0.7). */
  bibliotecaPorConta: z.boolean(),
  /** Agentes de equipe rodando ao mesmo tempo na máquina, somando todos os projetos (v0.10). */
  maxAgentesSimultaneos: z.number().int().min(1).max(20),
  /** Como o Bay chama o usuário nos avisos ("Gabriel, ..."); vazio = sem nome (v0.11). */
  bayNome: z.string().trim().max(40),
  /** O Bay fala os avisos (v0.11). */
  bayAvisosFalados: z.boolean(),
  bayAvisos: z.array(CategoriaAvisoBay),
  /** `null` = fala a qualquer hora. */
  baySilencio: SilencioBay.nullable(),
  /** Voz do Bay: `faber` (Piper, local, depois de baixada) ou a do sistema (D-020). */
  bayVoz: z.enum(['faber', 'sistema']),
});
export type Configuracoes = z.infer<typeof Configuracoes>;

export const ConfiguracoesPatch = Configuracoes.partial().strict();
export type ConfiguracoesPatch = z.infer<typeof ConfiguracoesPatch>;

export const CONFIGURACOES_PADRAO: Configuracoes = {
  tema: 'sistema',
  idioma: 'pt-BR',
  posicaoAbas: 'topo',
  barraLateralRecolhida: false,
  iconeApp: 'escuro',
  bibliotecaPorConta: true,
  maxAgentesSimultaneos: 3,
  bayNome: '',
  bayAvisosFalados: true,
  bayAvisos: [...CATEGORIAS_AVISO_BAY],
  baySilencio: { inicio: '22:00', fim: '08:00' },
  bayVoz: 'faber',
};
