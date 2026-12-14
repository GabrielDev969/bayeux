import { ARQUIVO_DA_ETAPA, ARQUIVO_PEDIDO, ETAPAS_BASE, PASTA_BAYEUX } from '@bayeux/core';
import { slug } from '@bayeux/indexer';
import { gravar, ler } from '../comum/arquivos';

export const PASTA_TAREFAS = `${PASTA_BAYEUX}/tarefas`;
export const PASTA_PROMPTS = `${PASTA_BAYEUX}/prompts`;
const TAMANHO_SLUG = 48;

/** `.bayeux/tarefas/T-012-total-do-carrinho` (só o código se o título não render slug). */
export function pastaDaTarefa(codigo: string, titulo: string): string {
  const s = slug(titulo).slice(0, TAMANHO_SLUG).replace(/-+$/, '');
  return `${PASTA_TAREFAS}/${s ? `${codigo}-${s}` : codigo}`;
}

/**
 * Cria a pasta de entregáveis: `pedido.md` com o prompt e os entregáveis das etapas vazios.
 * Não sobrescreve entregáveis que já existam (a pasta pode ter vindo do git).
 */
export async function criarEntregaveis(raiz: string, pasta: string, prompt: string): Promise<string[]> {
  const criados = [`${pasta}/${ARQUIVO_PEDIDO}`];
  await gravar(raiz, criados[0]!, prompt);
  for (const etapa of ETAPAS_BASE) {
    const caminho = `${pasta}/${ARQUIVO_DA_ETAPA[etapa]}`;
    if ((await ler(raiz, caminho)) !== null) continue;
    await gravar(raiz, caminho, '');
    criados.push(caminho);
  }
  return criados;
}

export function gravarPedido(raiz: string, pasta: string, prompt: string): Promise<void> {
  return gravar(raiz, `${pasta}/${ARQUIVO_PEDIDO}`, prompt);
}

function doisDigitos(n: number): string {
  return String(n).padStart(2, '0');
}

/** `AAAAMMDD-HHmmss` na hora local. */
export function carimbo(data: Date): string {
  return (
    `${data.getFullYear()}${doisDigitos(data.getMonth() + 1)}${doisDigitos(data.getDate())}-` +
    `${doisDigitos(data.getHours())}${doisDigitos(data.getMinutes())}${doisDigitos(data.getSeconds())}`
  );
}

/** Guarda uma versão do prompt no histórico (`.bayeux/prompts/T-012-AAAAMMDD-HHmmss.md`). */
export async function registrarPrompt(raiz: string, codigo: string, prompt: string, data = new Date()): Promise<string> {
  const base = `${PASTA_PROMPTS}/${codigo}-${carimbo(data)}`;
  let caminho = `${base}.md`;
  for (let i = 2; (await ler(raiz, caminho)) !== null; i++) caminho = `${base}-${i}.md`;
  await gravar(raiz, caminho, prompt);
  return caminho;
}
