import { PASTA_PROVAS, type EntradaEntrega, type TipoProva } from '@bayeux/core';
import { lstat, open, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { LIMITE_TEXTO_BYTES } from '../agentes/entrega';
import { gravar, verificarSemLinks } from '../comum/arquivos';

/** O que a sessão do passo tem à mão para produzir as provas (v0.14, desenho §6). */
export interface ContextoProvas {
  /**
   * Servidores MCP ligados na tarefa: `nome` (ferramentas desconhecidas) ou `nome:ferramenta`. Com alguma
   * `nome:ferramenta` de um servidor, só as listadas valem para ele.
   */
  mcp: string[];
  /** O projeto tem `@playwright/test` ou um `playwright.config.*`. */
  temPlaywright: boolean;
  /** Os comandos de verificação do projeto foram confirmados (a saída de testes vem deles). */
  verificacaoConfirmada: boolean;
}

export interface ProvaSemFerramenta {
  prova: TipoProva;
  /** O que instalar ou confirmar, numa frase. */
  falta: string;
}

const NAVEGADOR = /playwright|chrome-devtools|claude-in-chrome/i;
const GRAVACAO: { servidor: RegExp; ferramenta: string; nome: string }[] = [
  { servidor: /playwright/i, ferramenta: 'browser_start_video', nome: 'Playwright (browser_start_video)' },
  { servidor: /chrome-devtools/i, ferramenta: 'screencast_start', nome: 'Chrome DevTools (screencast_start)' },
  { servidor: /claude-in-chrome/i, ferramenta: 'gif_creator', nome: 'Claude in Chrome (gif_creator)' },
];

/** Servidores do contexto, com as ferramentas conhecidas de cada um (`null` = só o nome, ferramentas desconhecidas). */
function servidores(mcp: string[]): Map<string, Set<string> | null> {
  const mapa = new Map<string, Set<string> | null>();
  for (const e of mcp) {
    const i = e.indexOf(':');
    const nome = i < 0 ? e : e.slice(0, i);
    if (i < 0) {
      if (!mapa.has(nome)) mapa.set(nome, null);
    } else {
      const atual = mapa.get(nome) ?? new Set<string>();
      atual.add(e.slice(i + 1));
      mapa.set(nome, atual);
    }
  }
  return mapa;
}

/** Provas pedidas pelo passo que as ferramentas da sessão não conseguem produzir. `nenhuma` nunca pede nada. */
export function ferramentasQueFaltam(provas: TipoProva[], ctx: ContextoProvas): ProvaSemFerramenta[] {
  const lista = servidores(ctx.mcp);
  const faltam: ProvaSemFerramenta[] = [];
  for (const prova of new Set(provas)) {
    if (prova === 'prints') {
      const tem = ctx.temPlaywright || [...lista.keys()].some((n) => NAVEGADOR.test(n));
      if (!tem) faltam.push({ prova, falta: 'um MCP de navegador (Playwright, Chrome DevTools ou Claude in Chrome) ligado na tarefa, ou o Playwright (`@playwright/test`) no projeto' });
    } else if (prova === 'video') {
      const grava = GRAVACAO.some((g) => [...lista].some(([nome, ferramentas]) => g.servidor.test(nome) && (ferramentas === null || ferramentas.has(g.ferramenta))));
      if (!grava) faltam.push({ prova, falta: `um MCP de navegador que grave: ${GRAVACAO.map((g) => g.nome).join(', ')}` });
    } else if (prova === 'saida-testes') {
      if (!ctx.verificacaoConfirmada) faltam.push({ prova, falta: 'os comandos de verificação do projeto confirmados (lint, typecheck e testes)' });
    }
  }
  return faltam;
}

/** Texto do aviso do passo que não começou (a tela mostra com o botão "Começar assim mesmo"). */
export function avisoDasProvas(faltam: ProvaSemFerramenta[]): string {
  return `Este passo pede provas que faltam ferramentas para gerar: ${faltam.map((f) => `${f.prova} (precisa de ${f.falta})`).join('; ')}. Instale ou confirme o que falta, ou use "Começar assim mesmo".`;
}

/** O projeto tem o Playwright: `@playwright/test` ou `playwright` nas dependências, ou um `playwright.config.*`. */
export async function temPlaywrightNoProjeto(caminho: string): Promise<boolean> {
  try {
    const pkg = JSON.parse(await readFile(join(caminho, 'package.json'), 'utf8')) as Record<string, unknown>;
    for (const campo of ['dependencies', 'devDependencies']) {
      const deps = pkg[campo];
      if (deps && typeof deps === 'object' && ('@playwright/test' in deps || 'playwright' in deps)) return true;
    }
  } catch {
    // sem package.json legível: vê só o arquivo de configuração
  }
  const arquivos = await readdir(caminho).catch(() => [] as string[]);
  return arquivos.some((a) => /^playwright\.config\.[cm]?[jt]s$/.test(a));
}

/** Quais tipos de prova a entrega já traz (por tipo do arquivo). */
export function provasPresentes(provas: { tipo: 'imagem' | 'video' | 'texto' }[]): Set<'prints' | 'video' | 'saida-testes'> {
  const r = new Set<'prints' | 'video' | 'saida-testes'>();
  for (const p of provas) r.add(p.tipo === 'imagem' ? 'prints' : p.tipo === 'video' ? 'video' : 'saida-testes');
  return r;
}

type ProvaDaEntrega = EntradaEntrega['provas'][number];
export const ARQUIVO_SAIDA_TESTES = 'saida-testes.txt';

/** Corta em `max` bytes sem partir um caractere UTF-8 ao meio. */
export function cortarUtf8(buf: Buffer, max: number): string {
  if (buf.length <= max) return buf.toString('utf8');
  let fim = max;
  // Byte de continuação (10xxxxxx) no corte: recua até o começo do caractere e o descarta inteiro.
  while (fim > 0 && (buf[fim]! & 0xc0) === 0x80) fim--;
  return buf.subarray(0, fim).toString('utf8');
}

/** `verificacao.md` sem passar de `LIMITE_TEXTO_BYTES` na memória (confere o arquivo antes e lê só o começo). */
async function lerRelatorio(raiz: string, caminho: string): Promise<string | null> {
  try {
    await verificarSemLinks(raiz, caminho);
    const destino = join(raiz, caminho);
    const info = await lstat(destino);
    if (!info.isFile() || info.size === 0) return null;
    const arquivo = await open(destino, 'r');
    try {
      const buf = Buffer.alloc(Math.min(info.size, LIMITE_TEXTO_BYTES + 4));
      const { bytesRead } = await arquivo.read(buf, 0, buf.length, 0);
      return cortarUtf8(buf.subarray(0, bytesRead), LIMITE_TEXTO_BYTES);
    } finally {
      await arquivo.close();
    }
  } catch {
    return null;
  }
}

/**
 * A entrega em relação às provas pedidas (v0.14): a `saida-testes` vem do `verificacao.md`, se o agente não mandou
 * uma, e o que continua sem prova vira `faltando`. Sem provas pedidas, a entrega passa como veio.
 */
export async function completarProvas(
  raiz: string,
  pastaTarefa: string,
  provas: ProvaDaEntrega[],
  pedidas: TipoProva[],
): Promise<{ provas: ProvaDaEntrega[]; faltando: ('prints' | 'video' | 'saida-testes')[] }> {
  const querTestes = pedidas.includes('saida-testes');
  let atuais = provas;
  if (querTestes && !provas.some((p) => p.tipo === 'texto')) {
    const texto = await lerRelatorio(raiz, `${pastaTarefa}/verificacao.md`);
    if (texto) {
      await gravar(raiz, `${pastaTarefa}/${PASTA_PROVAS}/${ARQUIVO_SAIDA_TESTES}`, texto);
      atuais = [...provas, { arquivo: ARQUIVO_SAIDA_TESTES, legenda: 'Saída da verificação do Bayeux', tipo: 'texto' }];
    }
  }
  const presentes = provasPresentes(atuais);
  const faltando = pedidas.filter((p): p is 'prints' | 'video' | 'saida-testes' => p !== 'nenhuma' && !presentes.has(p));
  return { provas: atuais, faltando: [...new Set(faltando)] };
}
