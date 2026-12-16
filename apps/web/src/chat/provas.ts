/** Conteúdo de texto da prova (base64 do daemon, em UTF-8). */
export function textoDaProva(base64: string): string {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** `blob:` da prova: a CSP do desktop (`media-src 'self' blob:`) não aceita `data:` em `<video>`. Quem chama revoga. */
export function urlBlobDaProva(base64: string, tipo: string): string {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: tipo }));
}
