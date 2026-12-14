import { z } from 'zod';
import { ArquivoItem } from './biblioteca.js';
import { NOME_ITEM, NomeItem } from './instrucoes.js';

/**
 * Documentação versionada (v0.8, especificação "Biblioteca de documentação versionada"): cada
 * tecnologia vira um pacote com versão fixada em `~/.bayeux/biblioteca/docs/<id>@<versao>/`,
 * consultado pelos agentes por MCP (`resolver_lib`, `buscar_docs`, `ler_resumo`).
 */

/** Versão do pacote como o autor a escreve (`17`, `17.2`, `2024-06`). */
export const VERSAO_PACOTE = /^[0-9a-z][0-9a-z.-]{0,31}$/i;
export const VersaoPacote = z
  .string()
  .regex(VERSAO_PACOTE, 'Use uma versão como 17, 17.2 ou 2024-06.');

/** Nome de uma dependência como aparece no `package.json`, `pom.xml` ou `requirements.txt` (`stripe`, `@nestjs/core`). */
export const NomeDependencia = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.:-]*$/i, 'Nome de dependência inválido.');

/** `stripe-node@17`: id e versão do pacote numa palavra só (o nome da pasta). */
export const RefPacote = z
  .string()
  .max(100)
  .refine((t) => {
    const i = t.lastIndexOf('@');
    return i > 0 && NOME_ITEM.test(t.slice(0, i)) && VERSAO_PACOTE.test(t.slice(i + 1));
  }, 'Use o formato id@versao.');

export const refPacote = (id: string, versao: string): string => `${id}@${versao}`;

/** `stripe-node@17` → `{ id, versao }`; `null` se não estiver nesse formato. */
export function lerRefPacote(texto: string): { id: string; versao: string } | null {
  const i = texto.lastIndexOf('@');
  if (i <= 0) return null;
  const id = texto.slice(0, i);
  const versao = texto.slice(i + 1);
  return NOME_ITEM.test(id) && VERSAO_PACOTE.test(versao) ? { id, versao } : null;
}

/** Como o pacote foi verificado: o usuário revisou ou um exemplo passou numa tarefa. */
export const VerificacaoDocs = z.object({
  por: z.enum(['usuario', 'exemplo']),
  em: z.iso.datetime(),
  /** Código da tarefa (`T-012`) em que o exemplo passou. */
  tarefa: z.string().max(40).optional(),
  exemplo: z.string().max(200).optional(),
  comando: z.string().max(1000).optional(),
  saida: z.string().max(4000).optional(),
});
export type VerificacaoDocs = z.infer<typeof VerificacaoDocs>;

/** `bayeux.doc.json`: o manifesto do pacote, com os nomes da especificação. */
export const ManifestoDocs = z.object({
  id: NomeItem,
  versao: VersaoPacote,
  /** Faixa semver das versões que o pacote cobre (`>=17.0.0 <18.0.0`). */
  faixa_compativel: z.string().trim().min(1).max(200),
  /** Nomes da biblioteca nos arquivos de dependências do projeto (o id do pacote pode ser outro: `stripe-node` ↔ `stripe`). */
  dependencias: z.array(NomeDependencia).max(20).default([]),
  /** Links (ou `pdf:<arquivo>`) de onde o conteúdo veio. */
  fontes: z.array(z.string().trim().min(1).max(500)).max(200).default([]),
  /** Licença da documentação original, quando conhecida. */
  licenca: z.string().trim().max(200).optional(),
  gerado_em: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  autor: z.string().trim().max(80).optional(),
  descricao: z.string().trim().max(1024).default(''),
  verificado: z.boolean().default(false),
  verificacao: VerificacaoDocs.optional(),
  /**
   * Prova relatada pelo agente (`exemplo_testado`) esperando o usuário confirmar. O agente nunca marca
   * o pacote como verificado sozinho: o relato pode vir de um agente enganado por prompt injection.
   */
  verificacao_pendente: VerificacaoDocs.optional(),
  /** SHA-256 do conteúdo (todos os arquivos menos o manifesto). */
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});
export type ManifestoDocs = z.infer<typeof ManifestoDocs>;

