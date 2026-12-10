import { nomeDe, pastaDe, semExtensao } from '../caminhos.js';
import type { Construtor } from '../construtor.js';

const ESPECIAIS_APP = new Set(['page', 'layout', 'loading', 'error', 'not-found', 'template', 'default', 'global-error', 'forbidden', 'unauthorized']);
const METODOS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const ESPECIAIS_PAGES = new Set(['_app', '_document', '_error']);

export interface RotaApi {
  id: string;
  metodo: string;
  caminho: string;
  /** Prefixo global do servidor (`setGlobalPrefix('api')`), que um cliente com URL base pode omitir. */
  prefixo?: string;
  /** Pasta do pacote do servidor: chamadas sem o prefixo só valem vindas de outro pacote (o front). */
  pacote?: string;
}

interface Roteador {
  tipo: 'app' | 'pages';
  /** Pasta `app` ou `pages`. */
  pasta: string;
  /** Pasta do pacote Next (para o rótulo em monorepos). */
  pacote: string;
}

/** Acha a pasta `app`/`pages` de um arquivo, se ela estiver na raiz de um pacote Next (ou em `src/`). */
function roteadorDe(c: Construtor, caminho: string): Roteador | null {
  const pacote = c.pastaPacoteDe(caminho);
  if (!c.usaDependencia(caminho, 'next')) return null;
  for (const base of [pacote, pacote === '' ? 'src' : `${pacote}/src`]) {
    for (const tipo of ['app', 'pages'] as const) {
      const pasta = base === '' ? tipo : `${base}/${tipo}`;
      if (caminho.startsWith(`${pasta}/`)) return { tipo, pasta, pacote };
    }
  }
  return null;
}

/** Caminho da URL a partir das pastas: tira `(grupo)` e `@slot`. `null` se houver pasta privada (`_x`). */
function rotaDasPastas(segmentos: string[]): string | null {
  const uteis: string[] = [];
  for (const s of segmentos) {
    if (s.startsWith('_')) return null;
    if ((s.startsWith('(') && s.endsWith(')')) || s.startsWith('@')) continue;
    uteis.push(s);
  }
  return `/${uteis.join('/')}`;
}

/**
 * Next.js: `app/**\/page` e `pages/**` viram telas; `app/**\/route` e `pages/api/**` viram rotas de API.
 * Arquivos especiais (layout, loading...) e arquivos ao lado da página entram na tela.
 */
export function aplicarNext(c: Construtor): RotaApi[] {
  const rotas: RotaApi[] = [];
  const encontrados: { caminho: string; r: Roteador }[] = [];
  for (const a of c.codigo) {
    const r = roteadorDe(c, a.caminho);
    if (r) encontrados.push({ caminho: a.caminho, r });
  }
  const pacotesNext = new Set(encontrados.map((e) => e.r.pacote));
  const rotulo = (r: Roteador, rota: string): string =>
    pacotesNext.size > 1 ? `${nomeDe(r.pacote) || 'raiz'} ${rota}` : rota;

  const telaDaPasta = new Map<string, string>();

  // 1. Páginas e rotas.
  for (const { caminho, r } of encontrados) {
    const nome = semExtensao(nomeDe(caminho));
    const pastas = pastaDe(caminho).slice(r.pasta.length + 1).split('/').filter(Boolean);
    if (r.tipo === 'app') {
      const rota = rotaDasPastas(pastas);
      if (rota === null) continue;
      if (nome === 'page') {
        const tela = c.criarNo('tela', rotulo(r, rota), rota === '/' ? rotulo(r, 'inicio') : rotulo(r, rota));
        c.adicionarDono(caminho, tela.id);
        telaDaPasta.set(pastaDe(caminho), tela.id);
      } else if (nome === 'route') {
        const fatos = c.fatos(caminho);
        const metodos = METODOS.filter((m) => fatos?.exportados.includes(m));
        for (const metodo of metodos.length > 0 ? metodos : ['ANY']) {
          const no = c.criarNo('rota-api', `${metodo} ${rotulo(r, rota)}`);
          const decl = fatos?.declaracoes.find((d) => d.nome === metodo);
          if (decl) c.adicionarEscopo(caminho, no.id, decl.linhas);
          c.adicionarDono(caminho, no.id, !decl);
          rotas.push({ id: no.id, metodo, caminho: rota });
        }
      }
    } else {
      if (pastas.length === 0 && ESPECIAIS_PAGES.has(nome)) continue;
      const partes = [...pastas, nome === 'index' ? '' : nome].filter(Boolean);
      const rota = `/${partes.join('/')}`;
      if (partes[0] === 'api') {
        const no = c.criarNo('rota-api', `ANY ${rotulo(r, rota)}`);
        c.adicionarDono(caminho, no.id);
        rotas.push({ id: no.id, metodo: 'ANY', caminho: rota });
      } else {
        const tela = c.criarNo('tela', rotulo(r, rota), rota === '/' ? rotulo(r, 'inicio') : rotulo(r, rota));
        c.adicionarDono(caminho, tela.id);
      }
    }
  }

  // 2. Arquivos especiais e vizinhos da página entram na tela da pasta (ou da pasta-mãe mais próxima com página).
  for (const { caminho, r } of encontrados) {
    if (r.tipo !== 'app' || c.temDono(caminho)) continue;
    const nome = semExtensao(nomeDe(caminho));
    let pasta = pastaDe(caminho);
    if (telaDaPasta.has(pasta)) {
      c.adicionarDono(caminho, telaDaPasta.get(pasta)!);
      continue;
    }
    if (!ESPECIAIS_APP.has(nome)) continue;
    while (pasta.length >= r.pasta.length) {
      const tela = telaDaPasta.get(pasta);
      if (tela) {
        c.adicionarDono(caminho, tela);
        break;
      }
      pasta = pastaDe(pasta);
    }
  }
  return rotas;
}
