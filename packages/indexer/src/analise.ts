import type { Linhas } from '@bayeux/core';
import type { Node } from 'web-tree-sitter';
import { lerRotas } from './rotas.js';
import { linguagemDe, obterParsers } from './parser.js';
import {
  VERSAO_ANALISE,
  type ChamadaUrlFato,
  type ClasseFato,
  type DeclaracaoFato,
  type DecoratorFato,
  type FatosArquivo,
  type ImportFato,
  type MetodoFato,
  type ReferenciaFato,
} from './tipos.js';

const linha = (n: Node): number => n.startPosition.row + 1;
const linhas = (inicio: Node, fim: Node = inicio): Linhas => [inicio.startPosition.row + 1, fim.endPosition.row + 1];

/** Texto de uma string literal (`'x'`, `"x"` ou template sem substituições). */
function textoString(n: Node | null | undefined): string | undefined {
  if (!n) return undefined;
  if (n.type === 'string') return n.namedChildren.map((c) => c.text).join('');
  if (n.type === 'template_string') {
    return n.namedChildren.map((c) => (c.type === 'template_substitution' ? ':p' : c.text)).join('');
  }
  return undefined;
}

function nomeDaFuncaoChamada(chamada: Node): string {
  return chamada.childForFieldName('function')?.text ?? '';
}

function lerDecorator(n: Node): DecoratorFato {
  const expr = n.namedChildren[0];
  const fato: DecoratorFato = { nome: '', linha: linha(n), textos: [], listas: {} };
  if (!expr) return fato;
  if (expr.type !== 'call_expression') {
    fato.nome = expr.text;
    return fato;
  }
  fato.nome = nomeDaFuncaoChamada(expr);
  for (const arg of expr.childForFieldName('arguments')?.namedChildren ?? []) {
    const texto = textoString(arg);
    if (texto !== undefined) fato.textos.push(texto);
    else if (arg.type === 'object') {
      for (const par of arg.namedChildren) {
        if (par.type !== 'pair') continue;
        const chave = par.childForFieldName('key')?.text;
        const valor = par.childForFieldName('value');
        if (!chave || !valor) continue;
        if (valor.type === 'array') {
          fato.listas[chave] = valor.namedChildren.filter((c) => c.type === 'identifier').map((c) => c.text);
        } else {
          const texto = textoString(valor);
          if (texto !== undefined) fato.listas[chave] = [texto];
        }
      }
    } else if (arg.type === 'identifier') {
      fato.textos.push(`#${arg.text}`);
    }
  }
  return fato;
}

function lerClasse(classe: Node, decoradores: Node[], exportada: boolean, inicio: Node): ClasseFato | null {
  const nome = classe.childForFieldName('name')?.text;
  if (!nome) return null;
  const metodos: MetodoFato[] = [];
  let pendentes: Node[] = [];
  for (const membro of classe.childForFieldName('body')?.namedChildren ?? []) {
    if (membro.type === 'decorator') {
      pendentes.push(membro);
      continue;
    }
    if (membro.type === 'method_definition') {
      const nomeMetodo = membro.childForFieldName('name')?.text;
      const proprios = [...pendentes, ...membro.namedChildren.filter((c) => c.type === 'decorator')];
      if (nomeMetodo) {
        metodos.push({
          nome: nomeMetodo,
          linhas: linhas(proprios[0] ?? membro, membro),
          decorators: proprios.map(lerDecorator),
        });
      }
    }
    pendentes = [];
  }
  const todos = [...decoradores, ...classe.namedChildren.filter((c) => c.type === 'decorator')];
  return { nome, linhas: linhas(inicio, classe), exportada, decorators: todos.map(lerDecorator), metodos };
}

/** Nome em PascalCase (não `GET` nem `API_URL`). */
const pascal = (nome: string): boolean => /^[A-Z]/.test(nome) && /[a-z]/.test(nome);
const ehComponente = (nome: string, caminho: string): boolean => pascal(nome) && /\.[jt]sx$/.test(caminho);

