import { BadRequestException } from '@nestjs/common';
import {
  EXTENSOES_PROVA,
  EXTENSOES_TEXTO_PROVA,
  EXTENSOES_VIDEO_PROVA,
  PASTA_PROVAS,
  type ArquivoAlterado,
  type DiffArquivo,
  type EntradaEntrega,
  type ImagemProva,
  type SituacaoArquivo,
} from '@bayeux/core';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { ler, lerTexto, verificarSemLinks } from '../comum/arquivos';
import { git } from '../comum/git';

/** Diff maior que isto é cortado (a tela não precisa de megabytes). */
const LIMITE_DIFF = 200_000;
/** Print maior que isto é recusado na entrega. */
export const LIMITE_PROVA_BYTES = 5 * 1024 * 1024;
/** Vídeo (`.mp4`, `.webm`, `.gif`) e saída de testes (`.txt`): limites próprios (v0.14). */
export const LIMITE_VIDEO_BYTES = 50 * 1024 * 1024;
export const LIMITE_TEXTO_BYTES = 1024 * 1024;

type TipoDeProva = EntradaEntrega['provas'][number]['tipo'];

const REGRAS_DA_PROVA: Record<TipoDeProva, { extensoes: readonly string[]; limite: number; rotulo: string; maximo: string }> = {
  imagem: { extensoes: EXTENSOES_PROVA, limite: LIMITE_PROVA_BYTES, rotulo: 'Print', maximo: '5 MB' },
  video: { extensoes: EXTENSOES_VIDEO_PROVA, limite: LIMITE_VIDEO_BYTES, rotulo: 'Vídeo', maximo: '50 MB' },
  texto: { extensoes: EXTENSOES_TEXTO_PROVA, limite: LIMITE_TEXTO_BYTES, rotulo: 'Saída de testes', maximo: '1 MB' },
};
const MAX_ARQUIVOS = 200;

const TIPO_DA_EXTENSAO: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  txt: 'text/plain',
};

function situacao(xy: string): SituacaoArquivo {
  if (xy === '??' || xy.includes('A')) return 'novo';
  if (xy.includes('D')) return 'removido';
  if (xy.includes('R')) return 'renomeado';
  return 'modificado';
}

/**
 * Arquivos alterados no projeto pelo `git status` (o que ainda não foi commitado) e, com `base`, também
 * os commitados desde o merge-base com ela (worktree da tarefa depois do primeiro PR, v0.9). Ficam de
 * fora os da pasta `.bayeux/` (entregáveis e notas do próprio Bayeux). Sem git, `semGit`.
 */
