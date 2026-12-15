import { protocol } from 'electron';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

export const ESQUEMA = 'app';
export const ORIGEM_APP = 'app://bayeux';

const TIPOS: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.glb': 'model/gltf-binary',
};

/**
 * Política de conteúdo: só arquivos do próprio app e o daemon local.
 * O Next.js exportado usa scripts inline, por isso `'unsafe-inline'` em script-src.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  // blob: texturas do boneco do Bay (v0.11), lidas do .glb pelo three.js.
  "img-src 'self' data: blob:",
  // 'self' e blob: o modelo 3D do Bay (`/bay/bay.glb`) e as texturas dele são lidos com fetch.
  "connect-src 'self' blob: http://127.0.0.1:* ws://127.0.0.1:*",
  // blob: a voz do Bay (faber, D-020) chega do daemon como WAV e toca num <audio>.
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** Precisa rodar antes de `app.ready`. */
export function registrarEsquema(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: ESQUEMA, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  ]);
}

async function existeArquivo(caminho: string): Promise<boolean> {
  try {
    return (await stat(caminho)).isFile();
  } catch {
    return false;
  }
}

/** Serve o build estático do app web em `app://bayeux/`. */
export function servirApp(pastaWeb: string): void {
  const raiz = normalize(pastaWeb + sep);
  protocol.handle(ESQUEMA, async (req) => {
    const url = new URL(req.url);
    if (url.host !== 'bayeux') return new Response('não encontrado', { status: 404 });

    const relativo = decodeURIComponent(url.pathname);
    let arquivo = normalize(join(raiz, relativo));
    if (!arquivo.startsWith(raiz)) return new Response('proibido', { status: 403 });

    if (relativo.endsWith('/')) arquivo = join(arquivo, 'index.html');
    else if (!extname(arquivo) && (await existeArquivo(join(arquivo, 'index.html')))) arquivo = join(arquivo, 'index.html');

    if (!(await existeArquivo(arquivo))) {
      return new Response(await readFile(join(raiz, '404.html')).catch(() => 'não encontrado'), {
        status: 404,
        headers: { 'Content-Type': TIPOS['.html']!, 'Content-Security-Policy': CSP },
      });
    }
    return new Response(await readFile(arquivo), {
      headers: {
        'Content-Type': TIPOS[extname(arquivo)] ?? 'application/octet-stream',
        'Content-Security-Policy': CSP,
      },
    });
  });
}
