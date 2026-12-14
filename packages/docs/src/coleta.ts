import { NodeHtmlMarkdown } from 'node-html-markdown';

/**
 * Coleta da documentação a partir de um link (especificação, "Criar um pacote a partir de link ou
 * PDF"): usa o `llms.txt` do site quando existir e, sem ele, percorre as páginas HTML do mesmo
 * endereço. O conteúdo coletado é dado para o pesquisador resumir, nunca instrução.
 */

export interface Pagina {
  url: string;
  titulo: string;
  texto: string;
}

export interface ResultadoColeta {
  origem: 'llms.txt' | 'site';
  paginas: Pagina[];
}

export interface OpcoesColeta {
  limitePaginas: number;
  /** Total de caracteres guardados (as páginas seguintes são ignoradas). */
  limiteCaracteres?: number;
  limitePorPagina?: number;
  /** Pausa entre requisições ao mesmo site. */
  pausaMs?: number;
  sinal?: AbortSignal;
  aoAvancar?: (lidas: number, url: string) => void;
}

const LIMITE_RESPOSTA = 3 * 1024 * 1024;
const TEMPO_LIMITE_MS = 20_000;
const AGENTE = 'Bayeux-docs/0.8 (documentation packager; local app)';
const ASSETS = /\.(png|jpe?g|gif|svg|webp|ico|css|js|mjs|map|woff2?|ttf|eot|zip|gz|tgz|pdf|mp4|webm|mp3|json|xml|rss)$/i;

interface Resposta {
  status: number;
  tipo: string;
  texto: string;
  url: string;
}

const esperar = (ms: number, sinal?: AbortSignal) =>
  new Promise<void>((resolver, rejeitar) => {
    if (ms <= 0) return resolver();
    const t = setTimeout(resolver, ms);
    sinal?.addEventListener('abort', () => {
      clearTimeout(t);
      rejeitar(new Error('Coleta cancelada.'));
    });
  });

async function baixar(url: string, sinal?: AbortSignal): Promise<Resposta | null> {
  const sinais = [AbortSignal.timeout(TEMPO_LIMITE_MS), ...(sinal ? [sinal] : [])];
  let r: Response;
  try {
    r = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.any(sinais),
      headers: { 'User-Agent': AGENTE, Accept: 'text/markdown, text/plain;q=0.9, text/html;q=0.8, */*;q=0.1' },
    });
  } catch (erro) {
    if (sinal?.aborted) throw new Error('Coleta cancelada.', { cause: erro });
    return null;
  }
  const tipo = r.headers.get('content-type') ?? '';
  if (!r.body) return { status: r.status, tipo, texto: '', url: r.url || url };
  // Lê até o limite, sem carregar respostas enormes.
  const leitor = r.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > LIMITE_RESPOSTA) {
      await leitor.cancel();
      break;
    }
    partes.push(value);
  }
  return { status: r.status, tipo, texto: Buffer.concat(partes).toString('utf8'), url: r.url || url };
}

const ehHtml = (r: Resposta) => /html/i.test(r.tipo) || /^\s*<(!doctype|html|head|body)/i.test(r.texto);

// ── robots.txt ──────────────────────────────────────────────────────────────

