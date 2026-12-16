import type { Node } from 'web-tree-sitter';
import type { RotaFato } from './tipos.js';

/** Texto de uma string literal sem substituições (`'x'`, `"x"` ou template puro). */
function texto(n: Node | null | undefined): string | undefined {
  if (!n) return undefined;
  if (n.type === 'string') return n.namedChildren.map((c) => c.text).join('');
  if (n.type === 'template_string' && n.namedChildren.every((c) => c.type !== 'template_substitution')) {
    return n.namedChildren.map((c) => c.text).join('');
  }
  return undefined;
}

const ENVOLTORIOS = new Set(['satisfies_expression', 'as_expression', 'parenthesized_expression', 'non_null_expression']);

/** Variáveis do topo do arquivo (`const rotas = [...]`), para seguir identificadores. */
function variaveisDoTopo(raiz: Node): Map<string, Node> {
  const vars = new Map<string, Node>();
  for (const n of raiz.namedChildren) {
    const decl = n.type === 'export_statement' ? n.childForFieldName('declaration') : n;
    if (!decl || (decl.type !== 'lexical_declaration' && decl.type !== 'variable_declaration')) continue;
    for (const d of decl.namedChildren) {
      const nome = d.childForFieldName('name');
      const valor = d.childForFieldName('value');
      if (d.type === 'variable_declarator' && nome?.type === 'identifier' && valor) vars.set(nome.text, valor);
    }
  }
  return vars;
}

/** Tira `satisfies`/`as`/parênteses e segue identificadores do topo. */
function valorDe(n: Node | null | undefined, vars: Map<string, Node>, fundo = 0): Node | undefined {
  if (!n || fundo > 8) return undefined;
  if (ENVOLTORIOS.has(n.type)) return valorDe(n.namedChildren[0], vars, fundo + 1);
  if (n.type === 'identifier') return valorDe(vars.get(n.text), vars, fundo + 1);
  return n;
}

const vazia = (): RotaFato => ({ caminho: null, indice: false, componente: null, arquivo: null, filhos: [] });

/** Especificador de `import('x')` dentro de uma função (`lazy: () => import('./x')`). */
function importDinamico(n: Node | null | undefined): string | undefined {
  if (!n) return undefined;
  for (const c of n.descendantsOfType('call_expression')) {
    if (c.childForFieldName('function')?.type !== 'import') continue;
    const e = texto(c.childForFieldName('arguments')?.namedChildren[0]);
    if (e) return e;
  }
  return undefined;
}

// ── Modo framework: `app/routes.ts` ─────────────────────────────────────────

/** `routes/home.tsx` (relativo a `app/`) vira `./routes/home.tsx`, resolvível como import. */
const comoImport = (e: string): string => (e.startsWith('.') || e.startsWith('/') ? e : `./${e}`);

function chamadaFramework(chamada: Node, vars: Map<string, Node>): RotaFato[] {
  const nome = chamada.childForFieldName('function')?.text;
  const args = chamada.childForFieldName('arguments')?.namedChildren ?? [];
  const filhosDe = (n: Node | undefined): RotaFato[] => (n ? listaFramework(n, vars) : []);
  const r = vazia();
  if (nome === 'route') {
    const caminho = texto(args[0]);
    const arquivo = texto(args[1]);
    if (caminho === undefined || arquivo === undefined) return [];
    r.caminho = caminho;
    r.arquivo = comoImport(arquivo);
    r.filhos = filhosDe(args[2]);
  } else if (nome === 'index') {
    const arquivo = texto(args[0]);
    if (arquivo === undefined) return [];
    r.indice = true;
    r.arquivo = comoImport(arquivo);
  } else if (nome === 'layout') {
    const arquivo = texto(args[0]);
    if (arquivo === undefined) return [];
    r.arquivo = comoImport(arquivo);
    r.filhos = filhosDe(args[1]);
  } else if (nome === 'prefix') {
    const caminho = texto(args[0]);
    if (caminho === undefined) return [];
    r.caminho = caminho;
    r.filhos = filhosDe(args[1]);
  } else return [];
  return [r];
}

