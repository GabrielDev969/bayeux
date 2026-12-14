import {
  AgenteNeutro,
  ehEtapaEmbutida,
  equipeParaYaml,
  TIPO_DA_ETAPA,
  validarEquipe,
  arquivoPadraoDaEtapa,
  rotuloPadraoDaEtapa,
  type Equipe,
  type EtapaEquipe,
  type TipoEtapa,
} from '@bayeux/core';
import { parse, stringify } from 'yaml';

/** Resultado de ler o texto do editor: a equipe (quando válida) e os erros, como o daemon mostraria. */
export interface LeituraEquipe {
  equipe: Equipe | null;
  erros: string[];
}

/**
 * Valida a equipe no navegador, com as mesmas regras do daemon (`validarEquipe` do core). Os agentes
 * só são conferidos quando a lista vem (no projeto); na Biblioteca, qualquer agente vale.
 */
export function lerEquipe(texto: string, agentes?: readonly string[]): LeituraEquipe {
  let bruto: unknown;
  try {
    bruto = parse(texto);
  } catch (e) {
    return { equipe: null, erros: [`YAML inválido: ${(e as Error).message.split('\n')[0]}`] };
  }
  const r = validarEquipe(bruto);
  if (!r.ok) return { equipe: null, erros: r.erros };
  const faltando = agentes
    ? [...new Set(r.equipe.etapas.map((e) => e.agente))]
        .filter((a) => !agentes.includes(a))
        .map((a) => `O agente "${a}" não existe no projeto nem entre os embutidos.`)
    : [];
  return { equipe: r.equipe, erros: faltando };
}

export function textoDaEquipe(equipe: Equipe): string {
  return stringify(equipeParaYaml(equipe), { lineWidth: 0 });
}

/** Etapa nova no formulário: um id livre e um tipo (ou uma embutida, com o tipo dela). */
export function novaEtapa(
  equipe: Equipe,
  id: string,
  tipo: TipoEtapa,
  agente: string,
): EtapaEquipe {
  const embutida = ehEtapaEmbutida(id);
  const ultimaEscrita = [...equipe.etapas].reverse().find((e) => e.tipo === 'escrita')?.etapa;
  const t = embutida ? TIPO_DA_ETAPA[id] : tipo;
  return {
    etapa: id,
    nome: rotuloPadraoDaEtapa(id),
    tipo: t,
    entregavel: arquivoPadraoDaEtapa(id),
    agente,
    ...(t === 'julgamento' && ultimaEscrita ? { seReprovar: ultimaEscrita } : {}),
    ...(t === 'teste' && ultimaEscrita ? { seFalhar: ultimaEscrita } : {}),
  };
}

/** Move a etapa `de` para a posição `para`. */
export function moverEtapa(equipe: Equipe, de: number, para: number): Equipe {
  if (para < 0 || para >= equipe.etapas.length || de === para) return equipe;
  const etapas = equipe.etapas.slice();
  const [e] = etapas.splice(de, 1);
  etapas.splice(para, 0, e!);
  return { ...equipe, etapas };
}

/** Etapas de escrita antes da posição `i`: os destinos possíveis de "se reprovar" e "se falhar". */
export function destinosDeRetorno(equipe: Equipe, i: number): string[] {
  return equipe.etapas
    .slice(0, i)
    .filter((e) => e.tipo === 'escrita')
    .map((e) => e.etapa);
}

// ── Agente (formato neutro: cabeçalho YAML + instruções) ─────────────────────

export interface LeituraAgente {
  cabecalho: AgenteNeutro | null;
  corpo: string;
  erros: string[];
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

export function lerAgente(texto: string): LeituraAgente {
  const m = FRONTMATTER.exec(texto);
  if (!m)
    return {
      cabecalho: null,
      corpo: texto,
      erros: ['O arquivo precisa começar com o cabeçalho entre linhas "---".'],
    };
  let bruto: unknown;
  try {
    bruto = parse(m[1]!) ?? {};
  } catch (e) {
    return {
      cabecalho: null,
      corpo: m[2]!,
      erros: [`Cabeçalho inválido: ${(e as Error).message.split('\n')[0]}`],
    };
  }
  const r = AgenteNeutro.safeParse(bruto);
  if (!r.success) {
    return {
      cabecalho: null,
      corpo: m[2]!,
      erros: r.error.issues.map((i) => `${i.path.join('.') || 'cabeçalho'}: ${i.message}`),
    };
  }
  return { cabecalho: r.data, corpo: m[2]!.replace(/^\n+/, ''), erros: [] };
}

/** Monta o arquivo do agente; campos vazios ou no padrão ficam de fora (o arquivo fica curto). */
export function textoDoAgente(c: AgenteNeutro, corpo: string): string {
  const limpo: Record<string, unknown> = {
    papel: c.papel,
    nivel_modelo: c.nivel_modelo,
    esforco: c.esforco,
    ferramentas: c.ferramentas,
  };
  if (c.seguir_complexidade) limpo.seguir_complexidade = true;
  if (c.modelo) limpo.modelo = c.modelo;
  if (c.max_voltas) limpo.max_voltas = c.max_voltas;
  if (c.skills?.length) limpo.skills = c.skills;
  if (c.docs?.length) limpo.docs = c.docs;
  if (c.mcp?.length) limpo.mcp = c.mcp;
  if (c.recebe && Object.values(c.recebe).some((v) => v !== undefined)) limpo.recebe = c.recebe;
  return `---\n${stringify(limpo, { lineWidth: 0, flowCollectionPadding: false }).replace(/\n$/, '')}\n---\n\n${corpo.trim()}\n`;
}

export const AGENTE_NOVO = textoDoAgente(
  {
    papel: 'Diga em uma frase o que o agente faz.',
    nivel_modelo: 'medio',
    esforco: 'medio',
    ferramentas: ['leitura'],
  },
  'Escreva aqui as instruções do agente: o que olhar, o que entregar e como.',
);

// ── Diferenças (proposta da IA × o que está no editor) ───────────────────────

export type LinhaDiff = { tipo: 'igual' | 'mais' | 'menos'; texto: string };

/** Diff de linhas simples (LCS); os arquivos aqui são curtos. */
export function diffLinhas(antes: string, depois: string): LinhaDiff[] {
  const a = antes.replace(/\n$/, '').split('\n');
  const b = depois.replace(/\n$/, '').split('\n');
  if (!antes.trim()) return b.map((texto) => ({ tipo: 'mais', texto }));
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      lcs[i]![j] =
        a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const saida: LinhaDiff[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      saida.push({ tipo: 'igual', texto: a[i]! });
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) saida.push({ tipo: 'menos', texto: a[i++]! });
    else saida.push({ tipo: 'mais', texto: b[j++]! });
  }
  while (i < n) saida.push({ tipo: 'menos', texto: a[i++]! });
  while (j < m) saida.push({ tipo: 'mais', texto: b[j++]! });
  return saida;
}
