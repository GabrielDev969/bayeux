import { z } from 'zod';

export const Tema = z.enum(['sistema', 'claro', 'escuro']);
export type Tema = z.infer<typeof Tema>;

export const PosicaoAbas = z.enum(['topo', 'vertical']);
export type PosicaoAbas = z.infer<typeof PosicaoAbas>;

export const Idioma = z.enum(['pt-BR']);

export const Configuracoes = z.object({
  tema: Tema,
  idioma: Idioma,
  posicaoAbas: PosicaoAbas,
  barraLateralRecolhida: z.boolean(),
});
export type Configuracoes = z.infer<typeof Configuracoes>;

export const ConfiguracoesPatch = Configuracoes.partial().strict();
export type ConfiguracoesPatch = z.infer<typeof ConfiguracoesPatch>;

export const CONFIGURACOES_PADRAO: Configuracoes = {
  tema: 'sistema',
  idioma: 'pt-BR',
  posicaoAbas: 'topo',
  barraLateralRecolhida: false,
};
