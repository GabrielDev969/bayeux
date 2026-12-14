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

/**
 * Agrupa os servidores MCP para a lista: conectores do claude.ai, plugins e os demais, com o rótulo sem
 * o prefixo repetido (`claude.ai Slack` → `Slack`, `plugin:playwright:playwright` → `playwright`).
 */
export function agruparMcps(
  nomes: string[],
): { grupo: string; itens: { nome: string; rotulo: string }[] }[] {
  const grupos = new Map<string, { nome: string; rotulo: string }[]>();
  for (const nome of nomes) {
    let grupo = 'Outros';
    let rotulo = nome;
    if (/^claude\.ai /i.test(nome)) {
      grupo = 'Conectores do claude.ai';
      rotulo = nome.replace(/^claude\.ai /i, '');
    } else if (nome.startsWith('plugin:')) {
      grupo = 'Plugins';
      const partes = nome.split(':').slice(1);
      rotulo = partes[0] === partes[1] || partes.length === 1 ? partes[0]! : partes.join(' · ');
    }
    grupos.set(grupo, [...(grupos.get(grupo) ?? []), { nome, rotulo }]);
  }
  const ordem = ['Outros', 'Plugins', 'Conectores do claude.ai'];
  return [...grupos.entries()]
    .sort((a, b) => ordem.indexOf(a[0]) - ordem.indexOf(b[0]))
    .map(([grupo, itens]) => ({
      grupo,
      itens: itens.sort((x, y) => x.rotulo.localeCompare(y.rotulo)),
    }));
}