function lerDeclaracoes(n: Node, exportada: boolean, inicio: Node, caminho: string, fatos: FatosArquivo): void {
  switch (n.type) {
    case 'function_declaration':
    case 'generator_function_declaration': {
      const nome = n.childForFieldName('name')?.text;
      if (!nome) return;
      fatos.declaracoes.push({
        nome,
        tipo: ehComponente(nome, caminho) ? 'componente' : 'funcao',
        linhas: linhas(inicio, n),
        exportada,
      });
      if (exportada) fatos.exportados.push(nome);
      return;
    }
    case 'class_declaration':
    case 'abstract_class_declaration': {
      const classe = lerClasse(n, inicio === n ? [] : inicio.namedChildren.filter((c) => c.type === 'decorator'), exportada, inicio);
      if (!classe) return;
      fatos.classes.push(classe);
      if (exportada) fatos.exportados.push(classe.nome);
      return;
    }
    case 'lexical_declaration':
    case 'variable_declaration': {
      for (const decl of n.namedChildren) {
        if (decl.type !== 'variable_declarator') continue;
        const nome = decl.childForFieldName('name');
        if (nome?.type !== 'identifier') continue;
        const valor = decl.childForFieldName('value');
        const funcional =
          valor?.type === 'arrow_function' ||
          valor?.type === 'function_expression' ||
          (valor?.type === 'call_expression' && /^(React\.)?(memo|forwardRef)$/.test(nomeDaFuncaoChamada(valor)));
        const tipo: DeclaracaoFato['tipo'] = funcional
          ? ehComponente(nome.text, caminho)
            ? 'componente'
            : 'funcao'
          : 'variavel';
        if (tipo !== 'variavel' || exportada) {
          fatos.declaracoes.push({ nome: nome.text, tipo, linhas: linhas(inicio, n), exportada });
        }
        if (exportada) fatos.exportados.push(nome.text);
      }
      return;
    }
    case 'interface_declaration':
    case 'type_alias_declaration':
    case 'enum_declaration': {
      const nome = n.childForFieldName('name')?.text;
      if (!nome || !exportada) return;
      const tipo = n.type === 'interface_declaration' ? 'interface' : n.type === 'enum_declaration' ? 'enum' : 'tipo';
      fatos.declaracoes.push({ nome, tipo, linhas: linhas(inicio, n), exportada });
      fatos.exportados.push(nome);
      return;
    }
  }
}

function lerImport(n: Node): ImportFato | null {
  const especificador = textoString(n.childForFieldName('source'));
  if (!especificador) return null;
  const nomes: string[] = [];
  const clausula = n.namedChildren.find((c) => c.type === 'import_clause');
  for (const parte of clausula?.namedChildren ?? []) {
    if (parte.type === 'identifier') nomes.push(parte.text);
    else if (parte.type === 'namespace_import') {
      const id = parte.namedChildren.find((c) => c.type === 'identifier');
      if (id) nomes.push(id.text);
    } else if (parte.type === 'named_imports') {
      for (const spec of parte.namedChildren) {
        if (spec.type !== 'import_specifier') continue;
        const local = spec.childForFieldName('alias') ?? spec.childForFieldName('name');
        if (local) nomes.push(local.text);
      }
    }
  }
  const soTipo = n.children.some((c) => c.type === 'type');
  return { especificador, nomes, linha: linha(n), soTipo };
}

const METODOS_HTTP = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
const OPERACOES_PRISMA = new Set([
  'findMany',
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
  'count',
  'aggregate',
  'groupBy',
]);
const REPOSITORIOS = new Set(['Repository', 'EntityRepository', 'MongoRepository', 'TreeRepository']);

/** Método HTTP de `fetch(url, { method: 'POST' })`. */
function metodoDoFetch(opcoes: Node | undefined): string | undefined {
  if (opcoes?.type !== 'object') return undefined;
  for (const par of opcoes.namedChildren) {
    if (par.type === 'pair' && par.childForFieldName('key')?.text === 'method') {
      return textoString(par.childForFieldName('value'))?.toUpperCase();
    }
  }
  return undefined;
}