/** Trecho suspeito de prompt injection achado num arquivo (ou numa página da fonte). */
export const AchadoInjecao = z.object({
  arquivo: z.string(),
  linha: z.number().int().positive(),
  regra: z.string(),
  trecho: z.string(),
});
export type AchadoInjecao = z.infer<typeof AchadoInjecao>;

export const PacoteDocs = ManifestoDocs.extend({
  ref: z.string(),
  arquivos: z.number().int().nonnegative(),
  /** O checksum do manifesto bate com o conteúdo (falso quando o conteúdo foi editado à mão depois). */
  checksumOk: z.boolean(),
  achados: z.array(AchadoInjecao),
  atualizadoEm: z.iso.datetime(),
});
export type PacoteDocs = z.infer<typeof PacoteDocs>;

export const PacoteDocsDetalhe = PacoteDocs.extend({ conteudo: z.array(ArquivoItem) });
export type PacoteDocsDetalhe = z.infer<typeof PacoteDocsDetalhe>;

export const ListaDocs = z.object({ pacotes: z.array(PacoteDocs), raiz: z.string() });
export type ListaDocs = z.infer<typeof ListaDocs>;

/** Como o pacote achado casa com a versão pedida (ordem de busca da especificação). */
export const Encaixe = z.enum(['exata', 'compativel', 'nenhum']);
export type Encaixe = z.infer<typeof Encaixe>;

export const ResolucaoLib = z.object({
  encaixe: Encaixe,
  /** Pacote escolhido (`stripe-node@17`); ausente quando não há nenhum que sirva. */
  pacote: z.string().optional(),
  verificado: z.boolean().optional(),
  /** Versão usada para casar: a pedida ou a do projeto. */
  versao: z.string().nullable(),
  /** Aviso para o agente (versão compatível, fora da faixa, não verificado). */
  aviso: z.string().optional(),
  /** Outros pacotes da mesma lib instalados. */
  outros: z.array(z.string()),
});
export type ResolucaoLib = z.infer<typeof ResolucaoLib>;

export const TrechoDocs = z.object({
  pacote: z.string(),
  arquivo: z.string(),
  titulo: z.string(),
  texto: z.string(),
});
export type TrechoDocs = z.infer<typeof TrechoDocs>;

export const ResultadoBuscaDocs = z.object({
  resolucao: ResolucaoLib,
  trechos: z.array(TrechoDocs),
});
export type ResultadoBuscaDocs = z.infer<typeof ResultadoBuscaDocs>;

export const ResumoDocs = z.object({
  resolucao: ResolucaoLib,
  resumo: z.string(),
  mudancas: z.string(),
});
export type ResumoDocs = z.infer<typeof ResumoDocs>;

/** Consulta das ferramentas de docs; `projetoId` ou `pasta` (cwd do Claude Code) dão a versão do projeto. */
export const ConsultaLib = z.object({
  nome: z.string().trim().min(1).max(120),
  versao: z.string().trim().max(60).optional(),
  projetoId: z.uuid().optional(),
  pasta: z.string().max(4096).optional(),
});
export type ConsultaLib = z.infer<typeof ConsultaLib>;

export const ConsultaBuscaDocs = ConsultaLib.extend({
  tema: z.string().trim().min(1).max(300),
  limite: z.coerce.number().int().min(1).max(10).default(5),
});
export type ConsultaBuscaDocs = z.infer<typeof ConsultaBuscaDocs>;

export const MarcarVerificado = z.object({ verificado: z.boolean() });
export type MarcarVerificado = z.infer<typeof MarcarVerificado>;

/** Resposta do usuário à prova pendente do agente: confirmar marca como verificado; descartar apaga a prova. */
export const DecidirVerificacaoPendente = z.object({ confirmar: z.boolean() });
export type DecidirVerificacaoPendente = z.infer<typeof DecidirVerificacaoPendente>;

/** Relato do agente: um exemplo do pacote rodou com sucesso no projeto (ferramenta `exemplo_testado`). */
export const ExemploTestado = z.object({
  lib: z.string().trim().min(1).max(120),
  exemplo: z.string().trim().min(1).max(200),
  comando: z.string().trim().min(1).max(1000),
  saida: z.string().max(4000),
});
export type ExemploTestado = z.infer<typeof ExemploTestado>;

// ── criação a partir de link ou PDF ─────────────────────────────────────────

