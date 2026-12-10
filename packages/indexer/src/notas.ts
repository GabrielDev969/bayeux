import { PASTA_DO_TIPO, ROTULO_DO_TIPO, type Aresta, type NoIndexado, type TipoAresta, type TipoNo } from '@bayeux/core';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';

/** Marca no frontmatter das notas geradas: só elas são apagadas ou sobrescritas pelo Bayeux. */
export const GERADO_POR = 'bayeux';
const MAX_SIMBOLOS = 150;

const VERBO: Record<TipoAresta, string> = {
  importa: 'importa',
  chama: 'chama',
  renderiza: 'renderiza',
  'persiste-em': 'persiste em',
  'depende-de': 'depende de',
  'pertence-a': 'pertence a',
};

/** Caminho da nota relativo à pasta do grafo: `telas/tela-checkout.md`. */
export function caminhoDaNota(no: { id: string; tipo: TipoNo }): string {
  return `${PASTA_DO_TIPO[no.tipo]}/${no.id}.md`;
}

const arquivoComLinhas = (caminho: string, linhas?: [number, number]): string =>
  linhas ? `${caminho}:${linhas[0]}-${linhas[1]}` : caminho;

/**
 * Nota Markdown do nó, compatível com o Obsidian. Só lista as ligações de saída
 * (o Obsidian e a interface mostram as de entrada), para que mudar um arquivo
 * não reescreva as notas de outros nós.
 */
export function renderizarNota(no: NoIndexado, saida: readonly Aresta[], atualizado: string): string {
  const frontmatter = stringify(
    {
      tipo: no.tipo,
      id: no.id,
      arquivos: no.arquivos.map((a) => arquivoComLinhas(a.caminho, a.linhas)),
      atualizado,
      hash: no.hash,
      gerado_por: GERADO_POR,
    },
    { lineWidth: 0 },
  );
  const partes = [
    `---\n${frontmatter}---`,
    `# ${ROTULO_DO_TIPO[no.tipo]}: ${no.nome}`,
    '> Nota gerada pelo Bayeux a partir do código, sem IA. Ela é refeita quando os arquivos mudam.',
  ];
  if (no.arquivos.length > 0) {
    partes.push(`## Arquivos\n\n${no.arquivos.map((a) => `- \`${arquivoComLinhas(a.caminho, a.linhas)}\``).join('\n')}`);
  }
  if (no.simbolos.length > 0) {
    const lista = no.simbolos
      .slice(0, MAX_SIMBOLOS)
      .map((s) => `- \`${s.nome}\` (${s.tipo}) · \`${arquivoComLinhas(s.arquivo, s.linhas)}\``);
    if (no.simbolos.length > MAX_SIMBOLOS) lista.push(`- … e mais ${no.simbolos.length - MAX_SIMBOLOS}`);
    partes.push(`## Símbolos\n\n${lista.join('\n')}`);
  }
  if (saida.length > 0) {
    const lista = saida.map(
      (a) => `- ${VERBO[a.tipo]} [[${a.destino}]] · \`${a.evidencia.arquivo}:${a.evidencia.linha}\``,
    );
    partes.push(`## Depende de\n\n${lista.join('\n')}`);
  }
  return `${partes.join('\n\n')}\n`;
}

export interface NotaLida {
  frontmatter: Record<string, unknown>;
  corpo: string;
}

/** Separa o frontmatter YAML do corpo da nota. */
export function lerNota(conteudo: string): NotaLida {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(conteudo);
  if (!m) return { frontmatter: {}, corpo: conteudo };
  let frontmatter: Record<string, unknown> = {};
  try {
    const lido: unknown = parse(m[1]!);
    if (lido && typeof lido === 'object' && !Array.isArray(lido)) frontmatter = lido as Record<string, unknown>;
  } catch {
    // Frontmatter inválido: devolve só o corpo.
  }
  return { frontmatter, corpo: conteudo.slice(m[0].length).replace(/^\n+/, '') };
}

async function lerTexto(caminho: string): Promise<string | null> {
  try {
    return await readFile(caminho, 'utf8');
  } catch {
    return null;
  }
}

export interface GravacaoNotas {
  /** Pasta `.bayeux/grafo` (ou outra, nos testes). */
  destino: string;
  nos: readonly (NoIndexado & { atualizado: string })[];
  arestas: readonly Aresta[];
  /** Ids cujas notas podem ser puladas se o arquivo já existir (hash igual ao anterior). */
  inalterados: ReadonlySet<string>;
  removidos: readonly { id: string; tipo: TipoNo }[];
  /** Sem cache anterior: também apaga notas geradas que não correspondem a nenhum nó. */
  limparOrfas: boolean;
}

/** Grava só as notas que mudaram e apaga as dos nós removidos. Devolve quantas foram escritas. */
export async function gravarNotas(g: GravacaoNotas): Promise<number> {
  for (const pasta of Object.values(PASTA_DO_TIPO)) await mkdir(join(g.destino, pasta), { recursive: true });

  const saida = new Map<string, Aresta[]>();
  for (const a of g.arestas) {
    const lista = saida.get(a.origem) ?? [];
    lista.push(a);
    saida.set(a.origem, lista);
  }

  let escritas = 0;
  for (const no of g.nos) {
    const caminho = join(g.destino, caminhoDaNota(no));
    const atual = await lerTexto(caminho);
    if (atual !== null && g.inalterados.has(no.id)) continue;
    const nova = renderizarNota(no, saida.get(no.id) ?? [], no.atualizado);
    if (atual === nova) continue;
    await writeFile(caminho, nova, 'utf8');
    escritas++;
  }

  for (const no of g.removidos) await apagarSeGerada(join(g.destino, caminhoDaNota(no)));

  if (g.limparOrfas) {
    const validos = new Set(g.nos.map((n) => caminhoDaNota(n)));
    for (const pasta of Object.values(PASTA_DO_TIPO)) {
      for (const nome of await readdir(join(g.destino, pasta))) {
        const relativo = `${pasta}/${nome}`;
        if (nome.endsWith('.md') && !validos.has(relativo)) await apagarSeGerada(join(g.destino, relativo));
      }
    }
  }
  return escritas;
}

async function apagarSeGerada(caminho: string): Promise<void> {
  const conteudo = await lerTexto(caminho);
  if (conteudo !== null && lerNota(conteudo).frontmatter.gerado_por === GERADO_POR) await rm(caminho, { force: true });
}
