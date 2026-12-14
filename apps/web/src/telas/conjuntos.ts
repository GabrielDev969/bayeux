/** Id curto a partir do nome do conjunto, sem repetir os que já existem. */
export function idDoConjunto(nome: string, existentes: string[]): string {
  const base =
    nome
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30) || 'conjunto';
  let id = base;
  for (let i = 2; existentes.includes(id); i++) id = `${base}-${i}`;
  return id;
}
