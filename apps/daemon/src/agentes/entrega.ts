import { BadRequestException } from '@nestjs/common';
import {
  EXTENSOES_PROVA,
  PASTA_PROVAS,
  type ArquivoAlterado,
  type DiffArquivo,
  type EntradaEntrega,
  type ImagemProva,
  type SituacaoArquivo,
} from '@bayeux/core';
import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { ler, lerTexto, verificarSemLinks } from '../comum/arquivos';

/** Diff maior que isto é cortado (a tela não precisa de megabytes). */
const LIMITE_DIFF = 200_000;
/** Print maior que isto é recusado na entrega. */
export const LIMITE_PROVA_BYTES = 5 * 1024 * 1024;
const MAX_ARQUIVOS = 200;

const TIPO_DA_EXTENSAO: Record<(typeof EXTENSOES_PROVA)[number], string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

/**
 * Configurações do repositório que rodariam programas (fsmonitor, diff externo, textconv) ficam desligadas:
 * o `.git/config` do projeto não é confiável o bastante para o daemon executar o que ele mandar.
 */
const GIT_SEGURO = [
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'diff.external=',
  '-c',
  'core.pager=cat',
  '-c',
  'core.attributesFile=/dev/null',
];

/**
 * Atributos (que ligam arquivos a filtros) lidos de uma árvore vazia, não do `.gitattributes` do projeto
 * (git 2.42+; em versões antigas a variável é ignorada e valem só as outras barreiras).
 */
const ARVORE_VAZIA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const AMBIENTE_GIT = { ...process.env, GIT_ATTR_SOURCE: ARVORE_VAZIA, GIT_ATTR_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };

function executarGit(raiz: string, args: string[]): Promise<{ codigo: number; saida: string }> {
  return new Promise((resolver) => {
    execFile('git', [...GIT_SEGURO, ...args], { cwd: raiz, env: AMBIENTE_GIT, maxBuffer: 20 * 1024 * 1024, timeout: 15_000, encoding: 'utf8' }, (erro, saida) => {
      const codigo = erro ? (typeof erro.code === 'number' ? erro.code : -1) : 0;
      resolver({ codigo, saida: saida ?? '' });
    });
  });
}

/**
 * Filtros (`filter.<nome>.clean/smudge/process`) rodam programas no `git status` e no `git diff`. Ler a
 * configuração não executa nada; cada filtro encontrado é anulado (comando vazio = sem filtro).
 */
class FiltroSuspeito extends Error {}

async function semFiltros(raiz: string): Promise<string[]> {
  const { codigo, saida } = await executarGit(raiz, ['config', '--null', '--get-regexp', '^filter\\.']);
  // 1 = nenhuma chave; qualquer outra falha (tempo, saída grande demais) não deixa rodar o git.
  if (codigo !== 0 && codigo !== 1) throw new FiltroSuspeito('configuração ilegível');
  const nomes = new Set<string>();
  for (const entrada of saida.split('\0')) {
    const chave = entrada.split('\n')[0] ?? '';
    const m = /^filter\.(.+)\.[^.]+$/.exec(chave);
    if (m) nomes.add(m[1]!);
    // Um nome com `=` (ou outro caractere estranho) não seria anulado por `-c`: melhor não rodar o git.
    else if (chave.startsWith('filter.')) throw new FiltroSuspeito(chave);
  }
  for (const n of nomes) if (!/^[\w.-]+$/.test(n)) throw new FiltroSuspeito(n);
  return [...nomes].flatMap((n) => ['-c', `filter.${n}.clean=`, '-c', `filter.${n}.smudge=`, '-c', `filter.${n}.process=`, '-c', `filter.${n}.required=false`]);
}

async function git(raiz: string, args: string[]): Promise<{ codigo: number; saida: string }> {
  let anular: string[];
  try {
    anular = await semFiltros(raiz);
  } catch (erro) {
    if (erro instanceof FiltroSuspeito) return { codigo: -1, saida: '' };
    throw erro;
  }
  return executarGit(raiz, [...anular, ...args]);
}

function situacao(xy: string): SituacaoArquivo {
  if (xy === '??' || xy.includes('A')) return 'novo';
  if (xy.includes('D')) return 'removido';
  if (xy.includes('R')) return 'renomeado';
  return 'modificado';
}

/**
 * Arquivos alterados no projeto (o que ainda não foi commitado), pelo `git status`. Ficam de fora os da
 * pasta `.bayeux/` (entregáveis e notas do próprio Bayeux). Sem git, `semGit`.
 */
