/**
 * Classificador do `gh` só de leitura (v0.15). O `gh` do agente é um intermediário que repassa o `argv` ao daemon,
 * e o daemon só roda o que este classificador aceita. A lista é fechada e falha fechada: subcomando, flag ou
 * caminho que não está nela, ou que é ambíguo, é recusado. O repositório citado (de `-R/--repo`, de uma URL ou do
 * caminho `repos/{dono}/{repo}` do `api`) volta para o daemon conferir com os da tarefa; `null` = o do cwd.
 */

export type ResultadoGh =
  | { leitura: true; repo: string | null }
  | { leitura: false; motivo: string };

export const MSG_GH_SO_LEITURA =
  'O gh do agente só lê PRs e issues. Mudanças no GitHub são do Bayeux: use entregar_para_revisao, mover_coluna ou atualizar_campos_issue.';

/** Subcomandos de leitura por grupo. O `api` tem regras próprias (`classificarApi`). */
const LEITURAS: Readonly<Record<string, ReadonlySet<string>>> = {
  pr: new Set(['view', 'list', 'diff', 'checks', 'status']),
  issue: new Set(['view', 'list', 'status']),
  run: new Set(['view', 'list']),
  repo: new Set(['view']),
  search: new Set(['prs', 'issues', 'repos', 'code', 'commits']),
};

/** Flags do `gh repo view` que levam valor: o posicional dele é o repositório e precisa ser achado sem ambiguidade. */
const VALOR_REPO_VIEW = new Set(['-b', '--branch', '--json', '-q', '--jq', '-t', '--template']);
const BOOL_REPO_VIEW = new Set(['-h', '--help']);

type FlagApi = { tipo: 'metodo' | 'campo' | 'campoTipado' | 'cabecalho' | 'leitura'; valor: boolean };

/** Flags do `gh api` aceitas. Qualquer outra (`--input`, `--hostname`, `--verbose`, `-p`...) é recusada. */
const FLAGS_API: Readonly<Record<string, FlagApi>> = {
  '-X': { tipo: 'metodo', valor: true },
  '--method': { tipo: 'metodo', valor: true },
  '-f': { tipo: 'campo', valor: true },
  '--raw-field': { tipo: 'campo', valor: true },
  '-F': { tipo: 'campoTipado', valor: true },
  '--field': { tipo: 'campoTipado', valor: true },
  '-H': { tipo: 'cabecalho', valor: true },
  '--header': { tipo: 'cabecalho', valor: true },
  '-q': { tipo: 'leitura', valor: true },
  '--jq': { tipo: 'leitura', valor: true },
  '-t': { tipo: 'leitura', valor: true },
  '--template': { tipo: 'leitura', valor: true },
  '--json': { tipo: 'leitura', valor: true },
  '--cache': { tipo: 'leitura', valor: true },
  '--paginate': { tipo: 'leitura', valor: false },
  '-i': { tipo: 'leitura', valor: false },
  '--include': { tipo: 'leitura', valor: false },
  '--silent': { tipo: 'leitura', valor: false },
};

/** Cabeçalhos que não mudam o método nem a credencial. */
const CABECALHOS_API = new Set(['accept', 'x-github-api-version']);

const NOME = /^[A-Za-z0-9_.-]+$/;
const nomeValido = (n: string): boolean => NOME.test(n) && n !== '.' && n !== '..';

const recusa = (motivo: string): ResultadoGh => ({ leitura: false, motivo });

const MSG_QUALIFICADOR = 'Os qualificadores repo:, org:, user: e owner: e a flag --owner não são aceitos: use -R dono/repo.';
const temQualificador = (valor: string): boolean => /\b(?:repo|org|user|owner):/i.test(valor);

/**
 * Valores de uma flag com valor em todas as formas (`-q x`, `--jq x`, `--jq=x`, `-qx`, `-q=x`). Pega a mais
 * (um valor que só parece a flag também conta), nunca a menos. `null` se a letra vier em flags curtas combinadas
 * (`-cq`), que não dá para separar sem saber quais são booleanas.
 */
function valoresDaFlag(args: string[], letra: string, longa: string): string[] | null {
  const curta = `-${letra}`;
  const valores: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === curta || a === longa) valores.push(args[i + 1] ?? '');
    else if (a.startsWith(`${longa}=`)) valores.push(a.slice(longa.length + 1));
    else if (a.startsWith(curta)) valores.push(a.slice(2).replace(/^=/, ''));
    else if (/^-[^-]/.test(a) && a.includes(letra)) return null;
  }
  return valores;
}

export function classificarGh(argv: string[]): ResultadoGh {
  const [grupo, ...resto] = argv;
  if (grupo === undefined) return recusa('Comando vazio.');
  if (argv.some((a) => a === '--hostname' || a.startsWith('--hostname='))) {
    return recusa('O gh do agente só fala com o github.com.');
  }
  // O jq do gh (gojq) lê o ambiente do processo por `env` e `$ENV`: vale para todo comando com -q/--jq.
  const jq = valoresDaFlag(resto, 'q', '--jq');
  if (jq === null) return recusa('Flags curtas combinadas com -q não são aceitas.');
  if (jq.some((e) => /\benv\b|\$ENV/.test(e))) return recusa('O jq do agente não lê o ambiente (env, $ENV).');
  if (grupo === 'api') return classificarApi(resto);
  const subcomandos = LEITURAS[grupo];
  if (!subcomandos) return recusa(`"gh ${grupo}" não é de leitura.`);
  return classificarComando(grupo, subcomandos, resto);
}

