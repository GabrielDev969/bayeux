import { PASTA_BAYEUX } from '@bayeux/core';
import { slug } from '@bayeux/indexer';
import { gravar, lerTexto } from '../comum/arquivos';
import { MEMORIAS, memoriaInicial } from '../instrucoes/modelos';

export const PASTA_MEMORIA = `${PASTA_BAYEUX}/memoria`;
const TAMANHO_TITULO = 70;

/** `Decisões` → `decisoes.md`; o assunto vira o nome do arquivo. */
export function arquivoDaMemoria(assunto: string): string | null {
  const nome = slug(assunto).slice(0, 60).replace(/-+$/, '');
  return nome ? `${nome}.md` : null;
}

function titulo(texto: string): string {
  const primeira = texto.trim().split(/(?<=[.!?])\s|\n/)[0]!.replace(/[.!?]+$/, '');
  return primeira.length > TAMANHO_TITULO ? `${primeira.slice(0, TAMANHO_TITULO - 1).trimEnd()}…` : primeira;
}

function cabecalhoNovo(arquivo: string, assunto: string): string {
  return MEMORIAS[arquivo] ? memoriaInicial(arquivo) : `# ${assunto.trim()}\n\nUma entrada por assunto, a mais nova no topo, sempre com data.\n`;
}

/**
 * Insere a entrada no topo, antes da primeira entrada `### ` fora de bloco de código
 * (como pede a skill `memoria-do-projeto`); sem entradas, vai para o fim.
 */
export function inserirEntrada(conteudo: string, entrada: string): string {
  const linhas = conteudo.split('\n');
  let dentroDeCodigo = false;
  for (let i = 0; i < linhas.length; i++) {
    if (linhas[i]!.startsWith('```')) dentroDeCodigo = !dentroDeCodigo;
    else if (!dentroDeCodigo && linhas[i]!.startsWith('### ')) {
      return [...linhas.slice(0, i), ...entrada.split('\n'), '', ...linhas.slice(i)].join('\n');
    }
  }
  return `${conteudo.replace(/\n*$/, '')}\n\n${entrada}\n`;
}

/** Acrescenta uma entrada datada em `.bayeux/memoria/<assunto>.md` (cria o arquivo se faltar). Devolve o caminho. */
export async function registrarMemoria(
  raiz: string,
  assunto: string,
  texto: string,
  codigoTarefa: string,
  data = new Date(),
): Promise<string> {
  const arquivo = arquivoDaMemoria(assunto);
  if (!arquivo) throw new Error('O assunto precisa ter letras ou números.');
  const caminho = `${PASTA_MEMORIA}/${arquivo}`;
  const atual = (await lerTexto(raiz, caminho)) ?? cabecalhoNovo(arquivo, assunto);
  const dia = data.toISOString().slice(0, 10);
  const entrada = `### ${dia} — ${titulo(texto)}\n\n${texto.trim()}\n\n_Registrado pelo agente na tarefa ${codigoTarefa}._`;
  await gravar(raiz, caminho, inserirEntrada(atual, entrada));
  return caminho;
}