export const FonteCriacao = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('link'), url: z.url({ protocol: /^https?$/ }) }),
  /** Caminho escolhido no seletor de arquivos do app; o daemon lê o PDF. */
  z.object({ tipo: z.literal('pdf'), caminho: z.string().min(1).max(4096) }),
]);
export type FonteCriacao = z.infer<typeof FonteCriacao>;

/**
 * Criar um item da biblioteca com IA a partir de um link, PDF ou texto colado (ajuste da v0.9): o daemon
 * coleta a fonte (como no pesquisador), o modelo escreve o item e o usuário revisa antes de criar.
 */
export const GerarItemBiblioteca = z.object({
  contaId: z.uuid().optional(),
  tipo: z.enum(['skill', 'agente', 'padrao']),
  fonte: z.discriminatedUnion('tipo', [
    ...FonteCriacao.options,
    z.object({ tipo: z.literal('texto'), texto: z.string().trim().min(1).max(200_000) }),
  ]),
  /** O que o usuário quer do item (ex.: "uma skill com o padrão de commits e PRs do time"). */
  pedido: z.string().trim().min(1, 'Diga o que você quer do item.').max(4000),
  limitePaginas: z.number().int().min(1).max(30).default(10),
});
export type GerarItemBiblioteca = z.infer<typeof GerarItemBiblioteca>;

export const ItemGerado = z.object({
  tipo: z.enum(['skill', 'agente', 'padrao']),
  /** Id sugerido (letras minúsculas, números e hífens). */
  id: z.string(),
  descricao: z.string(),
  /** Conteúdo do arquivo principal (SKILL.md, agente.md ou padrao.md). */
  conteudo: z.string(),
  /** De onde veio: o link, o nome do PDF ou "texto colado". */
  origem: z.string(),
  paginas: z.number().int().nonnegative(),
  /** Trechos suspeitos de instrução na fonte e no item escrito. */
  achadosFonte: z.array(AchadoInjecao),
  achados: z.array(AchadoInjecao),
  custoUsd: z.number().nonnegative(),
});
export type ItemGerado = z.infer<typeof ItemGerado>;

export const CriarPacoteDocs = z.object({
  id: NomeItem,
  versao: VersaoPacote,
  /** Sem faixa, vale `^<versao>`. */
  faixa: z.string().trim().max(200).optional(),
  dependencias: z.array(NomeDependencia).max(20).default([]),
  descricao: z.string().trim().max(1024).default(''),
  licenca: z.string().trim().max(200).optional(),
  fonte: FonteCriacao,
  /** Máximo de páginas lidas do site. */
  limitePaginas: z.number().int().min(1).max(200).default(40),
  /** Projeto de onde veio o pedido: a conta dele paga o pesquisador (sem ele, a conta padrão). */
  projetoId: z.uuid().optional(),
});
export type CriarPacoteDocs = z.infer<typeof CriarPacoteDocs>;

export const EtapaCriacao = z.enum([
  'coletando',
  'gerando',
  'previa',
  'ajustando',
  'salvo',
  'erro',
  'cancelado',
]);
export type EtapaCriacao = z.infer<typeof EtapaCriacao>;

export const CriacaoDocs = z.object({
  id: z.uuid(),
  pacote: z.string(),
  etapa: EtapaCriacao,
  mensagem: z.string(),
  /** Páginas lidas (ou partes do PDF). */
  paginas: z.number().int().nonnegative(),
  /** Partes geradas pela IA e o total previsto. */
  feitos: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  custoUsd: z.number().nonnegative(),
  /** De onde veio o índice: `llms.txt`, páginas do site ou PDF. */
  origem: z.enum(['llms.txt', 'site', 'pdf']).nullable(),
  erro: z.string().nullable(),
  manifesto: ManifestoDocs.nullable(),
  arquivos: z.array(ArquivoItem),
  /** Achados do filtro nas páginas da fonte e no rascunho. */
  achadosFonte: z.array(AchadoInjecao),
  achados: z.array(AchadoInjecao),
  criadaEm: z.iso.datetime(),
});
export type CriacaoDocs = z.infer<typeof CriacaoDocs>;

export const ArquivosRascunho = z.object({ arquivos: z.array(ArquivoItem).min(1).max(200) });
export type ArquivosRascunho = z.infer<typeof ArquivosRascunho>;

