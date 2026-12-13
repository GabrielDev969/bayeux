import { z } from 'zod';

/**
 * Tipos de conta (especificação, "Contas conectadas"):
 * - `claude-padrao`: o login do Claude Code já feito na máquina (`~/.claude`), sem `CLAUDE_CONFIG_DIR`;
 * - `claude-assinatura`: perfil isolado em `~/.bayeux/contas/<slug>/claude`, via `CLAUDE_CONFIG_DIR`;
 * - `anthropic-api`: chave de API no cofre do sistema, passada só à sessão daquela conta.
 */
export const TIPOS_CONTA = ['claude-padrao', 'claude-assinatura', 'anthropic-api'] as const;
export const TipoConta = z.enum(TIPOS_CONTA);
export type TipoConta = z.infer<typeof TipoConta>;

export const ROTULO_TIPO_CONTA: Record<TipoConta, string> = {
  'claude-padrao': 'Login do Claude Code da máquina',
  'claude-assinatura': 'Assinatura do Claude',
  'anthropic-api': 'Chave de API da Anthropic',
};

/** A conta do login padrão existe sempre (criada pela migração) e não pode ser removida. */
export const ID_CONTA_PADRAO = '00000000-0000-4000-8000-00000000c1a0';

/** Situação do login, pela última verificação (`claude auth status`, ou chave presente no cofre). */
export const EstadoConta = z.enum(['conectada', 'desconectada', 'nao-verificada']);
export type EstadoConta = z.infer<typeof EstadoConta>;

export const NomeConta = z.string().trim().min(1, 'Dê um nome à conta.').max(40, 'Use até 40 caracteres.');

export const Conta = z.object({
  id: z.uuid(),
  nome: NomeConta,
  tipo: TipoConta,
  estado: EstadoConta,
  /** Informados pelo Claude Code na verificação; vazios até lá. */
  email: z.string().nullable(),
  plano: z.string().nullable(),
  organizacao: z.string().nullable(),
  /** Conta de API: os quatro últimos caracteres da chave (a chave nunca sai do daemon). */
  finalChave: z.string().nullable(),
  verificadaEm: z.iso.datetime().nullable(),
  criadaEm: z.iso.datetime(),
});
export type Conta = z.infer<typeof Conta>;

export const ListaContas = z.object({ contas: z.array(Conta), padrao: z.uuid() });
export type ListaContas = z.infer<typeof ListaContas>;

/** Nova conta: a assinatura conecta pelo login no terminal; a de API já vem com a chave. */
export const CriarConta = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('claude-assinatura'), nome: NomeConta }),
  z.object({ tipo: z.literal('anthropic-api'), nome: NomeConta, chave: z.string().trim().min(20, 'Chave curta demais.').max(400) }),
]);
export type CriarConta = z.infer<typeof CriarConta>;

export const AtualizarConta = z.object({ nome: NomeConta.optional(), padrao: z.literal(true).optional() }).strict();
export type AtualizarConta = z.infer<typeof AtualizarConta>;

export const TrocarChave = z.object({ chave: z.string().trim().min(20, 'Chave curta demais.').max(400) });

export const FiltroProjetos = z.object({ contaId: z.uuid().optional() });
export type FiltroProjetos = z.infer<typeof FiltroProjetos>;

/** Conta de um projeto ou de uma tarefa: `null` usa a do nível de cima. */
export const EscolhaConta = z.object({ contaId: z.uuid().nullable() });
export type EscolhaConta = z.infer<typeof EscolhaConta>;

/**
 * Conta de uma sessão nova: a da tarefa, senão a do projeto, senão a padrão geral. Uma conta que
 * não existe mais (ou falta) passa para o nível de cima.
 */
export function resolverConta(
  tarefa: string | null | undefined,
  projeto: string | null | undefined,
  padrao: string,
  existe: (id: string) => boolean,
): string {
  for (const id of [tarefa, projeto, padrao]) if (id && existe(id)) return id;
  return ID_CONTA_PADRAO;
}

/** Terminal do login oficial (só roda o login daquela conta). */
export const TerminalAberto = z.object({ terminalId: z.uuid() });
export type TerminalAberto = z.infer<typeof TerminalAberto>;

/** Mensagens do WebSocket do terminal. */
export const MensagemTerminalCliente = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('entrada'), dados: z.string().max(4096) }),
  z.object({ tipo: z.literal('tamanho'), colunas: z.int().min(10).max(500), linhas: z.int().min(5).max(200) }),
]);
export type MensagemTerminalCliente = z.infer<typeof MensagemTerminalCliente>;

export const MensagemTerminalServidor = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('saida'), dados: z.string() }),
  z.object({ tipo: z.literal('fim'), codigo: z.int().nullable() }),
]);
export type MensagemTerminalServidor = z.infer<typeof MensagemTerminalServidor>;