function listaFramework(n: Node, vars: Map<string, Node>): RotaFato[] {
  const v = valorDe(n, vars);
  if (v?.type !== 'array') return [];
  const rotas: RotaFato[] = [];
  for (const el of v.namedChildren) {
    if (el.type === 'call_expression') rotas.push(...chamadaFramework(el, vars));
    else if (el.type === 'spread_element') {
      const alvo = valorDe(el.namedChildren[0], vars);
      if (alvo?.type === 'call_expression') rotas.push(...chamadaFramework(alvo, vars));
      else if (alvo?.type === 'array') rotas.push(...listaFramework(alvo, vars));
    }
  }
  return rotas;
}

// ── Roteadores de dados: objetos de rota ────────────────────────────────────

const ENVOLVE_ELEMENTO = new Set(['Suspense', 'Fragment', 'StrictMode', 'React.Suspense', 'React.Fragment']);

function abertura(el: Node): Node | undefined {
  if (el.type === 'jsx_self_closing_element') return el;
  return el.namedChildren.find((c) => c.type === 'jsx_opening_element');
}
const nomeJsx = (el: Node): string => abertura(el)?.childForFieldName('name')?.text ?? '';

/** Nome do componente de `element={<X />}`, atravessando `<Suspense>` e fragmentos. */
function componenteDeElemento(n: Node | undefined): string | null {
  if (!n) return null;
  if (n.type === 'jsx_expression') return componenteDeElemento(n.namedChildren[0]);
  if (n.type === 'parenthesized_expression') return componenteDeElemento(n.namedChildren[0]);
  if (n.type !== 'jsx_element' && n.type !== 'jsx_self_closing_element' && n.type !== 'jsx_fragment') return null;
  const nome = n.type === 'jsx_fragment' ? 'Fragment' : nomeJsx(n);
  if (ENVOLVE_ELEMENTO.has(nome)) {
    for (const filho of n.namedChildren) {
      const c = componenteDeElemento(filho);
      if (c) return c;
    }
    return null;
  }
  const base = nome.split('.')[0] ?? '';
  return /^[A-Z]/.test(base) ? base : null;
}