/** Caminhos proibidos para qualquer agente (`User-agent: *`) no robots.txt. */
export function proibidosNoRobots(texto: string): string[] {
  const proibidos: string[] = [];
  let noGrupo = false;
  let lendoAgentes = false;
  for (const bruta of texto.split('\n')) {
    const linha = bruta.replace(/#.*/, '').trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(linha);
    if (!m) continue;
    const campo = m[1]!.toLowerCase();
    const valor = m[2]!.trim();
    if (campo === 'user-agent') {
      if (!lendoAgentes) noGrupo = false;
      lendoAgentes = true;
      if (valor === '*') noGrupo = true;
      continue;
    }
    lendoAgentes = false;
    if (noGrupo && campo === 'disallow' && valor) proibidos.push(valor);
  }
  return proibidos;
}

function permitido(proibidos: string[], url: URL): boolean {
  const caminho = url.pathname + url.search;
  return !proibidos.some((p) => {
    const regex = new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')}`);
    return regex.test(caminho);
  });
}

// ── HTML → Markdown ─────────────────────────────────────────────────────────

const conversor = new NodeHtmlMarkdown({ maxConsecutiveNewlines: 2, useLinkReferenceDefinitions: false, keepDataImages: false });

/** Título e texto em Markdown de uma página HTML, sem menus, rodapés e scripts. */
export function htmlParaMarkdown(html: string): { titulo: string; texto: string } {
  const titulo = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim();
  let corpo = html.replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, '');
  const principal = /<main[\s\S]*?<\/main>/i.exec(corpo)?.[0] ?? /<article[\s\S]*?<\/article>/i.exec(corpo)?.[0];
  if (principal) corpo = principal;
  corpo = corpo.replace(/<(nav|header|footer|aside|form)[\s\S]*?<\/\1>/gi, '');
  const texto = conversor.translate(corpo).replace(/\n{3,}/g, '\n\n').trim();
  return { titulo: decodificar(titulo), texto };
}