export async function arquivosAlterados(raiz: string): Promise<{ arquivos: ArquivoAlterado[]; semGit: boolean }> {
  const dentro = await git(raiz, ['rev-parse', '--is-inside-work-tree']);
  if (dentro.codigo !== 0 || dentro.saida.trim() !== 'true') return { arquivos: [], semGit: true };
  const { codigo, saida } = await git(raiz, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all']);
  if (codigo !== 0) return { arquivos: [], semGit: true };
  const partes = saida.split('\0');
  const arquivos: ArquivoAlterado[] = [];
  for (let i = 0; i < partes.length; i++) {
    const linha = partes[i]!;
    if (linha.length < 4) continue;
    const xy = linha.slice(0, 2);
    const caminho = linha.slice(3);
    // Renomeado: o caminho antigo vem no campo seguinte.
    if (xy.includes('R') || xy.includes('C')) i++;
    if (caminho.startsWith('.bayeux/')) continue;
    arquivos.push({ caminho, situacao: situacao(xy) });
    if (arquivos.length >= MAX_ARQUIVOS) break;
  }
  return { arquivos: arquivos.sort((a, b) => a.caminho.localeCompare(b.caminho)), semGit: false };
}

function cortar(caminho: string, diff: string): DiffArquivo {
  return diff.length > LIMITE_DIFF ? { caminho, diff: diff.slice(0, LIMITE_DIFF), cortado: true } : { caminho, diff, cortado: false };
}

/** Diff de um arquivo da entrega no estado atual (para arquivo novo, o conteúdo inteiro como adição). */
export async function diffDoArquivo(raiz: string, arquivo: ArquivoAlterado): Promise<DiffArquivo> {
  if (arquivo.situacao === 'novo') {
    const texto = await lerTexto(raiz, arquivo.caminho);
    if (texto === null) return { caminho: arquivo.caminho, diff: '', cortado: false };
    if (texto.includes('\0')) return { caminho: arquivo.caminho, diff: 'Arquivo binário novo.', cortado: false };
    const linhas = texto.replace(/\n$/, '').split('\n');
    return cortar(arquivo.caminho, `--- /dev/null\n+++ b/${arquivo.caminho}\n@@ -0,0 +1,${linhas.length} @@\n${linhas.map((l) => `+${l}`).join('\n')}`);
  }
  const r = await git(raiz, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', 'HEAD', '--', arquivo.caminho]);
  return cortar(arquivo.caminho, r.codigo === 0 ? r.saida : '');
}

function extensao(nome: string): (typeof EXTENSOES_PROVA)[number] | null {
  const ext = nome.split('.').at(-1)?.toLowerCase() ?? '';
  return (EXTENSOES_PROVA as readonly string[]).includes(ext) ? (ext as (typeof EXTENSOES_PROVA)[number]) : null;
}

/** Caminho do print, relativo à raiz: só o nome do arquivo, dentro de `<pasta da tarefa>/provas/`. */
function caminhoDaProva(pastaTarefa: string, arquivo: string): string {
  if (!/^[\w.\- ]+$/.test(arquivo) || arquivo.startsWith('.') || !extensao(arquivo)) {
    throw new BadRequestException({
      mensagem: `Print inválido: ${arquivo}. Use só o nome de um arquivo ${EXTENSOES_PROVA.join(', ')} salvo em ${pastaTarefa}/${PASTA_PROVAS}/.`,
    });
  }
  return `${pastaTarefa}/${PASTA_PROVAS}/${arquivo}`;
}

/** Confere que cada print existe, é um arquivo comum de imagem e não passa do limite. */
export async function validarProvas(raiz: string, pastaTarefa: string, provas: EntradaEntrega['provas']): Promise<void> {
  for (const p of provas) {
    const caminho = caminhoDaProva(pastaTarefa, p.arquivo);
    await verificarSemLinks(raiz, caminho);
    let info;
    try {
      info = await lstat(join(raiz, caminho));
    } catch {
      throw new BadRequestException({ mensagem: `Print não encontrado: ${caminho}. Salve a imagem lá antes de entregar.` });
    }
    if (!info.isFile()) throw new BadRequestException({ mensagem: `${caminho} não é um arquivo.` });
    if (info.size > LIMITE_PROVA_BYTES) throw new BadRequestException({ mensagem: `${caminho} passa de 5 MB.` });
  }
}

export async function lerProva(raiz: string, pastaTarefa: string, arquivo: string): Promise<ImagemProva> {
  const caminho = caminhoDaProva(pastaTarefa, arquivo);
  const conteudo = await ler(raiz, caminho);
  if (!conteudo) throw new BadRequestException({ mensagem: `Print não encontrado: ${caminho}.` });
  if (conteudo.length > LIMITE_PROVA_BYTES) throw new BadRequestException({ mensagem: `${caminho} passa de 5 MB.` });
  return { arquivo, tipo: TIPO_DA_EXTENSAO[extensao(arquivo)!], base64: conteudo.toString('base64') };
}

/** `entrega.md` na pasta da tarefa: o registro legível da entrega, que fica no projeto. */
export function textoDaEntrega(
  codigo: string,
  entrega: EntradaEntrega,
  alterados: { arquivos: ArquivoAlterado[]; semGit: boolean },
  data: string,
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
  else if (alterados.arquivos.length === 0) linhas.push('Nenhum arquivo alterado fora de `.bayeux/`.');
  else for (const a of alterados.arquivos) linhas.push(`- ${a.caminho} (${a.situacao})`);
  linhas.push('');
  if (entrega.provas.length) {
    linhas.push('## Prints', '');
    for (const p of entrega.provas) linhas.push(`- ${PASTA_PROVAS}/${p.arquivo}${p.legenda ? ` — ${p.legenda}` : ''}`);
    linhas.push('');
  }
  linhas.push('_Revise no Bayeux: aprovar põe a tarefa em Pronto; pedir ajustes devolve ao agente._', '');
  return linhas.join('\n');
}
