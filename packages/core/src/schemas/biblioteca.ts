import { z } from 'zod';
import { NomeItem } from './instrucoes.js';

/**
 * Biblioteca global (v0.7, especificação "Biblioteca global"): padrões, skills, agentes e equipes que
 * vivem uma vez só e são copiados, com versão, para cada projeto compatível com a stack.
 */

export const TIPOS_ITEM = ['padrao', 'skill', 'agente', 'equipe'] as const;
export const TipoItem = z.enum(TIPOS_ITEM);
export type TipoItem = z.infer<typeof TipoItem>;

export const ROTULO_TIPO_ITEM: Record<TipoItem, string> = {
  padrao: 'Padrão',
  skill: 'Skill',
  agente: 'Agente',
  equipe: 'Equipe',
};

/** Pasta de cada tipo dentro da biblioteca e chave da lista no `bayeux.json`. */
export const PASTA_TIPO_ITEM: Record<TipoItem, 'padroes' | 'skills' | 'agentes' | 'equipes'> = {
  padrao: 'padroes',
  skill: 'skills',
  agente: 'agentes',
  equipe: 'equipes',
};

/** Linguagens que a detecção de stack reconhece (`package.json`, `tsconfig.json`, `pom.xml`, `requirements.txt`). */
export const LINGUAGENS = ['js', 'ts', 'java', 'python'] as const;
export const Linguagem = z.enum(LINGUAGENS);
export type Linguagem = z.infer<typeof Linguagem>;

/** Versão semântica simples (`1.2.3`). */
export const VERSAO_SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export const VersaoItem = z.string().regex(VERSAO_SEMVER, 'Use uma versão no formato 1.0.0.');

const Etiqueta = z.string().trim().min(1).max(40);

/** `bayeux.item.json`, ao lado do conteúdo de cada item. */
export const MetadadosItem = z.object({
  id: NomeItem,
  tipo: TipoItem,
  versao: VersaoItem,
  /** Papel do agente (revisor, testador...); livre nos outros tipos. */
  papel: z.string().trim().max(60).optional(),
  /** Vazio: vale para qualquer linguagem. */
  linguagens: z.array(Linguagem).default([]),
  /** Ordenam as sugestões (casam com as chaves da stack do projeto); não filtram. */
  frameworks: z.array(Etiqueta).max(30).default([]),
  tags: z.array(Etiqueta).max(30).default([]),
  autor: z.string().trim().max(80).optional(),
  descricao: z.string().trim().max(1024).default(''),
  /** Copiar também para os perfis do Claude Code das contas (agentes e skills de usuário). */
  noPerfil: z.boolean().default(false),
});
export type MetadadosItem = z.infer<typeof MetadadosItem>;

/** `bayeux.perfil.json` de um perfil de stack (`perfis/<nome>/`). */
export const MetadadosPerfil = z.object({
  nome: NomeItem,
  linguagens: z.array(Linguagem).min(1),
  descricao: z.string().trim().max(1024).default(''),
});
export type MetadadosPerfil = z.infer<typeof MetadadosPerfil>;

/**
 * `equipe.yaml` (especificação, "Definição de uma equipe"). Só a forma mínima é conferida aqui;
 * quem executa as etapas é o orquestrador da v0.10.
 */
export const EquipeBiblioteca = z.looseObject({
  nome: NomeItem,
  linguagens: z.array(Linguagem).optional(),
  etapas: z.array(z.record(z.string(), z.unknown())).min(1, 'A equipe precisa de pelo menos uma etapa.'),
});
export type EquipeBiblioteca = z.infer<typeof EquipeBiblioteca>;

/** Um arquivo do conteúdo do item, relativo à pasta do item (`agente.md`, `SKILL.md`, `scripts/x.sh`...). */
export const ArquivoItem = z.object({
  caminho: z
    .string()
    .min(1)
    .max(200)
    .refine((c) => !c.startsWith('/') && !c.includes('\\') && !c.split('/').some((p) => p === '' || p === '.' || p === '..' || p.startsWith('.')), {
      message: 'Caminho inválido.',
    }),
  conteudo: z.string().max(512 * 1024, 'O arquivo passou de 512 KB.'),
});
export type ArquivoItem = z.infer<typeof ArquivoItem>;

/** Item como a biblioteca o lista (sem o conteúdo). `perfil` `null` é o nível global. */
export const ItemBiblioteca = MetadadosItem.extend({
  perfil: z.string().nullable(),
  atualizadoEm: z.iso.datetime(),
});
export type ItemBiblioteca = z.infer<typeof ItemBiblioteca>;

export const ItemBibliotecaDetalhe = ItemBiblioteca.extend({
  arquivos: z.array(ArquivoItem),
});
export type ItemBibliotecaDetalhe = z.infer<typeof ItemBibliotecaDetalhe>;

export const PerfilStack = MetadadosPerfil.extend({ itens: z.number().int().nonnegative() });
export type PerfilStack = z.infer<typeof PerfilStack>;

export const ListaBiblioteca = z.object({
  /** Conta dona da biblioteca listada (com a biblioteca compartilhada, a pedida). */
  contaId: z.uuid(),
  compartilhada: z.boolean(),
  itens: z.array(ItemBiblioteca),
  perfis: z.array(PerfilStack),
});
export type ListaBiblioteca = z.infer<typeof ListaBiblioteca>;

