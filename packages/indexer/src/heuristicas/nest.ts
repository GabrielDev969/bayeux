import { posix } from 'node:path';
import { pastaDe } from '../caminhos.js';
import type { Construtor } from '../construtor.js';
import type { ClasseFato, FatosArquivo } from '../tipos.js';
import type { RotaApi } from './next.js';

const VERBOS: Record<string, string> = {
  Get: 'GET',
  Post: 'POST',
  Put: 'PUT',
  Patch: 'PATCH',
  Delete: 'DELETE',
  Options: 'OPTIONS',
  Head: 'HEAD',
  All: 'ANY',
};

const usaNest = (fatos: FatosArquivo): boolean => fatos.imports.some((i) => i.especificador.startsWith('@nestjs/'));

function juntarRota(...partes: (string | undefined)[]): string {
  const caminho = partes
    .filter((p): p is string => !!p)
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
  return posix.normalize(`/${caminho}`);
}

export interface ModuloNest {
  id: string;
  classe: ClasseFato;
  arquivo: string;
}

/**
 * NestJS: `@Module` vira módulo e é dono da pasta dele (e subpastas sem módulo próprio);
 * na pasta raiz do código (`src/` ou a do pacote), o módulo só fica com os arquivos da própria pasta.
 * Cada método HTTP de um `@Controller` vira uma rota de API.
 */
export function aplicarNest(c: Construtor): { rotas: RotaApi[]; modulos: ModuloNest[] } {
  const modulos: ModuloNest[] = [];
  const subarvore = new Map<string, string>();
  const soPasta = new Map<string, string>();

  for (const a of c.codigo) {
    const fatos = c.fatos(a.caminho);
    if (!fatos || !usaNest(fatos)) continue;
    for (const classe of fatos.classes) {
      if (!classe.decorators.some((d) => d.nome === 'Module')) continue;
      const nome = classe.nome.replace(/Module$/, '') || classe.nome;
      const no = c.criarNo('modulo', classe.nome, nome);
      modulos.push({ id: no.id, classe, arquivo: a.caminho });
      const pasta = pastaDe(a.caminho);
      const pacote = c.pastaPacoteDe(a.caminho);
      const raizDoCodigo = pasta === pacote || pasta === (pacote === '' ? 'src' : `${pacote}/src`);
      const mapa = raizDoCodigo ? soPasta : subarvore;
      if (!mapa.has(pasta)) mapa.set(pasta, no.id);
    }
  }

  // Dono de cada arquivo: o módulo da pasta mais próxima.
  if (modulos.length > 0) {
    for (const a of c.codigo) {
      if (c.temDono(a.caminho)) continue;
      const propria = pastaDe(a.caminho);
      let dono = soPasta.get(propria);
      for (let pasta = propria; !dono; pasta = pastaDe(pasta)) {
        dono = subarvore.get(pasta);
        if (pasta === '') break;
      }
      if (dono) c.adicionarDono(a.caminho, dono);
    }
  }

  // Prefixo global por pacote (`app.setGlobalPrefix('api')`).
  const prefixos = new Map<string, string>();
  for (const a of c.codigo) {
    const prefixo = c.fatos(a.caminho)?.prefixoGlobal;
    if (prefixo !== undefined) prefixos.set(c.pastaPacoteDe(a.caminho), prefixo);
  }

  const rotas: RotaApi[] = [];
  for (const a of c.codigo) {
    const fatos = c.fatos(a.caminho);
    if (!fatos || !usaNest(fatos)) continue;
    for (const classe of fatos.classes) {
      const controller = classe.decorators.find((d) => d.nome === 'Controller');
      if (!controller) continue;
      const prefixo = controller.textos.find((t) => !t.startsWith('#')) ?? controller.listas.path?.[0];
      for (const metodo of classe.metodos) {
        const verbo = metodo.decorators.find((d) => VERBOS[d.nome]);
        if (!verbo) continue;
        const http = VERBOS[verbo.nome]!;
        const global = prefixos.get(c.pastaPacoteDe(a.caminho));
        const rota = juntarRota(global, prefixo, verbo.textos.find((t) => !t.startsWith('#')));
        const no = c.criarNo('rota-api', `${http} ${rota}`);
        c.adicionarEscopo(a.caminho, no.id, metodo.linhas);
        no.simbolos.push({ nome: `${classe.nome}.${metodo.nome}`, tipo: 'metodo', arquivo: a.caminho, linhas: metodo.linhas });
        rotas.push({ id: no.id, metodo: http, caminho: rota, prefixo: global ? juntarRota(global) : undefined, pacote: c.pastaPacoteDe(a.caminho) });
        for (const dono of c.donos.get(a.caminho) ?? []) {
          if (c.nos.get(dono)?.tipo === 'modulo') c.ligar(no.id, dono, 'pertence-a', a.caminho, verbo.linha);
        }
      }
    }
  }
  return { rotas, modulos };
}
