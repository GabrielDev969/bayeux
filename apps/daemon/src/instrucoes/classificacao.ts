import { CaminhoRelativo, NOME_ITEM, type GrupoArquivo, type PapelArquivo } from '@bayeux/core';

/** Quais caminhos são fontes e gerados das instruções para IA. */

export interface Classificacao {
  papel: PapelArquivo;
  grupo: GrupoArquivo;
}

const NOME = NOME_ITEM.source.slice(1, -1);
const SEGMENTO = '[A-Za-z0-9._-]+';

const FONTES: [RegExp, GrupoArquivo][] = [
  [/^AGENTS\.md$/, 'projeto'],
  [/^\.bayeux\/projeto\.md$/, 'projeto'],
  [new RegExp(`^\\.bayeux/memoria/${NOME}\\.md$`), 'memoria'],
  [new RegExp(`^\\.bayeux/agentes/${NOME}\\.md$`), 'agentes'],
  [new RegExp(`^\\.bayeux/skills/${NOME}/SKILL\\.md$`), 'skills'],
  [new RegExp(`^\\.bayeux/regras/${NOME}\\.md$`), 'regras'],
  [/^\.bayeux\/adaptadores\/claude-code\/(CLAUDE\.md|settings\.json|claudeignore)$/, 'extras'],
  [new RegExp(`^\\.bayeux/adaptadores/claude-code/agentes/${NOME}\\.yaml$`), 'extras'],
];

/** Arquivos de uma skill além do SKILL.md (scripts, referências) também são fonte, mas só copiados. */
const ARQUIVO_DE_SKILL_FONTE = new RegExp(`^\\.bayeux/skills/${NOME}(/${SEGMENTO})+$`);

const GERADOS: RegExp[] = [
  /^CLAUDE\.md$/,
  /^\.claudeignore$/,
  /^\.claude\/settings\.json$/,
  /^\.claude\/hooks\/bayeux-arquivo-alterado\.mjs$/,
  /^\.claude\/hooks\/bayeux-filtrar-saida\.mjs$/,
  new RegExp(`^\\.claude/rules/${SEGMENTO}\\.md$`),
  new RegExp(`^\\.claude/agents/${SEGMENTO}\\.md$`),
  new RegExp(`^\\.claude/skills/${SEGMENTO}(/${SEGMENTO})+$`),
];

/** Fonte editável pela tela, gerado ou `null` (fora da lista: a API recusa). */
export function classificar(caminho: string): Classificacao | null {
  if (!CaminhoRelativo.safeParse(caminho).success) return null;
  for (const [re, grupo] of FONTES) if (re.test(caminho)) return { papel: 'fonte', grupo };
  if (GERADOS.some((re) => re.test(caminho))) return { papel: 'gerado', grupo: 'gerados' };
  return null;
}

export function ehArquivoDeSkillFonte(caminho: string): boolean {
  return CaminhoRelativo.safeParse(caminho).success && ARQUIVO_DE_SKILL_FONTE.test(caminho);
}