/** `org/app`, `github.com/org/app` ou `https://github.com/org/app` → `org/app`; qualquer outro → null. */
function normalizarRepo(valor: string): string | null {
  const partes = valor
    .replace(/^https:\/\/github\.com\//i, '')
    .replace(/^github\.com\//i, '')
    .replace(/\.git$/, '')
    .split('/');
  if (partes.length !== 2) return null;
  const [dono, nome] = partes as [string, string];
  return nomeValido(dono) && nomeValido(nome) ? `${dono}/${nome}` : null;
}

/** Repositório de uma URL de PR, issue ou execução do github.com; null se a URL não for uma delas. */
function repoDaUrl(url: string): string | null {
  const m = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:pull|issues|actions\/runs)\/\d+(?:[/?#].*)?$/i.exec(url);
  if (!m) return null;
  const [, dono, nome] = m as unknown as [string, string, string];
  return nomeValido(dono) && nomeValido(nome) ? `${dono}/${nome}` : null;
}

const pareceUrl = (a: string): boolean => /^https?:\/\//i.test(a) || /^github\.com\//i.test(a);

function resultadoComRepos(repos: Set<string>): ResultadoGh {
  if (repos.size > 1) return recusa('O comando cita mais de um repositório.');
  return { leitura: true, repo: [...repos][0] ?? null };
}

function classificarComando(grupo: string, subcomandos: ReadonlySet<string>, resto: string[]): ResultadoGh {
  const repos = new Set<string>();
  const posicionais: string[] = [];
  let sub: string | undefined;

  for (let i = 0; i < resto.length; i++) {
    const a = resto[i] as string;

    // -R/--repo em todas as formas: `-R x`, `--repo x`, `--repo=x`, `-Rx`, `-R=x`.
    let valorRepo: string | undefined;
    if (a === '-R' || a === '--repo') {
      valorRepo = resto[++i];
      if (valorRepo === undefined) return recusa(`${a} sem valor.`);
    } else if (a.startsWith('--repo=')) {
      valorRepo = a.slice('--repo='.length);
    } else if (a.startsWith('-R')) {
      valorRepo = a.slice(2).replace(/^=/, '');
    } else if (/^-[^-]/.test(a) && a.length > 2 && a.includes('R')) {
      return recusa(`Flags curtas combinadas com -R não são aceitas: ${a}.`);
    }
    if (valorRepo !== undefined) {
      const repo = normalizarRepo(valorRepo);
      if (!repo) return recusa(`Repositório inválido ou fora do github.com: "${valorRepo}". Use dono/repo.`);
      repos.add(repo);
      continue;
    }

    if (sub === undefined) {
      if (a.startsWith('-')) return recusa(`Antes do subcomando, só -R/--repo é aceito: ${a}.`);
      if (!subcomandos.has(a)) return recusa(`"gh ${grupo} ${a}" não é de leitura.`);
      sub = a;
      continue;
    }

    // --web abre o navegador na máquina do usuário. Em `run list`, -w é --workflow.
    const webCurto = !(grupo === 'run' && sub === 'list') && /^-[^-]/.test(a) && a.includes('w');
    if (a === '--web' || a.startsWith('--web=') || webCurto) return recusa('O gh do agente não abre o navegador.');
    posicionais.push(a);
  }

  if (sub === undefined) return recusa(`"gh ${grupo}" sem subcomando.`);

  // A busca não fica no repositório da tarefa sozinha: exige um -R e recusa qualificadores que apontem outro.
  if (grupo === 'search') {
    if (posicionais.some((a) => a === '--owner' || a.startsWith('--owner='))) return recusa(MSG_QUALIFICADOR);
    if (posicionais.some(temQualificador)) return recusa(MSG_QUALIFICADOR);
    if (repos.size !== 1) return recusa('"gh search" precisa de exatamente um -R dono/repo.');
  }
  if ((grupo === 'pr' || grupo === 'issue') && sub === 'list') {
    const busca = valoresDaFlag(resto, 'S', '--search');
    if (busca === null) return recusa('Flags curtas combinadas com -S não são aceitas.');
    if (busca.some(temQualificador)) return recusa(MSG_QUALIFICADOR);
  }

  if (grupo === 'repo') {
    const r = repoDoRepoView(posicionais);
    if (typeof r !== 'string' && r !== null) return r;
    if (r) repos.add(r);
  } else {
    for (const a of posicionais) {
      if (!pareceUrl(a)) continue;
      const repo = repoDaUrl(a);
      if (!repo) return recusa(`URL não reconhecida: ${a}. Use o número com -R dono/repo.`);
      repos.add(repo);
    }
  }
  return resultadoComRepos(repos);
}

/** `gh repo view [dono/repo]`: as flags são conhecidas, para o posicional ser o repositório sem ambiguidade. */
function repoDoRepoView(args: string[]): string | null | ResultadoGh {
  const posicionais: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (!a.startsWith('-')) {
      posicionais.push(a);
      continue;
    }
    const nome = a.startsWith('--') ? a.split('=')[0]! : a.slice(0, 2);
    const inline = a.startsWith('--') ? a.includes('=') : a.length > 2;
    if (BOOL_REPO_VIEW.has(a)) continue;
    if (!VALOR_REPO_VIEW.has(nome)) return recusa(`Flag não aceita em "gh repo view": ${a}.`);
    if (!inline && args[++i] === undefined) return recusa(`${a} sem valor.`);
  }
  if (posicionais.length === 0) return null;
  if (posicionais.length > 1) return recusa('"gh repo view" aceita um repositório só.');
  const repo = normalizarRepo(posicionais[0] as string);
  return repo ?? recusa(`Repositório inválido: "${posicionais[0]}". Use dono/repo.`);
}

function classificarApi(resto: string[]): ResultadoGh {
  const metodos: string[] = [];
  const campos: { tipado: boolean; valor: string }[] = [];
  const posicionais: string[] = [];

  for (let i = 0; i < resto.length; i++) {
    const a = resto[i] as string;
    if (!a.startsWith('-') || a === '-') {
      posicionais.push(a);
      continue;
    }
    let nome: string;
    let inline: string | undefined;
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      nome = eq < 0 ? a : a.slice(0, eq);
      inline = eq < 0 ? undefined : a.slice(eq + 1);
    } else {
      nome = a.slice(0, 2);
      const cola = a.slice(2);
      inline = cola === '' ? undefined : cola.replace(/^=/, '');
    }
    const flag = FLAGS_API[nome];
    if (!flag) return recusa(`Flag não aceita no "gh api": ${a}.`);
    if (!flag.valor) {
      if (inline !== undefined) return recusa(`Flag não aceita no "gh api": ${a}.`);
      continue;
    }
    const valor = inline ?? resto[++i];
    if (valor === undefined) return recusa(`${nome} sem valor.`);
    if (flag.tipo === 'metodo') metodos.push(valor);
    else if (flag.tipo === 'campo' || flag.tipo === 'campoTipado') campos.push({ tipado: flag.tipo === 'campoTipado', valor });
    else if (flag.tipo === 'cabecalho') {
      const cabecalho = valor.split(':')[0]!.trim().toLowerCase();
      if (!CABECALHOS_API.has(cabecalho)) return recusa(`Cabeçalho não aceito no "gh api": ${cabecalho}.`);
    }
  }

  if (posicionais.length !== 1) return recusa('"gh api" precisa de um caminho só.');
  // O GraphQL alcança qualquer repositório numa query só: não dá para limitar ao da tarefa.
  if (posicionais[0] === 'graphql') {
    return recusa('"gh api graphql" não é aceito: não dá para limitar a um repositório. Use gh api repos/{dono}/{repo}/... para ler.');
  }
  for (const c of campos) {
    const eq = c.valor.indexOf('=');
    if (eq <= 0) return recusa(`Campo inválido: ${c.valor}.`);
    if (c.tipado && c.valor.slice(eq + 1).startsWith('@')) return recusa('O gh do agente não lê arquivos nem a entrada padrão.');
  }

  const endpoint = posicionais[0] as string;
  if (metodos.some((m) => m.toUpperCase() !== 'GET')) return recusa('O gh do agente só faz GET.');
  if (metodos.length === 0 && campos.length > 0) return recusa('Campos sem -X GET viram POST. Use -X GET para ler.');
  return repoDoCaminho(endpoint);
}

/** Só `repos/{dono}/{repo}/...` (com ou sem barra inicial); `{owner}/{repo}` literais = o repositório do cwd. */
function repoDoCaminho(endpoint: string): ResultadoGh {
  const caminho = endpoint.replace(/^\//, '').split(/[?#]/)[0] as string;
  if (!/^[A-Za-z0-9._\-{}/]+$/.test(caminho)) return recusa(`Caminho não aceito no "gh api": ${endpoint}.`);
  const segmentos = caminho.split('/');
  if (segmentos.some((s) => s === '' || s === '.' || s === '..')) return recusa(`Caminho não aceito no "gh api": ${endpoint}.`);
  const [raiz, dono, nome, ...depois] = segmentos;
  if (raiz !== 'repos' || dono === undefined || nome === undefined) {
    return recusa('O "gh api" do agente só lê caminhos repos/{dono}/{repo}/....');
  }
  if (depois.some((s) => /[{}]/.test(s))) return recusa(`Caminho não aceito no "gh api": ${endpoint}.`);
  if (dono === '{owner}' && nome === '{repo}') return { leitura: true, repo: null };
  if (!nomeValido(dono) || !nomeValido(nome)) return recusa(`Repositório inválido no caminho: ${endpoint}.`);
  return { leitura: true, repo: `${dono}/${nome}` };
}
