import { z } from 'zod';

export const Tema = z.enum(['sistema', 'claro', 'escuro']);
export type Tema = z.infer<typeof Tema>;

export const PosicaoAbas = z.enum(['topo', 'vertical']);
export type PosicaoAbas = z.infer<typeof PosicaoAbas>;

export const Idioma = z.enum(['pt-BR']);

/** Ícone do app no Dock: versão escura (padrão), clara ou a do tema efetivo. */
export const IconeApp = z.enum(['escuro', 'claro', 'tema']);
export type IconeApp = z.infer<typeof IconeApp>;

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
};
