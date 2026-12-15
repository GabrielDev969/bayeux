import { CaminhoRelativo, NOME_ITEM, type GrupoArquivo, type PapelArquivo } from '@bayeux/core';

/** Quais caminhos são fontes e gerados das instruções para IA. */

export interface Classificacao {
  papel: PapelArquivo;
  grupo: GrupoArquivo;
}

const NOME = NOME_ITEM.source.slice(1, -1);
const SEGMENTO = '[A-Za-z0-9._-]+';
/** Agentes e regras de fora podem ter espaço no nome (`Code Reviewer.md`). */
const SEGMENTO_LIVRE = '[A-Za-z0-9._ -]+';

const escapar = (texto: string): string => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Regras {
  fontes: [RegExp, GrupoArquivo][];
  skillFonte: RegExp;
}

/** Regras das fontes para uma pasta de dados (`.bayeux` num projeto comum), guardadas por pasta. */
const REGRAS_POR_PASTA = new Map<string, Regras>();
function regrasDe(pastaDados: string): Regras {
  const guardadas = REGRAS_POR_PASTA.get(pastaDados);
  if (guardadas) return guardadas;
  const p = escapar(pastaDados);
  const regras: Regras = {
    fontes: [
      [/^AGENTS\.md$/, 'projeto'],
      [new RegExp(`^${p}/projeto\\.md$`), 'projeto'],
      [new RegExp(`^${p}/memoria/${NOME}\\.md$`), 'memoria'],
      [new RegExp(`^${p}/agentes/${NOME}\\.md$`), 'agentes'],
      [new RegExp(`^${p}/skills/${NOME}/SKILL\\.md$`), 'skills'],
      [new RegExp(`^${p}/regras/${NOME}\\.md$`), 'regras'],
      [new RegExp(`^${p}/adaptadores/claude-code/(CLAUDE\\.md|settings\\.json|claudeignore)$`), 'extras'],
      [new RegExp(`^${p}/adaptadores/claude-code/agentes/${NOME}\\.yaml$`), 'extras'],
    ],
    // Arquivos de uma skill além do SKILL.md (scripts, referências) também são fonte, mas só copiados.
    skillFonte: new RegExp(`^${p}/skills/${NOME}(/${SEGMENTO})+$`),
  };
  REGRAS_POR_PASTA.set(pastaDados, regras);
  return regras;
}

const GERADOS: RegExp[] = [
  /^CLAUDE\.md$/,
  /^\.claudeignore$/,
  /^\.claude\/settings\.json$/,
  /^\.claude\/hooks\/bayeux-arquivo-alterado\.mjs$/,
  /^\.claude\/hooks\/bayeux-filtrar-saida\.mjs$/,
  new RegExp(`^\\.claude/rules/${SEGMENTO_LIVRE}\\.md$`),
  new RegExp(`^\\.claude/agents/${SEGMENTO_LIVRE}\\.md$`),
  new RegExp(`^\\.claude/skills/${SEGMENTO}(/${SEGMENTO})+$`),
];

/** Fonte editável pela tela, gerado ou `null` (fora da lista: a API recusa). */
export function classificar(caminho: string, pastaDados: string): Classificacao | null {
  if (!CaminhoRelativo.safeParse(caminho).success) return null;
  for (const [re, grupo] of regrasDe(pastaDados).fontes) if (re.test(caminho)) return { papel: 'fonte', grupo };
  if (GERADOS.some((re) => re.test(caminho))) return { papel: 'gerado', grupo: 'gerados' };
  return null;
}

export function ehArquivoDeSkillFonte(caminho: string, pastaDados: string): boolean {
  return CaminhoRelativo.safeParse(caminho).success && regrasDe(pastaDados).skillFonte.test(caminho);
}
