/** Contraste WCAG 2.x entre duas cores hexadecimais (`#RRGGBB`). */
function luminancia(hex: string): number {
  const limpo = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(limpo)) throw new Error(`Cor inválida: ${hex}`);
  const canais = [0, 2, 4].map((i) => parseInt(limpo.slice(i, i + 2), 16) / 255);
  const [r, g, b] = canais.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function razaoContraste(cor1: string, cor2: string): number {
  const [a, b] = [luminancia(cor1), luminancia(cor2)].sort((x, y) => y - x) as [number, number];
  return (a + 0.05) / (b + 0.05);
}
