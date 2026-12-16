import type { Aresta, NoIndexado, Simbolo } from '@bayeux/core';
import { createHash } from 'node:crypto';
import { Construtor } from './construtor.js';
import { aplicarConfiguracao } from './heuristicas/config.js';
import { aplicarEntidades, chaveEntidade } from './heuristicas/entidades.js';
import { servicoExterno } from './heuristicas/externos.js';
import { aplicarJobs } from './heuristicas/jobs.js';
import { aplicarModulosDePasta } from './heuristicas/modulos.js';
import { aplicarNest } from './heuristicas/nest.js';
import { aplicarNext, type RotaApi } from './heuristicas/next.js';
import { aplicarReactRouter } from './heuristicas/react-router.js';
import { Resolver } from './resolver.js';
import type { ArquivoVarrido, EntradaCache, PacoteFato, TsconfigFato } from './tipos.js';

export interface GrafoGerado {
  nos: NoIndexado[];
  arestas: Aresta[];
}

const dinamico = (s: string): boolean => s.startsWith(':') || s.startsWith('[');
const catchAll = (s: string): boolean => s.startsWith('[...') || s.startsWith('[[...');

/** Pontos (segmentos literais iguais) se a rota casa com os segmentos da URL, ou `null`. */
function pontuar(segs: string[], partes: string[]): number | null {
  let pontos = 0;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    if (catchAll(s)) return s.startsWith('[[...') || partes.length > i ? pontos : null;
    const p = partes[i];
    if (p === undefined || (!dinamico(s) && !dinamico(p) && s !== p)) return null;
    if (s === p) pontos++;
  }
  return segs.length === partes.length ? pontos : null;
}