function objetoDeRota(obj: Node, vars: Map<string, Node>, preguicosas: Map<string, string>): RotaFato | null {
  const r = vazia();
  for (const par of obj.namedChildren) {
    if (par.type !== 'pair') continue;
    const chave = par.childForFieldName('key')?.text.replace(/^['"]|['"]$/g, '');
    const valor = par.childForFieldName('value');
    if (!chave || !valor) continue;
    if (chave === 'path') r.caminho = texto(valor) ?? null;
    else if (chave === 'index') r.indice = valor.text === 'true';
    else if (chave === 'element') r.componente = componenteDeElemento(valor);
    else if (chave === 'Component') r.componente = valor.type === 'identifier' ? valor.text : null;
    else if (chave === 'lazy') r.arquivo = importDinamico(valor) ?? null;
    else if (chave === 'children') r.filhos = listaObjetos(valor, vars, preguicosas);
  }
  if (r.componente && !r.arquivo) r.arquivo = preguicosas.get(r.componente) ?? null;
  return r;
}

function listaObjetos(n: Node, vars: Map<string, Node>, preguicosas: Map<string, string>): RotaFato[] {
  const v = valorDe(n, vars);
  if (v?.type !== 'array') return [];
  const rotas: RotaFato[] = [];
  for (const el of v.namedChildren) {
    const alvo = valorDe(el.type === 'spread_element' ? el.namedChildren[0] : el, vars);
    if (alvo?.type === 'object') {
      const r = objetoDeRota(alvo, vars, preguicosas);
      if (r) rotas.push(r);
    } else if (el.type === 'spread_element' && alvo?.type === 'array') rotas.push(...listaObjetos(alvo, vars, preguicosas));
  }
  return rotas;
}

// ── JSX: `<Routes><Route .../></Routes>` ────────────────────────────────────

function atributos(el: Node): Map<string, Node | true> {
  const mapa = new Map<string, Node | true>();
  for (const a of abertura(el)?.namedChildren ?? []) {
    if (a.type !== 'jsx_attribute') continue;
    const nome = a.namedChildren[0]?.text;
    const valor = a.namedChildren[1];
    if (!nome) continue;
    mapa.set(nome, valor ? (valor.type === 'jsx_expression' ? (valor.namedChildren[0] ?? true) : valor) : true);
  }
  return mapa;
}

function rotaJsx(el: Node, vars: Map<string, Node>, preguicosas: Map<string, string>): RotaFato | null {
  if (nomeJsx(el) !== 'Route') return null;
  const at = atributos(el);
  const r = vazia();
  const caminho = at.get('path');
  if (caminho && caminho !== true) r.caminho = texto(valorDe(caminho, vars) ?? caminho) ?? null;
  r.indice = at.has('index') && at.get('index') !== undefined;
  const elemento = at.get('element');
  if (elemento && elemento !== true) r.componente = componenteDeElemento(elemento);
  const comp = at.get('Component');
  if (comp && comp !== true && comp.type === 'identifier') r.componente = comp.text;
  if (r.componente) r.arquivo = preguicosas.get(r.componente) ?? null;
  if (el.type === 'jsx_element') r.filhos = rotasDeFilhosJsx(el.namedChildren, vars, preguicosas);
  return r;
}

function rotasDeFilhosJsx(filhos: readonly Node[], vars: Map<string, Node>, preguicosas: Map<string, string>): RotaFato[] {
  const rotas: RotaFato[] = [];
  for (const f of filhos) {
    if (f.type === 'jsx_element' || f.type === 'jsx_self_closing_element') {
      const r = rotaJsx(f, vars, preguicosas);
      if (r) rotas.push(r);
    } else if (f.type === 'jsx_fragment') rotas.push(...rotasDeFilhosJsx(f.namedChildren, vars, preguicosas));
  }
  return rotas;
}

const ROTEADORES = new Set(['createBrowserRouter', 'createHashRouter', 'createMemoryRouter', 'useRoutes']);

/** Rotas declaradas no arquivo: modo framework (`routes.ts`), roteadores de dados e `<Routes>`. */
export function lerRotas(raiz: Node, caminho: string): RotaFato[] {
  const vars = variaveisDoTopo(raiz);
  const preguicosas = new Map<string, string>();
  for (const [nome, valor] of vars) {
    if (valor.type !== 'call_expression' || !/^(React\.)?lazy$/.test(valor.childForFieldName('function')?.text ?? '')) continue;
    const e = importDinamico(valor);
    if (e) preguicosas.set(nome, e);
  }
  const rotas: RotaFato[] = [];

  if (/(^|\/)routes\.[jt]sx?$/.test(caminho)) {
    for (const n of raiz.namedChildren) {
      if (n.type !== 'export_statement' || !n.children.some((c) => c.type === 'default')) continue;
      const valor = n.childForFieldName('value');
      if (valor) rotas.push(...listaFramework(valor, vars));
    }
  }

  for (const chamada of raiz.descendantsOfType('call_expression')) {
    const nome = chamada.childForFieldName('function')?.text ?? '';
    const arg = chamada.childForFieldName('arguments')?.namedChildren[0];
    if (ROTEADORES.has(nome) && arg) {
      const v = valorDe(arg, vars);
      if (v?.type === 'array') rotas.push(...listaObjetos(v, vars, preguicosas));
      else if (v?.type === 'call_expression' && v.childForFieldName('function')?.text === 'createRoutesFromElements') {
        const jsx = valorDe(v.childForFieldName('arguments')?.namedChildren[0], vars);
        if (jsx) rotas.push(...rotasDeFilhosJsx([jsx], vars, preguicosas));
      }
    } else if (nome === 'createRoutesFromElements' && arg && chamada.parent?.type !== 'arguments') {
      rotas.push(...rotasDeFilhosJsx([arg], vars, preguicosas));
    }
  }

  for (const el of raiz.descendantsOfType('jsx_element')) {
    if (nomeJsx(el) === 'Routes') rotas.push(...rotasDeFilhosJsx(el.namedChildren, vars, preguicosas));
  }
  return rotas;
}