/**
 * Funções que parecem clientes HTTP do próprio projeto: `apiRequest('/x')`, `apiFetch`, `http.request`,
 * `query('/x')`. Só contam com o primeiro argumento literal começando com `/`.
 */
const CLIENTE_HTTP = /api|fetch|request|http|query|mutate|client/i;

/** Método de um objeto de opções `{ method: 'POST' }` em qualquer argumento. */
function metodoNasOpcoes(args: Node[]): string | undefined {
  for (const arg of args.slice(1)) {
    const metodo = metodoDoFetch(arg);
    if (metodo) return metodo;
  }
  return undefined;
}

function lerChamadas(raiz: Node, fatos: FatosArquivo): void {
  for (const chamada of raiz.descendantsOfType('call_expression')) {
    const funcao = chamada.childForFieldName('function');
    const args = chamada.childForFieldName('arguments')?.namedChildren ?? [];
    if (!funcao) continue;
    const nome = funcao.text;

    // require('x') e import('x')
    if (nome === 'require' || funcao.type === 'import') {
      const especificador = textoString(args[0]);
      if (especificador) fatos.imports.push({ especificador, nomes: [], linha: linha(chamada), soTipo: false });
      continue;
    }

    // fetch('/api/x'), $fetch, ofetch, axios('/x'), axios.get('/x'), ky.post('/x'), api.get('/x')
    let url: ChamadaUrlFato | null = null;
    if (/^(fetch|\$fetch|ofetch|axios|ky)$/.test(nome)) {
      const texto = textoString(args[0]);
      if (texto?.startsWith('/')) url = { url: texto, metodo: metodoDoFetch(args[1]), linha: linha(chamada) };
    } else if (funcao.type === 'member_expression') {
      const prop = funcao.childForFieldName('property')?.text ?? '';
      const texto = textoString(args[0]);
      if (METODOS_HTTP.has(prop) && texto?.startsWith('/')) {
        url = { url: texto, metodo: prop.toUpperCase(), linha: linha(chamada) };
      } else if (CLIENTE_HTTP.test(prop) && texto?.startsWith('/')) {
        url = { url: texto, metodo: metodoNasOpcoes(args), linha: linha(chamada) };
      }
      if (prop === 'setGlobalPrefix' && texto !== undefined) fatos.prefixoGlobal = texto;
      // prisma.usuario.findMany()
      if (OPERACOES_PRISMA.has(prop)) {
        const objeto = funcao.childForFieldName('object');
        if (objeto?.type === 'member_expression') {
          const cliente = objeto.childForFieldName('object')?.text ?? '';
          const modelo = objeto.childForFieldName('property')?.text;
          if (modelo && /prisma|db$/i.test(cliente)) fatos.entidades.push({ nome: modelo, linha: linha(chamada) });
        }
      }
    }
    // apiRequest('/tarefas', schema, { method: 'POST' }): wrapper do próprio projeto
    if (!url && funcao.type === 'identifier' && CLIENTE_HTTP.test(nome)) {
      const texto = textoString(args[0]);
      if (texto?.startsWith('/')) url = { url: texto, metodo: metodoNasOpcoes(args), linha: linha(chamada) };
    }
    if (url) fatos.chamadasUrl.push(url);
  }

  for (const generico of raiz.descendantsOfType('generic_type')) {
    const nome = generico.childForFieldName('name')?.text ?? generico.namedChildren[0]?.text;
    if (!nome || !REPOSITORIOS.has(nome)) continue;
    const arg = generico.namedChildren.find((c) => c.type === 'type_arguments')?.namedChildren[0];
    if (arg) fatos.entidades.push({ nome: arg.text, linha: linha(generico) });
  }

  for (const decorator of raiz.descendantsOfType('decorator')) {
    const d = lerDecorator(decorator);
    if (d.nome === 'InjectRepository' || d.nome === 'InjectModel') {
      const alvo = d.textos.find((t) => t.startsWith('#'));
      if (alvo) fatos.entidades.push({ nome: alvo.slice(1), linha: d.linha });
    }
  }

  for (const novo of raiz.descendantsOfType('new_expression')) {
    if (novo.childForFieldName('constructor')?.text !== 'Worker') continue;
    const fila = textoString(novo.childForFieldName('arguments')?.namedChildren[0]);
    fatos.workers.push({ nome: fila ?? 'worker', linha: linha(novo), ate: novo.endPosition.row + 1 });
  }

  const jsx = new Map<string, ReferenciaFato>();
  for (const el of raiz.descendantsOfType(['jsx_opening_element', 'jsx_self_closing_element'])) {
    const nome = el.childForFieldName('name')?.text ?? el.namedChildren[0]?.text;
    if (!nome) continue;
    const base = nome.split('.')[0] ?? nome;
    if (!/^[A-Z]/.test(base) || jsx.has(base)) continue;
    jsx.set(base, { nome: base, linha: linha(el) });
  }
  fatos.jsx = [...jsx.values()];

  // Em .js/.ts, uma função em PascalCase num arquivo com JSX também é componente.
  if (raiz.descendantsOfType(['jsx_element', 'jsx_self_closing_element']).length > 0) {
    for (const d of fatos.declaracoes) if (d.tipo === 'funcao' && pascal(d.nome)) d.tipo = 'componente';
  }
}