/** Casa a URL de um `fetch` com as rotas de API conhecidas; fica com as de mais segmentos literais iguais. */
function casarRotas(rotas: RotaApi[], url: string, metodo: string, pacoteDeQuemChama: string): string[] {
  const partes = url.split(/[?#]/)[0]!.split('/').filter(Boolean);
  let melhores: string[] = [];
  let melhor = -1;
  for (const rota of rotas) {
    if (rota.metodo !== 'ANY' && rota.metodo !== metodo) continue;
    const segs = rota.caminho.split('/').filter(Boolean);
    // Clientes com URL base (`API_URL = 'http://host/api'`) chamam o caminho sem o prefixo global.
    const semPrefixo = rota.prefixo && rota.pacote !== pacoteDeQuemChama ? segs.slice(rota.prefixo.split('/').filter(Boolean).length) : null;
    const pontos = pontuar(segs, partes) ?? (semPrefixo ? pontuar(semPrefixo, partes) : null);
    if (pontos === null) continue;
    if (pontos > melhor) {
      melhor = pontos;
      melhores = [rota.id];
    } else if (pontos === melhor) melhores.push(rota.id);
  }
  return melhores;
}

function simbolosDoArquivo(c: Construtor, caminho: string): Simbolo[] {
  const fatos = c.fatos(caminho);
  if (!fatos) return [];
  return [
    ...fatos.classes.map((k): Simbolo => ({ nome: k.nome, tipo: 'classe', arquivo: caminho, linhas: k.linhas })),
    ...fatos.declaracoes.map((d): Simbolo => ({ nome: d.nome, tipo: d.tipo, arquivo: caminho, linhas: d.linhas })),
  ].sort((a, b) => a.linhas[0] - b.linhas[0]);
}

/** Monta nós e arestas a partir dos fatos de cada arquivo (sem ler o disco). */
export function montarGrafo(arquivos: readonly ArquivoVarrido[], cache: ReadonlyMap<string, EntradaCache>): GrafoGerado {
  const codigo = new Set(arquivos.filter((a) => a.tipo === 'codigo').map((a) => a.caminho));
  const tsconfigs = new Map<string, TsconfigFato>();
  const pacotes = new Map<string, PacoteFato>();
  for (const a of arquivos) {
    const entrada = cache.get(a.caminho);
    if (entrada?.tsconfig) tsconfigs.set(a.caminho, entrada.tsconfig);
    if (entrada?.pacote) pacotes.set(a.caminho, entrada.pacote);
  }
  const c = new Construtor(arquivos, cache, new Resolver(codigo, tsconfigs, pacotes));

  const rotas = aplicarNext(c);
  aplicarReactRouter(c);
  const entidades = aplicarEntidades(c);
  const nest = aplicarNest(c);
  rotas.push(...nest.rotas);
  aplicarJobs(c);
  aplicarConfiguracao(c);
  aplicarModulosDePasta(c);

  // Símbolos dos nós donos de arquivos inteiros.
  for (const a of c.codigo) {
    const simbolos = simbolosDoArquivo(c, a.caminho);
    for (const id of c.donos.get(a.caminho) ?? []) {
      const no = c.nos.get(id)!;
      if (no.tipo !== 'rota-api') no.simbolos.push(...simbolos);
    }
  }

  const importsDeModulo = new Map<string, Set<string>>();
  for (const m of nest.modulos) {
    const lista = m.classe.decorators.find((d) => d.nome === 'Module')?.listas.imports ?? [];
    const atual = importsDeModulo.get(m.arquivo) ?? new Set<string>();
    for (const nome of lista) atual.add(nome);
    importsDeModulo.set(m.arquivo, atual);
  }

  const servicos = new Map<string, string>();
  const servicoDe = (pacote: string, origem: string): string | null => {
    const nome = servicoExterno(pacote);
    if (!nome) return null;
    let id = servicos.get(nome);
    if (!id) {
      const no = c.criarNo('servico-externo', nome);
      id = no.id;
      servicos.set(nome, id);
    }
    // O nó aponta para a linha do package.json que declara o SDK.
    const no = c.nos.get(id)!;
    for (const pasta of new Set([c.pastaPacoteDe(origem), ''])) {
      const linha = c.pacote(pasta)?.linhas?.[pacote];
      const caminho = pasta === '' ? 'package.json' : `${pasta}/package.json`;
      if (linha && !no.arquivos.some((a) => a.caminho === caminho && a.linhas?.[0] === linha)) {
        no.arquivos.push({ caminho, linhas: [linha, linha] });
      }
    }
    return id;
  };

  for (const a of c.codigo) {
    const fatos = c.fatos(a.caminho);
    if (!fatos) continue;
    const donos = c.donos.get(a.caminho) ?? [];
    const jsx = new Set(fatos.jsx.map((j) => j.nome));
    const modulosImportados = importsDeModulo.get(a.caminho);

    for (const imp of [...fatos.imports, ...fatos.reexports]) {
      const r = c.resolver.resolver(a.caminho, imp.especificador);
      if (!r) continue;
      if ('pacote' in r) {
        const servico = servicoDe(r.pacote, a.caminho);
        if (servico) for (const o of donos) c.ligar(o, servico, 'chama', a.caminho, imp.linha);
        continue;
      }
      const escopos = (c.escopos.get(r.interno) ?? []).filter((e) => e.nomes.some((n) => imp.nomes.includes(n)));
      const destinos = escopos.length > 0 ? escopos.map((e) => e.id) : (c.donos.get(r.interno) ?? []);
      const tipo = imp.nomes.some((n) => jsx.has(n))
        ? 'renderiza'
        : modulosImportados && imp.nomes.some((n) => modulosImportados.has(n))
          ? 'depende-de'
          : 'importa';
      for (const o of donos) for (const d of destinos) c.ligar(o, d, tipo, a.caminho, imp.linha);
    }

    for (const ref of fatos.entidades) {
      const entidade = entidades.get(chaveEntidade(ref.nome));
      if (!entidade) continue;
      for (const o of c.nosNaLinha(a.caminho, ref.linha)) c.ligar(o, entidade, 'persiste-em', a.caminho, ref.linha);
    }

    for (const chamada of fatos.chamadasUrl) {
      for (const rota of casarRotas(rotas, chamada.url, chamada.metodo ?? 'GET', c.pastaPacoteDe(a.caminho))) {
        for (const o of c.nosNaLinha(a.caminho, chamada.linha)) c.ligar(o, rota, 'chama', a.caminho, chamada.linha);
      }
    }
  }

  const arestas = c.arestasFinais();
  const saida = new Map<string, Aresta[]>();
  for (const aresta of arestas) {
    const lista = saida.get(aresta.origem) ?? [];
    lista.push(aresta);
    saida.set(aresta.origem, lista);
  }

  const nos: NoIndexado[] = [...c.nos.values()]
    .map((no) => {
      const arquivosNo = [...no.arquivos].sort(
        (a, b) => a.caminho.localeCompare(b.caminho) || (a.linhas?.[0] ?? 0) - (b.linhas?.[0] ?? 0),
      );
      const conteudo = JSON.stringify({
        tipo: no.tipo,
        nome: no.nome,
        arquivos: arquivosNo.map((a) => [a.caminho, a.linhas ?? null, c.hashDoArquivo(a.caminho)]),
        simbolos: no.simbolos,
        saida: saida.get(no.id) ?? [],
      });
      const hash = createHash('sha256').update(conteudo).digest('hex').slice(0, 12);
      return { id: no.id, tipo: no.tipo, nome: no.nome, arquivos: arquivosNo, simbolos: no.simbolos, hash };
    })
    .sort((a, b) => a.id.localeCompare(b.id));

  return { nos, arestas };
}