export async function arquivosAlterados(raiz: string, pastaDados: string, base?: string): Promise<{ arquivos: ArquivoAlterado[]; semGit: boolean }> {
  const prefixoDados = `${pastaDados}/`;
  const dentro = await git(raiz, ['rev-parse', '--is-inside-work-tree']);
  if (dentro.codigo !== 0 || dentro.saida.trim() !== 'true') return { arquivos: [], semGit: true };
  const { codigo, saida } = await git(raiz, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all']);
  if (codigo !== 0) return { arquivos: [], semGit: true };
  const porCaminho = new Map<string, ArquivoAlterado>();
  const desde = base ? await mergeBase(raiz, base) : null;
  if (desde) {
    const r = await git(raiz, ['diff', '--name-status', '-z', '--no-renames', '--ignore-submodules=all', desde, 'HEAD']);
    const partes = r.codigo === 0 ? r.saida.split('\0') : [];
    for (let i = 0; i + 1 < partes.length; i += 2) {
      const letra = partes[i]!;
      const caminho = partes[i + 1]!;
      if (!caminho || caminho.startsWith(prefixoDados)) continue;
      porCaminho.set(caminho, { caminho, situacao: letra === 'A' ? 'novo' : letra === 'D' ? 'removido' : 'modificado' });
    }
  }
  const partes = saida.split('\0');
  for (let i = 0; i < partes.length; i++) {
    const linha = partes[i]!;
    if (linha.length < 4) continue;
    const xy = linha.slice(0, 2);
    const caminho = linha.slice(3);
    // Renomeado: o caminho antigo vem no campo seguinte.
    if (xy.includes('R') || xy.includes('C')) i++;
    if (caminho.startsWith(prefixoDados)) continue;
    // Arquivo criado desde a base continua "novo" mesmo com mudanças depois do commit.
    if (porCaminho.get(caminho)?.situacao !== 'novo' || situacao(xy) === 'removido') porCaminho.set(caminho, { caminho, situacao: situacao(xy) });
  }
  const arquivos = [...porCaminho.values()].sort((a, b) => a.caminho.localeCompare(b.caminho)).slice(0, MAX_ARQUIVOS);
  return { arquivos, semGit: false };
}

/**
 * Tarefa de workspace (v0.12): os arquivos alterados em cada worktree, com o repositório na frente do caminho
 * (`api/src/x.ts`), na ordem dos repositórios. `semGit` só se nenhum deles é git.
 */
export async function alteradosDosRepositorios(
  repos: { repoId: string; worktree: string | null; base: string }[],
  pastaDados: string,
): Promise<{ arquivos: ArquivoAlterado[]; semGit: boolean }> {
  const arquivos: ArquivoAlterado[] = [];
  let semGit = true;
  for (const r of repos) {
    if (!r.worktree) continue;
    const doRepo = await arquivosAlterados(r.worktree, pastaDados, r.base);
    semGit &&= doRepo.semGit;
    arquivos.push(...doRepo.arquivos.map((a) => ({ ...a, caminho: `${r.repoId}/${a.caminho}` })));
  }
  return { arquivos: arquivos.slice(0, MAX_ARQUIVOS), semGit };
}

/** Commit em comum entre HEAD e a base (`null` se a base não existir). */
export async function mergeBase(raiz: string, base: string): Promise<string | null> {
  const r = await git(raiz, ['merge-base', 'HEAD', base]);
  return r.codigo === 0 ? r.saida.trim() || null : null;
}

function cortar(caminho: string, diff: string): DiffArquivo {
  return diff.length > LIMITE_DIFF ? { caminho, diff: diff.slice(0, LIMITE_DIFF), cortado: true } : { caminho, diff, cortado: false };
}

/**
 * Diff de um arquivo da entrega no estado atual (para arquivo novo, o conteúdo inteiro como adição).
 * Com `base`, compara com o merge-base (inclui o que já foi commitado na branch da tarefa).
 */
export async function diffDoArquivo(raiz: string, arquivo: ArquivoAlterado, base?: string): Promise<DiffArquivo> {
  if (arquivo.situacao === 'novo') {
    const texto = await lerTexto(raiz, arquivo.caminho);
    if (texto === null) return { caminho: arquivo.caminho, diff: '', cortado: false };
    if (texto.includes('\0')) return { caminho: arquivo.caminho, diff: 'Arquivo binário novo.', cortado: false };
    const linhas = texto.replace(/\n$/, '').split('\n');
    return cortar(arquivo.caminho, `--- /dev/null\n+++ b/${arquivo.caminho}\n@@ -0,0 +1,${linhas.length} @@\n${linhas.map((l) => `+${l}`).join('\n')}`);
  }
  const desde = (base ? await mergeBase(raiz, base) : null) ?? 'HEAD';
  const r = await git(raiz, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', desde, '--', arquivo.caminho]);
  return cortar(arquivo.caminho, r.codigo === 0 ? r.saida : '');
}

/** Diff inteiro mandado ao revisor: mais que isto, ele recebe o começo e lê o resto pelos arquivos. */
export const LIMITE_DIFF_REVISOR = 40_000;

/**
 * Diff da tarefa inteira para o revisor (v0.10), arquivo por arquivo e cortado em `limite`: com ele na
 * primeira mensagem, o revisor não gasta voltas lendo cada arquivo. `null` sem git ou sem mudança.
 */
export async function diffDaTarefa(raiz: string, pastaDados: string, base?: string, limite = LIMITE_DIFF_REVISOR): Promise<string | null> {
  const { arquivos, semGit } = await arquivosAlterados(raiz, pastaDados, base);
  if (semGit || arquivos.length === 0) return null;
  const partes: string[] = [];
  let total = 0;
  for (const a of arquivos) {
    const d = a.situacao === 'removido' ? { diff: `Arquivo removido: ${a.caminho}`, cortado: false } : await diffDoArquivo(raiz, a, base);
    if (!d.diff) continue;
    if (total + d.diff.length > limite) {
      const resto = arquivos.length - partes.length;
      partes.push(`[diff cortado: faltam ${resto} arquivo(s); abra-os se precisar]`);
      break;
    }
    partes.push(d.diff);
    total += d.diff.length;
  }
  return partes.join('\n');
}

function extensao(nome: string, tipo: TipoDeProva): string | null {
  const ext = nome.split('.').at(-1)?.toLowerCase() ?? '';
  return REGRAS_DA_PROVA[tipo].extensoes.includes(ext) ? ext : null;
}

/** Caminho da prova, relativo à raiz: só o nome do arquivo, dentro de `<pasta da tarefa>/provas/`. */
export function caminhoDaProva(pastaTarefa: string, arquivo: string, tipo: TipoDeProva = 'imagem'): string {
  if (!/^[\w.\- ]+$/.test(arquivo) || arquivo.startsWith('.') || !extensao(arquivo, tipo)) {
    throw new BadRequestException({
      mensagem: `${REGRAS_DA_PROVA[tipo].rotulo} inválido: ${arquivo}. Use só o nome de um arquivo ${REGRAS_DA_PROVA[tipo].extensoes.join(', ')} salvo em ${pastaTarefa}/${PASTA_PROVAS}/.`,
    });
  }
  return `${pastaTarefa}/${PASTA_PROVAS}/${arquivo}`;
}

/** Confere que cada prova existe, é um arquivo comum do tipo declarado e não passa do limite do tipo. */
export async function validarProvas(raiz: string, pastaTarefa: string, provas: EntradaEntrega['provas']): Promise<void> {
  for (const p of provas) {
    const regras = REGRAS_DA_PROVA[p.tipo];
    const caminho = caminhoDaProva(pastaTarefa, p.arquivo, p.tipo);
    await verificarSemLinks(raiz, caminho);
    let info;
    try {
      info = await lstat(join(raiz, caminho));
    } catch {
      throw new BadRequestException({ mensagem: `${regras.rotulo} não encontrado: ${caminho}. Salve o arquivo lá antes de entregar.` });
    }
    if (!info.isFile()) throw new BadRequestException({ mensagem: `${caminho} não é um arquivo.` });
    if (info.size > regras.limite) throw new BadRequestException({ mensagem: `${caminho} passa de ${regras.maximo}.` });
  }
}

export async function lerProva(raiz: string, pastaTarefa: string, arquivo: string, tipo: TipoDeProva = 'imagem'): Promise<ImagemProva> {
  const regras = REGRAS_DA_PROVA[tipo];
  const caminho = caminhoDaProva(pastaTarefa, arquivo, tipo);
  await verificarSemLinks(raiz, caminho);
  // O tamanho é conferido antes de ler: um vídeo grande demais nunca entra na memória.
  const info = await lstat(join(raiz, caminho)).catch(() => null);
  if (!info?.isFile()) throw new BadRequestException({ mensagem: `${regras.rotulo} não encontrado: ${caminho}.` });
  if (info.size > regras.limite) throw new BadRequestException({ mensagem: `${caminho} passa de ${regras.maximo}.` });
  const conteudo = await ler(raiz, caminho);
  if (!conteudo) throw new BadRequestException({ mensagem: `${regras.rotulo} não encontrado: ${caminho}.` });
  if (conteudo.length > regras.limite) throw new BadRequestException({ mensagem: `${caminho} passa de ${regras.maximo}.` });
  return { arquivo, tipo: TIPO_DA_EXTENSAO[extensao(arquivo, tipo)!]!, base64: conteudo.toString('base64') };
}

/** `entrega.md` na pasta da tarefa: o registro legível da entrega, que fica no projeto. */
export function textoDaEntrega(
  codigo: string,
  entrega: EntradaEntrega,
  alterados: { arquivos: ArquivoAlterado[]; semGit: boolean },
  data: string,
  pastaDados = '.bayeux',
  faltando: string[] = [],
): string {
  const linhas = [`# Entrega ${codigo} — ${data}`, '', entrega.resumo, ''];
  if (entrega.criterios.length) {
    linhas.push('## Critérios de aceite', '');
    for (const c of entrega.criterios) linhas.push(`- [${c.atendido ? 'x' : ' '}] ${c.criterio}${c.como ? ` — ${c.como}` : ''}`);
    linhas.push('');
  }
  if (entrega.comandos.length) {
    linhas.push('## Comandos', '');
    for (const c of entrega.comandos) linhas.push(`- \`${c.comando}\` — ${c.ok ? 'ok' : 'falhou'}${c.resultado ? `: ${c.resultado.split('\n')[0]}` : ''}`);
    linhas.push('');
  }
  linhas.push('## Arquivos alterados', '');
  if (alterados.semGit) linhas.push('O projeto não usa git: sem lista de arquivos.');
  else if (alterados.arquivos.length === 0) linhas.push(`Nenhum arquivo alterado fora de \`${pastaDados}/\`.`);
  else for (const a of alterados.arquivos) linhas.push(`- ${a.caminho} (${a.situacao})`);
  linhas.push('');
  const secoes: [TipoDeProva, string][] = [['imagem', 'Prints'], ['video', 'Vídeos'], ['texto', 'Saída de testes']];
  for (const [tipo, titulo] of secoes) {
    const doTipo = entrega.provas.filter((p) => p.tipo === tipo);
    if (!doTipo.length) continue;
    linhas.push(`## ${titulo}`, '');
    for (const p of doTipo) linhas.push(`- ${PASTA_PROVAS}/${p.arquivo}${p.legenda ? ` — ${p.legenda}` : ''}`);
    linhas.push('');
  }
  if (faltando.length) linhas.push('## Provas pedidas que faltam', '', ...faltando.map((f) => `- ${f}`), '');
  linhas.push('_Revise no Bayeux: aprovar põe a tarefa em Pronto; pedir ajustes devolve ao agente._', '');
  return linhas.join('\n');
}