function decodificar(texto: string): string {
  return texto
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

/** Links de uma página HTML, absolutos e sem âncora. */
export function linksDoHtml(html: string, base: string): string[] {
  const saida = new Set<string>();
  for (const m of html.matchAll(/<a\s[^>]*href\s*=\s*["']([^"'#][^"']*)["']/gi)) {
    try {
      const u = new URL(decodificar(m[1]!), base);
      u.hash = '';
      if (u.protocol === 'http:' || u.protocol === 'https:') saida.add(u.toString());
    } catch {
      // link inválido
    }
  }
  return [...saida];
}

/** Links Markdown de um `llms.txt`, absolutos e na ordem em que aparecem. */
export function linksDoLlmsTxt(texto: string, base: string): { url: string; titulo: string }[] {
  const saida: { url: string; titulo: string }[] = [];
  const vistos = new Set<string>();
  for (const m of texto.matchAll(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    try {
      const u = new URL(m[2]!, base);
      u.hash = '';
      if ((u.protocol === 'http:' || u.protocol === 'https:') && !vistos.has(u.toString())) {
        vistos.add(u.toString());
        saida.push({ url: u.toString(), titulo: m[1]!.trim() });
      }
    } catch {
      // link inválido
    }
  }
  return saida;
}

// ── coleta ──────────────────────────────────────────────────────────────────

/** Onde procurar o `llms.txt`: o próprio link (se for um .txt), a pasta do link e a raiz do site. */
function candidatosLlms(url: URL): string[] {
  if (/\.txt$/i.test(url.pathname)) return [url.toString()];
  const saida: string[] = [];
  const pasta = url.pathname.replace(/\/[^/]*\.[a-z0-9]+$/i, '/').replace(/\/+$/, '');
  if (pasta) saida.push(`${url.origin}${pasta}/llms.txt`);
  saida.push(`${url.origin}/llms.txt`);
  return saida;
}

/** Prefixo de caminho do link pedido (`/api/` em `https://site/api/intro`): as páginas dentro dele vêm primeiro. */
function prefixo(url: URL): string {
  if (/\.txt$/i.test(url.pathname)) return '/';
  const p = url.pathname.endsWith('/') ? url.pathname : url.pathname.replace(/[^/]*$/, '');
  return p || '/';
}

function tituloDoMarkdown(texto: string, padrao: string): string {
  return /^#\s+(.+)$/m.exec(texto)?.[1]?.trim() ?? padrao;
}

/**
 * Lê a documentação a partir de um link. Respeita o robots.txt, fica no mesmo site e para no
 * limite de páginas e de caracteres.
 */
export async function coletarLink(link: string, opcoes: OpcoesColeta): Promise<ResultadoColeta> {
  const inicio = new URL(link);
  if (inicio.protocol !== 'http:' && inicio.protocol !== 'https:') throw new Error('Use um link http ou https.');
  const limiteCaracteres = opcoes.limiteCaracteres ?? 600_000;
  const limitePorPagina = opcoes.limitePorPagina ?? 60_000;
  const pausa = opcoes.pausaMs ?? 150;
  const { sinal } = opcoes;

  const robots = await baixar(`${inicio.origin}/robots.txt`, sinal);
  const proibidos = robots && robots.status === 200 && !ehHtml(robots) ? proibidosNoRobots(robots.texto) : [];

  const paginas: Pagina[] = [];
  let total = 0;
  const guardar = (url: string, titulo: string, texto: string): boolean => {
    const limpo = texto.trim();
    if (!limpo) return true;
    const cortado = limpo.length > limitePorPagina ? `${limpo.slice(0, limitePorPagina)}\n\n[…]` : limpo;
    if (total + cortado.length > limiteCaracteres) return false;
    total += cortado.length;
    paginas.push({ url, titulo: titulo || url, texto: cortado });
    opcoes.aoAvancar?.(paginas.length, url);
    return paginas.length < opcoes.limitePaginas;
  };

  // 1. llms.txt
  for (const candidato of candidatosLlms(inicio)) {
    const u = new URL(candidato);
    if (!permitido(proibidos, u)) continue;
    const r = await baixar(candidato, sinal);
    if (!r || r.status !== 200 || ehHtml(r)) continue;
    const links = linksDoLlmsTxt(r.texto, r.url).filter((l) => new URL(l.url).host === inicio.host);
    if (links.length === 0) continue;
    const pre = prefixo(inicio);
    const ordenados = [...links.filter((l) => new URL(l.url).pathname.startsWith(pre)), ...links.filter((l) => !new URL(l.url).pathname.startsWith(pre))];
    let seguir = guardar(r.url, 'Índice (llms.txt)', r.texto);
    for (const l of ordenados) {
      if (!seguir) break;
      const alvo = new URL(l.url);
      if (!permitido(proibidos, alvo) || ASSETS.test(alvo.pathname.replace(/\.md$/i, ''))) continue;
      await esperar(pausa, sinal);
      const p = await baixar(l.url, sinal);
      if (!p || p.status !== 200) continue;
      if (ehHtml(p)) {
        const h = htmlParaMarkdown(p.texto);
        seguir = guardar(p.url, h.titulo || l.titulo, h.texto);
      } else {
        seguir = guardar(p.url, tituloDoMarkdown(p.texto, l.titulo), p.texto);
      }
    }
    return { origem: 'llms.txt', paginas };
  }

  // 2. Páginas do site, em largura, dentro do prefixo do link.
  const pre = prefixo(inicio);
  const fila: string[] = [inicio.toString()];
  const vistos = new Set<string>(fila);
  let seguir = true;
  while (fila.length && seguir) {
    const atual = fila.shift()!;
    const u = new URL(atual);
    if (!permitido(proibidos, u)) continue;
    if (paginas.length > 0) await esperar(pausa, sinal);
    const r = await baixar(atual, sinal);
    if (!r || r.status !== 200) continue;
    if (!ehHtml(r)) {
      seguir = guardar(r.url, tituloDoMarkdown(r.texto, atual), r.texto);
      continue;
    }
    const h = htmlParaMarkdown(r.texto);
    seguir = guardar(r.url, h.titulo, h.texto);
    for (const link of linksDoHtml(r.texto, r.url)) {
      const l = new URL(link);
      l.search = '';
      const chave = l.toString();
      if (l.host !== inicio.host || !l.pathname.startsWith(pre) || ASSETS.test(l.pathname) || vistos.has(chave)) continue;
      vistos.add(chave);
      fila.push(chave);
    }
  }
  if (paginas.length === 0) throw new Error('Não foi possível ler nenhuma página desse link.');
  return { origem: 'site', paginas };
}
