import type { ArquivoItem, CriacaoDocs, Encaixe, EtapaCriacao } from '@bayeux/core';
import type { Linguagem } from '@/instrucoes/modelos';

/** Textos e cálculos da aba Docs da biblioteca (v0.8). Sem React, para testar à parte. */

export const ROTULO_ETAPA: Record<EtapaCriacao, string> = {
  coletando: 'Lendo a documentação',
  gerando: 'Escrevendo o pacote',
  previa: 'Pronto para revisar',
  ajustando: 'Ajustando',
  salvo: 'Salvo',
  erro: 'Falhou',
  cancelado: 'Descartado',
};

export const ROTULO_ENCAIXE: Record<Encaixe, string> = {
  exata: 'versão exata',
  compativel: 'versão compatível',
  nenhum: 'nenhum pacote serve',
};

/** A criação ainda está trabalhando (não dá para editar nem salvar). */
export const emAndamento = (c: Pick<CriacaoDocs, 'etapa'>): boolean => c.etapa === 'coletando' || c.etapa === 'gerando' || c.etapa === 'ajustando';

/** Fração concluída (0 a 1) para a barra de progresso; `null` enquanto ainda coleta (sem total conhecido). */
export function progresso(c: Pick<CriacaoDocs, 'etapa' | 'feitos' | 'total'>): number | null {
  if (c.etapa === 'previa' || c.etapa === 'salvo') return 1;
  if (c.etapa !== 'gerando' || c.total === 0) return null;
  return Math.min(1, c.feitos / c.total);
}

/** Faixa padrão como o daemon calcula (`17` → `>=17.0.0 <18.0.0`), para mostrar no formulário. */
export function faixaSugerida(versao: string): string {
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(versao.trim());
  if (!m) return '';
  const [maior, menor, correcao] = [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
  return maior > 0 ? `>=${maior}.${menor}.${correcao} <${maior + 1}.0.0` : `>=0.${menor}.${correcao} <0.${menor + 1}.0`;
}

/** Id de pacote a partir do nome da lib: `@nestjs/core` → `nestjs-core`, `Stripe` → `stripe`. */
export function idDoPacote(lib: string): string {
  return lib
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

/** Versão do pacote a partir da versão do projeto: a maior (`17.4.0` → `17`; `0.4.2` → `0.4`). */
export function versaoDoPacote(versaoProjeto: string | null): string {
  const m = /^(\d+)\.(\d+)/.exec(versaoProjeto ?? '');
  if (!m) return '';
  return m[1] === '0' ? `0.${m[2]}` : m[1]!;
}

/** "stripe, @stripe/stripe-js" → ["stripe", "@stripe/stripe-js"]. */
export function lerDependencias(texto: string): string[] {
  return [...new Set(texto.split(/[,\s]+/).map((t) => t.trim()).filter(Boolean))];
}

export type GrupoArquivoPacote = 'geral' | 'topicos' | 'exemplos';

export const ROTULO_GRUPO_PACOTE: Record<GrupoArquivoPacote, string> = { geral: 'Geral', topicos: 'Tópicos', exemplos: 'Exemplos' };

const ORDEM_GERAL = ['resumo.md', 'mudancas.md', 'armadilhas.md'];

/** Arquivos do pacote por grupo, na ordem do formato (resumo, mudanças, armadilhas; tópicos; exemplos). */
export function agruparArquivosPacote<T extends Pick<ArquivoItem, 'caminho'>>(arquivos: T[]): [GrupoArquivoPacote, T[]][] {
  const geral = arquivos.filter((a) => !a.caminho.includes('/')).sort((a, b) => ORDEM_GERAL.indexOf(a.caminho) - ORDEM_GERAL.indexOf(b.caminho));
  const topicos = arquivos.filter((a) => a.caminho.startsWith('topicos/')).sort((a, b) => a.caminho.localeCompare(b.caminho));
  const exemplos = arquivos.filter((a) => a.caminho.startsWith('exemplos/')).sort((a, b) => a.caminho.localeCompare(b.caminho));
  return (
    [
      ['geral', geral],
      ['topicos', topicos],
      ['exemplos', exemplos],
    ] as [GrupoArquivoPacote, T[]][]
  ).filter(([, lista]) => lista.length > 0);
}

/** Nome curto na lista de arquivos do pacote. */
export function nomeArquivoPacote(caminho: string): string {
  return caminho.replace(/^(topicos|exemplos)\//, '');
}

/** Linguagem do editor pelo arquivo (Markdown, JSON e YAML têm destaque; o resto vai como texto). */
export function linguagemArquivoPacote(caminho: string): Linguagem {
  if (caminho.endsWith('.md')) return 'markdown';
  if (caminho.endsWith('.json')) return 'json';
  if (/\.ya?ml$/.test(caminho)) return 'yaml';
  return 'texto';
}

/** Os caminhos aceitos para um arquivo novo na prévia (o daemon valida de novo). */
export function caminhoNovoValido(caminho: string): boolean {
  return /^(resumo|mudancas|armadilhas)\.md$/.test(caminho) || /^topicos\/[a-z0-9][a-z0-9-]*\.md$/.test(caminho) || /^exemplos\/[\w.-]+\.[a-z0-9]+$/i.test(caminho);
}

/** "há 3 min" para o progresso e as listas. */
export function haQuanto(iso: string, agora = Date.now()): string {
  const s = Math.max(0, Math.round((agora - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400) return `há ${Math.round(s / 3600)} h`;
  return `há ${Math.round(s / 86400)} d`;
}
