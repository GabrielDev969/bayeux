import type { Construtor } from '../construtor.js';
import type { RotaFato } from '../tipos.js';

const juntar = (base: string, parte: string | null): string => {
  if (parte === null || parte === '') return base;
  if (parte.startsWith('/')) return `/${parte.split('/').filter(Boolean).join('/')}`;
  return `/${[...base.split('/'), ...parte.split('/')].filter(Boolean).join('/')}`;
};

/**
 * React Router 7 (modo framework, roteadores de dados e `<Routes>`): uma tela por rota com caminho completo.
 * O dono é o arquivo do módulo da rota (ou do componente, resolvido pelos imports); layouts e grupos sem
 * caminho não viram tela e entregam o arquivo à primeira tela do grupo. Só lê fatos estáticos do tree-sitter.
 */
export function aplicarReactRouter(c: Construtor): void {
  const telas = new Map<string, string>();

  for (const a of c.codigo) {
    const rotas = c.fatos(a.caminho)?.rotas;
    if (!rotas || rotas.length === 0) continue;
    if (!c.usaDependencia(a.caminho, 'react-router', 'react-router-dom')) continue;
    const fatos = c.fatos(a.caminho)!;

    /** Arquivo dono da rota, ou o trecho do componente declarado no próprio arquivo. */
    const donoDe = (r: RotaFato): { arquivo: string; linhas?: [number, number] } | null => {
      if (r.arquivo) {
        const res = c.resolver.resolver(a.caminho, r.arquivo);
        if (res && 'interno' in res) return { arquivo: res.interno };
      }
      if (!r.componente) return null;
      for (const imp of fatos.imports) {
        if (!imp.nomes.includes(r.componente)) continue;
        const res = c.resolver.resolver(a.caminho, imp.especificador);
        if (res && 'interno' in res) return { arquivo: res.interno };
      }
      const decl = fatos.declaracoes.find((d) => d.nome === r.componente);
      return decl ? { arquivo: a.caminho, linhas: decl.linhas } : null;
    };

    const percorrer = (lista: RotaFato[], base: string): string | null => {
      let primeira: string | null = null;
      for (const r of lista) {
        const caminho = r.indice ? base : juntar(base, r.caminho);
        const dono = donoDe(r);
        const semTela = r.caminho === null && !r.indice;
        if (dono && !semTela) {
          const id = telas.get(caminho) ?? c.criarNo('tela', caminho, caminho === '/' ? 'inicio' : caminho).id;
          telas.set(caminho, id);
          if (dono.linhas) c.adicionarEscopo(dono.arquivo, id, dono.linhas, r.componente ? [r.componente] : []);
          else c.adicionarDono(dono.arquivo, id);
          primeira ??= id;
        }
        const filha = percorrer(r.filhos, caminho);
        primeira ??= filha;
        // Layout sem caminho: o arquivo vira dono do grupo (da primeira tela dele).
        if (dono && semTela && filha && !dono.linhas) c.adicionarDono(dono.arquivo, filha);
      }
      return primeira;
    };
    percorrer(rotas, '/');
  }
}
