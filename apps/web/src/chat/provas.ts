/** Conteúdo de texto da prova (base64 do daemon, em UTF-8). */
export function textoDaProva(base64: string): string {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