/** Extrai os fatos de um arquivo de código com tree-sitter. */
export async function analisar(caminho: string, conteudo: string): Promise<FatosArquivo> {
  const parsers = await obterParsers();
  const arvore = parsers[linguagemDe(caminho)].parse(conteudo);
  const fatos: FatosArquivo = {
    versao: VERSAO_ANALISE,
    linhasTotal: conteudo.split('\n').length,
    imports: [],
    reexports: [],
    classes: [],
    declaracoes: [],
    exportados: [],
    jsx: [],
    chamadasUrl: [],
    entidades: [],
    workers: [],
  };
  if (!arvore) return fatos;
  try {
    const raiz = arvore.rootNode;
    for (const n of raiz.namedChildren) {
      if (n.type === 'import_statement') {
        const imp = lerImport(n);
        if (imp) fatos.imports.push(imp);
      } else if (n.type === 'export_statement') {
        const fonte = textoString(n.childForFieldName('source'));
        if (fonte) {
          fatos.reexports.push({ especificador: fonte, nomes: [], linha: linha(n), soTipo: false });
          continue;
        }
        const declaracao = n.childForFieldName('declaration');
        if (declaracao) {
          lerDeclaracoes(declaracao, true, declaracao.type.includes('class') ? n : declaracao, caminho, fatos);
          if (n.children.some((c) => c.type === 'default')) fatos.exportados.push('default');
          continue;
        }
        const valor = n.childForFieldName('value');
        if (valor) {
          // export default function/class anônima ou identificador
          if (valor.type === 'identifier') fatos.exportados.push(valor.text);
          else lerDeclaracoes(valor, true, n, caminho, fatos);
          fatos.exportados.push('default');
          continue;
        }
        for (const clausula of n.namedChildren.filter((c) => c.type === 'export_clause')) {
          for (const spec of clausula.namedChildren) {
            const nome = (spec.childForFieldName('alias') ?? spec.childForFieldName('name'))?.text;
            if (nome) fatos.exportados.push(nome);
          }
        }
      } else {
        lerDeclaracoes(n, false, n, caminho, fatos);
      }
    }
    // Componentes exportados por `export default Nome` ou `export { Nome }`.
    for (const d of fatos.declaracoes) if (!d.exportada && fatos.exportados.includes(d.nome)) d.exportada = true;
    for (const c of fatos.classes) if (!c.exportada && fatos.exportados.includes(c.nome)) c.exportada = true;
    lerChamadas(raiz, fatos);
    const rotas = lerRotas(raiz, caminho);
    if (rotas.length > 0) fatos.rotas = rotas;
  } finally {
    arvore.delete();
  }
  return fatos;
}
