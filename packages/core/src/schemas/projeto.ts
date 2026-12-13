import { z } from 'zod';

/** Tecnologias detectadas e versão principal, por exemplo `{ next: "15", nestjs: "11" }`. */
export const Stack = z.record(z.string(), z.string());
export type Stack = z.infer<typeof Stack>;

/** Projeto registrado na lista de recentes do Bayeux (estado do app, guardado no SQLite). */
export const Projeto = z.object({
  id: z.uuid(),
  caminho: z.string().min(1),
  nome: z.string().min(1),
  stack: Stack,
  criadoEm: z.iso.datetime(),
  ultimaAbertura: z.iso.datetime(),
  /** Conta do projeto (v0.5.1); `null` usa a conta padrão geral. */
  contaId: z.uuid().nullable().default(null),
});
export type Projeto = z.infer<typeof Projeto>;
