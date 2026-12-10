import type { Construtor } from '../construtor.js';

/** Chave para casar nomes de entidade: `UserEntity`, `user` e `User` viram `user`. */
export function chaveEntidade(nome: string): string {
  return nome.replace(/Entity$/, '').toLowerCase();
}

/** `@Entity` (TypeORM/MikroORM), `@Schema` (Mongoose) e `model X {}` do Prisma viram entidades. */
export function aplicarEntidades(c: Construtor): Map<string, string> {
  const porChave = new Map<string, string>();
  for (const a of c.codigo) {
    for (const classe of c.fatos(a.caminho)?.classes ?? []) {
      if (!classe.decorators.some((d) => d.nome === 'Entity' || d.nome === 'Schema')) continue;
      const no = c.criarNo('entidade', classe.nome.replace(/Entity$/, '') || classe.nome);
      c.adicionarEscopo(a.caminho, no.id, classe.linhas, [classe.nome]);
      no.simbolos.push({ nome: classe.nome, tipo: 'classe', arquivo: a.caminho, linhas: classe.linhas });
      if (!porChave.has(chaveEntidade(classe.nome))) porChave.set(chaveEntidade(classe.nome), no.id);
    }
  }
  for (const a of c.arquivos) {
    if (a.tipo !== 'prisma') continue;
    for (const modelo of c.cache.get(a.caminho)?.prisma ?? []) {
      const no = c.criarNo('entidade', modelo.nome);
      c.adicionarEscopo(a.caminho, no.id, modelo.linhas);
      if (!porChave.has(chaveEntidade(modelo.nome))) porChave.set(chaveEntidade(modelo.nome), no.id);
    }
  }
  return porChave;
}