export const AjustarRascunho = z.object({
  pedido: z.string().trim().min(1).max(2000),
  /** Arquivo a ajustar; sem ele, a IA escolhe quais mudar. */
  arquivo: z.string().max(200).optional(),
});
export type AjustarRascunho = z.infer<typeof AjustarRascunho>;

export const SalvarRascunho = z.object({
  /** Salva mesmo com achados do filtro de injeção (o usuário leu e confirmou). */
  confirmarAchados: z.boolean().default(false),
  /** Substitui um pacote instalado com o mesmo id e versão. */
  substituir: z.boolean().default(false),
});
export type SalvarRascunho = z.infer<typeof SalvarRascunho>;

// ── importar de uma pasta ───────────────────────────────────────────────────

export const ImportarDocs = z.object({
  caminho: z.string().min(1).max(4096),
  confirmarAchados: z.boolean().default(false),
  substituir: z.boolean().default(false),
});
export type ImportarDocs = z.infer<typeof ImportarDocs>;

export const PreviaImportacao = z.object({
  manifesto: ManifestoDocs,
  arquivos: z.array(z.string()),
  checksumOk: z.boolean(),
  /** O manifesto não traz checksum: o pacote não pode ser conferido. */
  semChecksum: z.boolean(),
  achados: z.array(AchadoInjecao),
  jaInstalado: z.boolean(),
});
export type PreviaImportacao = z.infer<typeof PreviaImportacao>;

// ── no projeto ──────────────────────────────────────────────────────────────

export const DependenciaProjeto = z.object({
  nome: z.string(),
  /** Versão instalada (ou a mínima da faixa declarada); `null` se não deu para saber. */
  versao: z.string().nullable(),
  declarada: z.string(),
  ecossistema: z.enum(['npm', 'maven', 'pip']),
  /** Pasta do arquivo de dependências, relativa ao projeto (`` na raiz). */
  pasta: z.string(),
  /** Página da documentação informada pela própria lib (`homepage` do package.json). */
  homepage: z.string().nullable(),
});
export type DependenciaProjeto = z.infer<typeof DependenciaProjeto>;

export const DocsReferenciado = z.object({
  ref: z.string(),
  id: z.string(),
  versao: z.string(),
  instalado: z.boolean(),
  verificado: z.boolean(),
  faixa: z.string().nullable(),
  /** Dependência do projeto que o pacote cobre e a versão dela. */
  dependencia: z.string().nullable(),
  versaoProjeto: z.string().nullable(),
  /** A versão do projeto saiu da faixa do pacote. */
  foraDaFaixa: z.boolean(),
});
export type DocsReferenciado = z.infer<typeof DocsReferenciado>;

export const SugestaoDocs = z.object({
  ref: z.string(),
  dependencia: z.string(),
  versaoProjeto: z.string().nullable(),
  encaixe: Encaixe,
  verificado: z.boolean(),
});
export type SugestaoDocs = z.infer<typeof SugestaoDocs>;

/** Uma busca do agente que não achou pacote: vira sugestão de "Criar pacote". */
export const PedidoDocs = z.object({
  lib: z.string(),
  versao: z.string().nullable(),
  link: z.string().nullable(),
  pedidoEm: z.iso.datetime(),
});
export type PedidoDocs = z.infer<typeof PedidoDocs>;

export const DocsDoProjeto = z.object({
  referenciados: z.array(DocsReferenciado),
  sugestoes: z.array(SugestaoDocs),
  pedidos: z.array(PedidoDocs),
  dependencias: z.array(DependenciaProjeto),
});
export type DocsDoProjeto = z.infer<typeof DocsDoProjeto>;

export const AdicionarDocsAoProjeto = z.object({ ref: RefPacote });
export type AdicionarDocsAoProjeto = z.infer<typeof AdicionarDocsAoProjeto>;

export const ComandoMcpDocs = z.object({
  /** Comando pronto para o Claude Code (`claude mcp add ...`). */
  comando: z.string(),
  /** Executável e argumentos, para outros clientes MCP. */
  executavel: z.string(),
  argumentos: z.array(z.string()),
  ambiente: z.record(z.string(), z.string()),
});
export type ComandoMcpDocs = z.infer<typeof ComandoMcpDocs>;