export const FiltroBiblioteca = z.object({
  contaId: z.uuid().optional(),
  tipo: TipoItem.optional(),
  busca: z.string().trim().max(100).optional(),
});
export type FiltroBiblioteca = z.infer<typeof FiltroBiblioteca>;

export const SelecaoConta = z.object({ contaId: z.uuid().optional(), perfil: NomeItem.optional() });
export type SelecaoConta = z.infer<typeof SelecaoConta>;

export const CriarItem = z.object({
  contaId: z.uuid().optional(),
  /** Perfil de stack onde criar; ausente é o nível global. */
  perfil: NomeItem.optional(),
  metadados: MetadadosItem,
  arquivos: z.array(ArquivoItem).min(1).max(50),
});
export type CriarItem = z.infer<typeof CriarItem>;

export const SubirVersao = z.enum(['patch', 'minor', 'major']);
export type SubirVersao = z.infer<typeof SubirVersao>;

/** Publica uma nova versão: os metadados (menos id, tipo e versão) e o conteúdo inteiro. */
export const NovaVersaoItem = z.object({
  contaId: z.uuid().optional(),
  perfil: NomeItem.optional(),
  subir: SubirVersao.default('patch'),
  metadados: MetadadosItem.omit({ id: true, tipo: true, versao: true }),
  arquivos: z.array(ArquivoItem).min(1).max(50),
});
export type NovaVersaoItem = z.infer<typeof NovaVersaoItem>;

export const VersoesItem = z.object({ versoes: z.array(z.object({ versao: VersaoItem, criadaEm: z.iso.datetime() })) });
export type VersoesItem = z.infer<typeof VersoesItem>;

export const CopiarItem = z.object({
  contaId: z.uuid().optional(),
  perfil: NomeItem.optional(),
  paraContaId: z.uuid(),
});
export type CopiarItem = z.infer<typeof CopiarItem>;

export const CriarPerfil = MetadadosPerfil.extend({ contaId: z.uuid().optional() });
export type CriarPerfil = z.infer<typeof CriarPerfil>;

// ── no projeto ────────────────────────────────────────────────────────────────

/** De onde vem o item que vale para o projeto (herança Global → Perfil de stack → Projeto). */
export const OrigemItem = z.discriminatedUnion('nivel', [
  z.object({ nivel: z.literal('global') }),
  z.object({ nivel: z.literal('perfil'), perfil: z.string() }),
]);
export type OrigemItem = z.infer<typeof OrigemItem>;

export const SugestaoBiblioteca = ItemBiblioteca.extend({
  origem: OrigemItem,
  /** Frameworks do item que a stack do projeto tem (ordenam as sugestões). */
  frameworksEmComum: z.array(z.string()),
});
export type SugestaoBiblioteca = z.infer<typeof SugestaoBiblioteca>;

export const InstaladoBiblioteca = z.object({
  tipo: TipoItem,
  id: z.string(),
  versaoInstalada: z.string(),
  /** Versão que a biblioteca tem hoje para o projeto; `null` se o item saiu da biblioteca. */
  versaoDisponivel: z.string().nullable(),
  atualizacao: z.boolean(),
  /** A cópia no projeto foi mudada depois de instalada (aplicar a atualização sobrescreve). */
  editadoNoProjeto: z.boolean(),
  /** A cópia sumiu do `.bayeux/` do projeto. */
  ausente: z.boolean(),
  origem: OrigemItem.nullable(),
  descricao: z.string(),
});
export type InstaladoBiblioteca = z.infer<typeof InstaladoBiblioteca>;

/** Itens compatíveis com o mesmo nome de um item que o projeto já tem por conta própria (o projeto vence). */
export const ProprioDoProjeto = z.object({ tipo: TipoItem, id: z.string(), caminho: z.string() });
export type ProprioDoProjeto = z.infer<typeof ProprioDoProjeto>;

export const BibliotecaDoProjeto = z.object({
  contaId: z.uuid(),
  linguagens: z.array(Linguagem),
  sugestoes: z.array(SugestaoBiblioteca),
  instalados: z.array(InstaladoBiblioteca),
  proprios: z.array(ProprioDoProjeto),
});
export type BibliotecaDoProjeto = z.infer<typeof BibliotecaDoProjeto>;

export const AdicionarAoProjeto = z.object({ tipo: TipoItem, id: NomeItem });
export type AdicionarAoProjeto = z.infer<typeof AdicionarAoProjeto>;

export const LinhaDiff = z.object({ tipo: z.enum(['igual', 'removida', 'adicionada']), texto: z.string() });
export type LinhaDiff = z.infer<typeof LinhaDiff>;

export const DiffArquivoItem = z.object({ caminho: z.string(), linhas: z.array(LinhaDiff), cortado: z.boolean() });
export type DiffArquivoItem = z.infer<typeof DiffArquivoItem>;

export const DiffBiblioteca = z.object({
  tipo: TipoItem,
  id: z.string(),
  de: z.string(),
  para: z.string(),
  editadoNoProjeto: z.boolean(),
  arquivos: z.array(DiffArquivoItem),
});
export type DiffBiblioteca = z.infer<typeof DiffBiblioteca>;
