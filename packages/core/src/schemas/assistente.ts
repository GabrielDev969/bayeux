import { z } from 'zod';

/**
 * Assistente do Bayeux (ajuste da v0.10): uma conversa para montar equipes e agentes com IA, ao lado da
 * edição manual. A IA propõe; a proposta só é gravada quando o usuário aplica. O Bay (v0.11) reaproveita
 * a conversa com o escopo `geral`.
 */

export const EscopoAssistente = z.enum(['equipe', 'agente', 'geral']);
export type EscopoAssistente = z.infer<typeof EscopoAssistente>;

/** Onde as propostas vão: o projeto (o daemon grava) ou a Biblioteca (vão para o rascunho do editor). */
export const DestinoAssistente = z.enum(['projeto', 'biblioteca']);
export type DestinoAssistente = z.infer<typeof DestinoAssistente>;

export const TipoProposta = z.enum(['equipe', 'agente']);
export type TipoProposta = z.infer<typeof TipoProposta>;

export const PropostaAssistente = z.object({
  /** Posição na conversa (para aplicar e desfazer). */
  n: z.number().int().nonnegative(),
  tipo: TipoProposta,
  /** Id da equipe ou do agente. */
  id: z.string(),
  /** `equipe.yaml` ou o agente no formato neutro. */
  texto: z.string(),
  /** Erros de validação; vazio = pode aplicar. */
  erros: z.array(z.string()),
  /** Trechos do texto que parecem instrução escondida (filtro de injeção). */
  achados: z.array(z.string()).default([]),
  estado: z.enum(['pendente', 'aplicada', 'desfeita']),
  /** O que havia antes de aplicar (`null` = não existia), para desfazer. */
  anterior: z.string().nullable(),
});
export type PropostaAssistente = z.infer<typeof PropostaAssistente>;

export const MensagemAssistente = z.object({
  papel: z.enum(['usuario', 'assistente', 'erro']),
  texto: z.string(),
  /** Propostas que vieram nesta mensagem (posições em `propostas`). */
  propostas: z.array(z.number().int().nonnegative()).default([]),
  em: z.iso.datetime(),
});
export type MensagemAssistente = z.infer<typeof MensagemAssistente>;

export const ConversaAssistente = z.object({
  id: z.uuid(),
  escopo: EscopoAssistente,
  projetoId: z.uuid().nullable(),
  alvo: z.string().nullable(),
  destino: DestinoAssistente,
  mensagens: z.array(MensagemAssistente),
  propostas: z.array(PropostaAssistente),
  custoUsd: z.number().nonnegative(),
  criadaEm: z.iso.datetime(),
  atualizadaEm: z.iso.datetime(),
});
export type ConversaAssistente = z.infer<typeof ConversaAssistente>;

export const NovaConversaAssistente = z
  .object({
    escopo: z.enum(['equipe', 'agente']),
    projetoId: z.uuid().optional(),
    /** Equipe ou agente em edição; ausente = criando um novo. */
    alvo: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(64).optional(),
    destino: DestinoAssistente.default('projeto'),
    contaId: z.uuid().optional(),
  })
  .refine((c) => c.destino === 'biblioteca' || !!c.projetoId, 'Diga o projeto.');
export type NovaConversaAssistente = z.infer<typeof NovaConversaAssistente>;

export const MensagemParaAssistente = z.object({
  texto: z.string().trim().min(1, 'Escreva o que você quer.').max(8000),
  /** O que está no editor agora (YAML da equipe ou o agente), para a IA partir dele. */
  rascunho: z.string().max(100_000).optional(),
});
export type MensagemParaAssistente = z.infer<typeof MensagemParaAssistente>;

/** Sugestões de primeira mensagem para quem não sabe por onde começar. */
export const SUGESTOES_ASSISTENTE: Record<'equipe' | 'agente', string[]> = {
  equipe: [
    'Quero uma equipe com revisão de UX e acessibilidade nas telas do front.',
    'Monte uma equipe enxuta para tarefas simples, gastando pouco.',
    'Adicione uma etapa de documentação depois da revisão.',
    'Só rode a revisão de segurança quando a tarefa mexer em autenticação.',
  ],
  agente: [
    'Crie um revisor de acessibilidade que confira contraste, foco e textos.',
    'Faça este agente usar o modelo menor e no máximo 10 voltas.',
    'Quero um agente que escreva a documentação das mudanças.',
  ],
};
