import { z } from 'zod';
import { ManifestoBayeux } from './manifesto.js';
import { Projeto } from './projeto.js';

export const AbrirProjeto = z.object({
  caminho: z.string().min(1, 'Informe o caminho da pasta.'),
});
export type AbrirProjeto = z.infer<typeof AbrirProjeto>;

/** `caminho` é a pasta-mãe; a pasta do projeto é criada em `<caminho>/<nome>`. */
export const CriarProjeto = z.object({
  caminho: z.string().min(1, 'Informe a pasta onde o projeto será criado.'),
  nome: z
    .string()
    .trim()
    .min(1, 'Informe o nome do projeto.')
    .max(120)
    // Caracteres de controle são proibidos de propósito: não servem em nomes de pasta.
    // eslint-disable-next-line no-control-regex
    .refine((n) => !/[\\/:*?"<>|\u0000-\u001f]/.test(n) && n !== '.' && n !== '..', {
      message: 'O nome não pode ser usado como nome de pasta.',
    }),
});
export type CriarProjeto = z.infer<typeof CriarProjeto>;

export const Saude = z.object({
  versao: z.string(),
  status: z.enum(['iniciando', 'pronto', 'erro']),
});
export type Saude = z.infer<typeof Saude>;

export const ProjetoDetalhe = z.object({
  projeto: Projeto,
  /** `null` quando o manifesto sumiu ou ficou inválido depois de aberto. */
  manifesto: ManifestoBayeux.nullable(),
});
export type ProjetoDetalhe = z.infer<typeof ProjetoDetalhe>;

export const ListaProjetos = z.array(Projeto);

export const ErroApi = z.object({
  statusCode: z.number(),
  mensagem: z.string(),
  detalhes: z.unknown().optional(),
});
export type ErroApi = z.infer<typeof ErroApi>;

/** Arquivo `daemon.json` gravado pelo daemon em `BAYEUX_HOME`. */
export const ConexaoDaemon = z.object({
  porta: z.number().int().positive(),
  token: z.string().min(32),
  pid: z.number().int(),
  versao: z.string(),
});
export type ConexaoDaemon = z.infer<typeof ConexaoDaemon>;
