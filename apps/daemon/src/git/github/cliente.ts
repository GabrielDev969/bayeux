import type {
  ArquivoPr,
  CampoBoard,
  CheckCi,
  CommitPr,
  EstadoPr,
  EstadoRevisao,
  VisaoBoard,
} from '@bayeux/core';

/**
 * Cliente mínimo do GitHub (REST e GraphQL) feito com `fetch`, sem Octokit. Os endereços vêm de
 * `BAYEUX_GITHUB_API` e `BAYEUX_GITHUB_WEB` para o GitHub simulado dos testes.
 */

export interface EnderecosGithub {
  /** API REST e GraphQL (`https://api.github.com`). */
  api: string;
  /** Site, onde ficam os endpoints do login pelo navegador (`https://github.com`). */
  web: string;
}

export function enderecosGithub(env: NodeJS.ProcessEnv = process.env): EnderecosGithub {
  const api = (env.BAYEUX_GITHUB_API || 'https://api.github.com').replace(/\/+$/, '');
  const web = (
    env.BAYEUX_GITHUB_WEB || (env.BAYEUX_GITHUB_API ? api : 'https://github.com')
  ).replace(/\/+$/, '');
  return { api, web };
}

export class ErroGithub extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Tipos dos erros do GraphQL (`NOT_FOUND`, `FORBIDDEN`...), quando a resposta os traz. */
    readonly tipos: string[] = [],
  ) {
    super(message);
  }
}

export interface PrGithub {
  numero: number;
  url: string;
  estado: EstadoPr;
  sha: string;
}

/** Dados do PR para a aba do PR (sem commits, arquivos, revisões e comentários). */
export interface CabecalhoPrGithub extends PrGithub {
  titulo: string;
  corpo: string;
  rascunho: boolean;
  autor: string;
  head: string;
  base: string;
}

export interface RevisaoGithub {
  id: number;
  autor: string;
  /** `author_association` (OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE...). */
  associacao: string;
  estado: EstadoRevisao;
  corpo: string;
  em: string | null;
  url: string;
}

export interface ComentarioGithub {
  id: number;
  tipo: 'conversa' | 'linha';
  autor: string;
  associacao: string;
  corpo: string;
  em: string | null;
  url: string;
  caminho: string | null;
  linha: number | null;
  respostaA: number | null;
}

const ESTADO_REVISAO: Record<string, EstadoRevisao> = {
  APPROVED: 'aprovado',
  CHANGES_REQUESTED: 'mudancas',
  COMMENTED: 'comentario',
  DISMISSED: 'dispensado',
  PENDING: 'pendente',
};

export interface IssueGithub {
  repo: string;
  numero: number;
  titulo: string;
  corpo: string;
  url: string;
  autor: string;
  /** `author_association` do GitHub (OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE...). */
  associacao: string;
  rotulos: string[];
  milestone: string | null;
  responsaveis: string[];
  /** `created_at` do GitHub (ordena as issues de vários repositórios). */
  criadaEm?: string;
}

/** Check que falhou com o id do job do Actions (para ler o log). */
export interface ChecksGithub {
  checks: CheckCi[];
  jobsComFalha: { nome: string; jobId: number }[];
}

export interface CodigoDispositivo {
  deviceCode: string;
  userCode: string;
  url: string;
  expiraEmSegundos: number;
  intervaloSegundos: number;
}

export type RespostaDispositivo =
  | { tipo: 'token'; token: string; expiraEmSegundos: number | null }
  | { tipo: 'pendente' }
  | { tipo: 'devagar'; intervaloSegundos: number }
  | { tipo: 'expirado' }
  | { tipo: 'negado' }
  | { tipo: 'erro'; mensagem: string };

const TEMPO_LIMITE_MS = 20_000;

/** Itens de um Project lidos no máximo por busca (20 páginas de 100). */
export const MAX_ITENS_PROJECT = 2000;

export interface FiltroDoProject {
  label?: string;
  milestone?: string;
  responsavel?: string;
  /** Valor do campo Status do board (ex.: Ready). */
  status?: string;
  /** Valor do campo Priority, Item Type e Size do board. */
  prioridade?: string;
  itemType?: string;
  tamanho?: string;
  /** Trecho livre na sintaxe do filtro do board (o filtro de uma visão), somado aos outros. */
  consulta?: string;
}

export interface ProjectLido {
  id: string;
  titulo: string;
  url: string;
  /** `viewerCanUpdate`: o token pode escrever no board. */
  podeEscrever: boolean;
  campoStatus: { id: string; opcoes: { id: string; nome: string }[] } | null;
  campos: CampoBoard[];
  visoes: VisaoBoard[];
}

export interface IssueDoProject extends IssueGithub {
  /** Id global (node id) da issue, para as mutações do GraphQL. */
  issueId: string;
  pai: { repo: string; numero: number } | null;
  fechada: boolean;
}

export interface ItemProject {
  itemId: string;
  issue: IssueDoProject;
  /** Valor por id do campo (single_select: o nome da opção; number: o número em texto). */
  valores: Record<string, { valor: string | null; atualizadoEm: string }>;
  /** Quem mudou o Status por último (`creator` do valor), se o GitHub informar. */
  atualizadoPor: string | null;
}

export interface ModeloDeIssue {
  nome: string;
  corpo: string;
  labels: string[];
}

const CONTEUDO_ISSUE = `id number title body url state authorAssociation
  author { login }
  repository { nameWithOwner }
  labels(first: 20) { nodes { name } }
  milestone { title }
  assignees(first: 10) { nodes { login } }
  parent { number repository { nameWithOwner } }`;

const CAMPO_DO_VALOR = 'field { ... on ProjectV2FieldCommon { id name } }';
const CAMPOS_DO_ITEM = `id
  content { __typename ... on Issue { ${CONTEUDO_ISSUE} } }
  fieldValues(first: 30) { nodes { __typename
    ... on ProjectV2ItemFieldSingleSelectValue { name optionId updatedAt creator { login } ${CAMPO_DO_VALOR} }
    ... on ProjectV2ItemFieldDateValue { date updatedAt creator { login } ${CAMPO_DO_VALOR} }
    ... on ProjectV2ItemFieldNumberValue { number updatedAt creator { login } ${CAMPO_DO_VALOR} }
    ... on ProjectV2ItemFieldTextValue { text updatedAt creator { login } ${CAMPO_DO_VALOR} }
  } }`;

interface NoDoItem {
  id: string;
  content: {
    __typename: string;
    id: string;
    number: number;
    title: string;
    body: string;
    url: string;
    state: string;
    authorAssociation: string;
    author: { login: string } | null;
    repository: { nameWithOwner: string };
    labels: { nodes: { name: string }[] };
    milestone: { title: string } | null;
    assignees: { nodes: { login: string }[] };
    parent?: { number: number; repository: { nameWithOwner: string } } | null;
  } | null;
  fieldValues?: {
    nodes: {
      __typename?: string;
      name?: string;
      date?: string;
      number?: number;
      text?: string;
      updatedAt?: string;
      creator?: { login: string } | null;
      field?: { id?: string; name?: string };
    }[];
  };
}

function paraItem(no: NoDoItem | null): ItemProject | null {
  const c = no?.content;
  if (!no || !c || c.__typename !== 'Issue') return null;
  const valores: ItemProject['valores'] = {};
  let atualizadoPor: string | null = null;
  for (const v of no.fieldValues?.nodes ?? []) {
    if (!v.field?.id) continue;
    const bruto = v.name ?? v.date ?? v.number ?? v.text;
    valores[v.field.id] = {
      valor: bruto === undefined || bruto === null ? null : String(bruto),
      atualizadoEm: v.updatedAt ?? '',
    };
    if (v.field.name?.toLowerCase() === 'status') atualizadoPor = v.creator?.login ?? null;
  }
  return {
    itemId: no.id,
    issue: {
      repo: c.repository.nameWithOwner,
      numero: c.number,
      titulo: c.title,
      corpo: c.body ?? '',
      url: c.url,
      autor: c.author?.login ?? 'desconhecido',
      associacao: c.authorAssociation,
      rotulos: c.labels.nodes.map((l) => l.name),
      milestone: c.milestone?.title ?? null,
      responsaveis: c.assignees.nodes.map((a) => a.login),
      issueId: c.id,
      pai: c.parent ? { repo: c.parent.repository.nameWithOwner, numero: c.parent.number } : null,
      fechada: c.state !== 'OPEN',
    },
    valores,
    atualizadoPor,
  };
}

/** Filtros na sintaxe da busca do board do GitHub: `is:issue is:open assignee:x label:"a b" status:Ready`. */
export function consultaDoProject(f: FiltroDoProject): string {
  const valor = (v: string) => {
    const limpo = v.replace(/["\\]/g, '').trim();
    return /\s/.test(limpo) ? `"${limpo}"` : limpo;
  };
  const partes = ['is:issue', 'is:open'];
  if (f.responsavel) partes.push(`assignee:${valor(f.responsavel)}`);
  if (f.label) partes.push(`label:${valor(f.label)}`);
  if (f.milestone) partes.push(`milestone:${valor(f.milestone)}`);
  if (f.status) partes.push(`status:${valor(f.status)}`);
  if (f.prioridade) partes.push(`priority:${valor(f.prioridade)}`);
  if (f.itemType) partes.push(`item-type:${valor(f.itemType)}`);
  if (f.tamanho) partes.push(`size:${valor(f.tamanho)}`);
  if (f.consulta?.trim()) partes.push(f.consulta.trim());
  return partes.join(' ');
}

export const TOKEN_RECUSADO =
  'O GitHub recusou a conexão: o token expirou ou foi revogado. Conecte de novo em Configurações → GitHub.';
const LIMITE_LOG = 20_000;

function separarRepo(repo: string): [string, string] {
  const [dono, nome] = repo.split('/');
  if (!dono || !nome) throw new Error(`Repositório inválido: ${repo}`);
  return [encodeURIComponent(dono), encodeURIComponent(nome)];
}

const ESTADOS_FALHA = new Set([
  'failure',
  'timed_out',
  'cancelled',
  'action_required',
  'startup_failure',
  'error',
]);

interface ErroGraphql {
  message: string;
  type?: string;
  path?: (string | number)[];
}

/** Item de uma issue num Project, com o id do Project (a issue pode estar em vários). */
type NoDoItemComProject = NoDoItem & { project?: { id: string } | null };

/** Erro do GraphQL em que todos os erros são NOT_FOUND (o dono não existe como organização ou usuário). */
function naoAchou(erro: unknown): boolean {
  return (
    erro instanceof ErroGithub &&
    erro.status === 200 &&
    erro.tipos.length > 0 &&
    erro.tipos.every((t) => t === 'NOT_FOUND')
  );
}

export class ClienteGithub {
  constructor(
    private readonly enderecos: EnderecosGithub,
    private readonly token: string | null,
    /** Chamado quando o GitHub recusa o token (401): expirado ou revogado. */
    private readonly aoRecusar?: () => void,
  ) {}

  private async req<T>(
    metodo: string,
    rota: string,
    corpo?: unknown,
    aceitar = 'application/vnd.github+json',
    aoResponder?: (cabecalhos: Headers) => void,
  ): Promise<T> {
    const r = await fetch(`${this.enderecos.api}${rota}`, {
      method: metodo,
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      headers: {
        Accept: aceitar,
        'User-Agent': 'Bayeux',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(corpo !== undefined ? { body: JSON.stringify(corpo) } : {}),
    });
    aoResponder?.(r.headers);
    if (r.status === 204) return undefined as T;
    const texto = await r.text();
    if (!r.ok) {
      let mensagem = texto.slice(0, 300);
      try {
        const j = JSON.parse(texto) as { message?: string; errors?: { message?: string }[] };
        mensagem =
          [j.message, ...(j.errors ?? []).map((e) => e.message)].filter(Boolean).join(' — ') ||
          mensagem;
      } catch {
        // corpo não é JSON
      }
      if (r.status === 401 && this.token) {
        this.aoRecusar?.();
        throw new ErroGithub(TOKEN_RECUSADO, 401);
      }
      throw new ErroGithub(`GitHub respondeu ${r.status}: ${mensagem}`, r.status);
    }
    if (aceitar !== 'application/vnd.github+json') return texto as T;
    return (texto ? JSON.parse(texto) : undefined) as T;
  }

  /** `toleradas`: tipos de erro que não derrubam a chamada quando há `data` (resposta parcial). */
  private async graphql<T>(
    consulta: string,
    variaveis: Record<string, unknown>,
    toleradas: string[] = [],
  ): Promise<T> {
    return (await this.graphqlParcial<T>(consulta, variaveis, toleradas)).data;
  }

  /** Como `graphql`, devolvendo também os erros tolerados (com o caminho de cada um). */
  private async graphqlParcial<T>(
    consulta: string,
    variaveis: Record<string, unknown>,
    toleradas: string[] = [],
  ): Promise<{ data: T; erros: ErroGraphql[] }> {
    const r = await this.req<{
      data?: T;
      errors?: ErroGraphql[];
    }>('POST', '/graphql', { query: consulta, variables: variaveis });
    const graves = (r.errors ?? []).filter(
      (e) => !(r.data && e.type && toleradas.includes(e.type)),
    );
    if (graves.length)
      throw new ErroGithub(
        `GitHub (GraphQL): ${graves.map((e) => e.message).join(' — ')}`,
        200,
        graves.map((e) => e.type ?? 'DESCONHECIDO'),
      );
    return { data: r.data as T, erros: r.errors ?? [] };
  }

  // ── conta ───────────────────────────────────────────────────────────────

  async usuario(): Promise<{ login: string }> {
    const u = await this.req<{ login: string }>('GET', '/user');
    return { login: u.login };
  }

  /** Repositórios da conta: próprios, de colaboração e de organizações (a primeira página, 100). */
  async listarRepositorios(): Promise<{ repo: string; url: string; privado: boolean }[]> {
    const lista = await this.req<{ full_name: string; clone_url: string; private: boolean }[]>(
      'GET',
      '/user/repos?per_page=100&affiliation=owner,collaborator,organization_member',
    );
    return lista.map((r) => ({ repo: r.full_name, url: r.clone_url, privado: r.private }));
  }

  // ── login pelo navegador (device flow do GitHub App) ────────────────────

  async iniciarDispositivo(clientId: string): Promise<CodigoDispositivo> {
    const r = await fetch(`${this.enderecos.web}/login/device/code`, {
      method: 'POST',
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': 'Bayeux',
      },
      body: JSON.stringify({ client_id: clientId }),
    });
    const j = (await r.json().catch(() => ({}))) as {
      device_code?: string;
      user_code?: string;
      verification_uri?: string;
      expires_in?: number;
      interval?: number;
      error?: string;
      error_description?: string;
    };
    if (!r.ok || !j.device_code || !j.user_code || !j.verification_uri) {
      const motivo =
        j.error === 'device_flow_disabled'
          ? 'Ligue "Enable Device Flow" nas configurações do GitHub App.'
          : (j.error_description ?? j.error ?? `status ${r.status}`);
      throw new ErroGithub(`Não foi possível começar o login no GitHub: ${motivo}`, r.status);
    }
    return {
      deviceCode: j.device_code,
      userCode: j.user_code,
      url: j.verification_uri,
      expiraEmSegundos: j.expires_in ?? 900,
      intervaloSegundos: j.interval ?? 5,
    };
  }

  async trocarDispositivo(clientId: string, deviceCode: string): Promise<RespostaDispositivo> {
    let r: Response;
    try {
      r = await fetch(`${this.enderecos.web}/login/oauth/access_token`, {
        method: 'POST',
        signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'User-Agent': 'Bayeux',
        },
        body: JSON.stringify({
          client_id: clientId,
          device_code: deviceCode,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        }),
      });
    } catch (erro) {
      return { tipo: 'erro', mensagem: (erro as Error).message };
    }
    const j = (await r.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      interval?: number;
      error_description?: string;
    };
    if (j.access_token)
      return { tipo: 'token', token: j.access_token, expiraEmSegundos: j.expires_in ?? null };
    switch (j.error) {
      case 'authorization_pending':
        return { tipo: 'pendente' };
      case 'slow_down':
        return { tipo: 'devagar', intervaloSegundos: j.interval ?? 10 };
      case 'expired_token':
        return { tipo: 'expirado' };
      case 'access_denied':
        return { tipo: 'negado' };
      default:
        return { tipo: 'erro', mensagem: j.error_description ?? j.error ?? `status ${r.status}` };
    }
  }

  // ── pull requests ───────────────────────────────────────────────────────

  private paraPr(p: {
    number: number;
    html_url: string;
    state: string;
    merged_at?: string | null;
    merged?: boolean;
    head: { sha: string };
  }): PrGithub {
    const estado: EstadoPr =
      p.merged || p.merged_at ? 'mergeado' : p.state === 'closed' ? 'fechado' : 'aberto';
    return { numero: p.number, url: p.html_url, estado, sha: p.head.sha };
  }

  async criarPr(
    repo: string,
    dados: { titulo: string; corpo: string; head: string; base: string; rascunho?: boolean },
  ): Promise<PrGithub> {
    const [dono, nome] = separarRepo(repo);
    const p = await this.req<Parameters<ClienteGithub['paraPr']>[0]>(
      'POST',
      `/repos/${dono}/${nome}/pulls`,
      {
        title: dados.titulo,
        body: dados.corpo,
        head: dados.head,
        base: dados.base,
        ...(dados.rascunho ? { draft: true } : {}),
      },
    );
    return this.paraPr(p);
  }

  /** Tira o PR de rascunho ("Ready for review"): só pelo GraphQL (`markPullRequestReadyForReview`). */
  async marcarPronto(repo: string, numero: number): Promise<void> {
    const [dono, nome] = separarRepo(repo);
    const p = await this.req<{ node_id: string; draft?: boolean }>('GET', `/repos/${dono}/${nome}/pulls/${numero}`);
    if (p.draft === false) return;
    await this.graphql(
      'mutation MarcarPronto($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }',
      { id: p.node_id },
    );
  }

  /** Acrescenta responsáveis à issue (os que já estão ficam). */
  async atribuir(repo: string, numero: number, logins: string[]): Promise<void> {
    const [dono, nome] = separarRepo(repo);
    await this.req('POST', `/repos/${dono}/${nome}/issues/${numero}/assignees`, { assignees: logins });
  }

  /** Troca a descrição do PR (v0.12: a seção "Parte de:" com os PRs dos outros repositórios). */
  async atualizarPr(repo: string, numero: number, corpo: string): Promise<void> {
    const [dono, nome] = separarRepo(repo);
    await this.req('PATCH', `/repos/${dono}/${nome}/pulls/${numero}`, { body: corpo });
  }

  /** PR aberto (ou o mais recente) da branch. */
  async prDaBranch(repo: string, branch: string): Promise<PrGithub | null> {
    const [dono, nome] = separarRepo(repo);
    const lista = await this.req<Parameters<ClienteGithub['paraPr']>[0][]>(
      'GET',
      `/repos/${dono}/${nome}/pulls?state=all&per_page=5&head=${encodeURIComponent(`${decodeURIComponent(dono)}:${branch}`)}`,
    );
    const aberto = lista.find((p) => p.state === 'open') ?? lista[0];
    return aberto ? this.paraPr(aberto) : null;
  }

  async lerPr(repo: string, numero: number): Promise<PrGithub> {
    const [dono, nome] = separarRepo(repo);
    return this.paraPr(await this.req('GET', `/repos/${dono}/${nome}/pulls/${numero}`));
  }

  // ── CI ──────────────────────────────────────────────────────────────────

  /** Check-runs (GitHub Actions e apps) e status de commit de um sha. */
  async checks(repo: string, sha: string): Promise<ChecksGithub> {
    const [dono, nome] = separarRepo(repo);
    const runs = await this.req<{
      check_runs: {
        id: number;
        name: string;
        status: string;
        conclusion: string | null;
        html_url: string | null;
        details_url?: string | null;
      }[];
    }>('GET', `/repos/${dono}/${nome}/commits/${encodeURIComponent(sha)}/check-runs?per_page=100`);
    const status = await this.req<{
      statuses: { context: string; state: string; target_url: string | null }[];
    }>('GET', `/repos/${dono}/${nome}/commits/${encodeURIComponent(sha)}/status`);
    const checks: CheckCi[] = [];
    const jobsComFalha: ChecksGithub['jobsComFalha'] = [];
    for (const c of runs.check_runs ?? []) {
      let estado: CheckCi['estado'];
      if (c.status !== 'completed') estado = 'pendente';
      else if (c.conclusion && ESTADOS_FALHA.has(c.conclusion)) estado = 'falhou';
      else if (c.conclusion === 'success') estado = 'passou';
      else estado = 'neutro';
      checks.push({ nome: c.name, estado, url: c.html_url ?? null });
      // No GitHub Actions, o id do check-run é o id do job.
      if (estado === 'falhou') jobsComFalha.push({ nome: c.name, jobId: c.id });
    }
    for (const s of status.statuses ?? []) {
      const estado: CheckCi['estado'] =
        s.state === 'pending' ? 'pendente' : s.state === 'success' ? 'passou' : 'falhou';
      checks.push({ nome: s.context, estado, url: s.target_url });
    }
    return { checks, jobsComFalha };
  }

  /** Fim do log de um job do Actions (até 20 KB). */
  async logDoJob(repo: string, jobId: number): Promise<string> {
    const [dono, nome] = separarRepo(repo);
    const texto = await this.req<string>(
      'GET',
      `/repos/${dono}/${nome}/actions/jobs/${jobId}/logs`,
      undefined,
      'application/vnd.github.v3.raw',
    );
    return texto.length > LIMITE_LOG ? texto.slice(-LIMITE_LOG) : texto;
  }

  // ── issues ──────────────────────────────────────────────────────────────

  private paraIssue(repo: string, i: RespostaIssue): IssueGithub {
    return {
      repo,
      numero: i.number,
      titulo: i.title,
      corpo: i.body ?? '',
      url: i.html_url,
      autor: i.user?.login ?? 'desconhecido',
      associacao: i.author_association ?? 'NONE',
      rotulos: (i.labels ?? [])
        .map((l) => (typeof l === 'string' ? l : (l.name ?? '')))
        .filter(Boolean),
      milestone: i.milestone?.title ?? null,
      responsaveis: (i.assignees ?? []).map((a) => a.login),
      ...(i.created_at ? { criadaEm: i.created_at } : {}),
    };
  }

  async issues(
    repo: string,
    filtro: { label?: string; milestone?: string; responsavel?: string },
  ): Promise<IssueGithub[]> {
    const [dono, nome] = separarRepo(repo);
    const q = new URLSearchParams({ state: 'open', per_page: '100' });
    if (filtro.label) q.set('labels', filtro.label);
    if (filtro.responsavel) q.set('assignee', filtro.responsavel);
    if (filtro.milestone) {
      if (/^\d+$/.test(filtro.milestone)) q.set('milestone', filtro.milestone);
      else {
        const marcos = await this.req<{ number: number; title: string }[]>(
          'GET',
          `/repos/${dono}/${nome}/milestones?state=open&per_page=100`,
        );
        const achado = marcos.find(
          (m) => m.title.toLowerCase() === filtro.milestone!.toLowerCase(),
        );
        if (!achado) return [];
        q.set('milestone', String(achado.number));
      }
    }
    const lista = await this.req<RespostaIssue[]>(
      'GET',
      `/repos/${dono}/${nome}/issues?${q.toString()}`,
    );
    // A API de issues também devolve PRs.
    return lista.filter((i) => !i.pull_request).map((i) => this.paraIssue(repo, i));
  }

  async issue(repo: string, numero: number): Promise<IssueGithub> {
    const [dono, nome] = separarRepo(repo);
    return this.paraIssue(
      repo,
      await this.req<RespostaIssue>('GET', `/repos/${dono}/${nome}/issues/${numero}`),
    );
  }

  /**
   * Roda uma consulta sobre `projectV2(number:)` do dono do Project: `@me` é o usuário do token (`viewer`); o resto
   * tenta organização e, se o GitHub não achar, usuário (`user(login:)`). Devolve `null` se o Project não existe.
   */
  private async doProject<T>(
    nome: string,
    project: string,
    selecao: string,
    declaracoes = '',
    variaveis: Record<string, unknown> = {},
  ): Promise<T | null> {
    const [dono, numeroTexto] = project.split('/');
    const n = Number(numeroTexto);
    if (!dono || !Number.isInteger(n)) throw new ErroGithub(`Project inválido: ${project}`, 400);
    const decl = `$n: Int!${declaracoes ? `, ${declaracoes}` : ''}`;
    if (dono === '@me') {
      const r = await this.graphql<{ viewer: { projectV2: T | null } }>(
        `query ${nome}(${decl}) { viewer { projectV2(number: $n) { ${selecao} } } }`,
        { n, ...variaveis },
      );
      return r.viewer.projectV2;
    }
    try {
      const r = await this.graphql<{ organization: { projectV2: T | null } | null }>(
        `query ${nome}($o: String!, ${decl}) { organization(login: $o) { projectV2(number: $n) { ${selecao} } } }`,
        { o: dono, n, ...variaveis },
      );
      if (r.organization?.projectV2) return r.organization.projectV2;
    } catch (erro) {
      if (!naoAchou(erro)) throw erro;
    }
    try {
      const r = await this.graphql<{ user: { projectV2: T | null } | null }>(
        `query ${nome}($o: String!, ${decl}) { user(login: $o) { projectV2(number: $n) { ${selecao} } } }`,
        { o: dono, n, ...variaveis },
      );
      return r.user?.projectV2 ?? null;
    } catch (erro) {
      if (!naoAchou(erro)) throw erro;
      return null;
    }
  }

  private naoEncontrado(project: string): ErroGithub {
    return new ErroGithub(
      `Project ${project} não encontrado (ou o token não tem acesso a Projects: use um token com read:project).`,
      404,
    );
  }

  /** Campos, visões e permissão de escrita de um Project (v2). */
  async lerProject(project: string): Promise<ProjectLido> {
    type Campo = {
      __typename: string;
      id: string;
      name: string;
      dataType?: string;
      options?: { id: string; name: string }[];
    };
    const p = await this.doProject<{
      id: string;
      title: string;
      url: string;
      viewerCanUpdate: boolean;
      fields: { nodes: (Campo | null)[] };
      views: { nodes: ({ number: number; name: string; filter: string | null } | null)[] };
    }>(
      'LerProject',
      project,
      `id title url viewerCanUpdate
      fields(first: 50) { nodes { __typename
        ... on ProjectV2Field { id name dataType }
        ... on ProjectV2SingleSelectField { id name dataType options { id name } }
        ... on ProjectV2IterationField { id name dataType }
      } }
      views(first: 20) { nodes { number name filter } }`,
    );
    if (!p) throw this.naoEncontrado(project);
    const campos: CampoBoard[] = p.fields.nodes
      .filter((c): c is Campo => !!c?.id)
      .map((c) => {
        const tipo: CampoBoard['tipo'] =
          c.__typename === 'ProjectV2SingleSelectField'
            ? 'single_select'
            : c.dataType === 'DATE'
              ? 'date'
              : c.dataType === 'NUMBER'
                ? 'number'
                : c.dataType === 'TEXT'
                  ? 'text'
                  : 'outro';
        return {
          id: c.id,
          nome: c.name,
          tipo,
          opcoes: (c.options ?? []).map((o) => ({ id: o.id, nome: o.name })),
        };
      });
    const status = campos.find(
      (c) => c.tipo === 'single_select' && c.nome.toLowerCase() === 'status',
    );
    return {
      id: p.id,
      titulo: p.title,
      url: p.url,
      podeEscrever: p.viewerCanUpdate,
      campoStatus: status ? { id: status.id, opcoes: status.opcoes } : null,
      campos,
      visoes: p.views.nodes
        .filter((v): v is NonNullable<typeof v> => !!v)
        .map((v) => ({ numero: v.number, nome: v.name, filtro: v.filter ?? '' })),
    };
  }

  /**
   * Itens (issues) de um GitHub Project (v2) de organização (`org/12`), de usuário (`login/3`) ou do token (`@me/3`).
   * Os filtros vão para o GitHub na mesma sintaxe da busca do board (boards grandes têm milhares de itens), e as
   * páginas são lidas até `MAX_ITENS_PROJECT`; `cortado` diz se sobrou item depois disso.
   */
  async itensDoProject(
    project: string,
    filtro: FiltroDoProject = {},
  ): Promise<{ itens: ItemProject[]; cortado: boolean }> {
    type Pagina = {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: (NoDoItem | null)[];
    };
    const q = consultaDoProject(filtro);
    const nos: (NoDoItem | null)[] = [];
    let cursor: string | null = null;
    let cortado = false;
    for (;;) {
      const r: { items: Pagina } | null = await this.doProject<{ items: Pagina }>(
        'ItensDoProject',
        project,
        `items(first: 100, after: $c, query: $q) { pageInfo { hasNextPage endCursor } nodes { ${CAMPOS_DO_ITEM} } }`,
        '$c: String, $q: String',
        { c: cursor, q },
      );
      if (!r) throw this.naoEncontrado(project);
      nos.push(...r.items.nodes);
      if (!r.items.pageInfo.hasNextPage || !r.items.pageInfo.endCursor) break;
      if (nos.length >= MAX_ITENS_PROJECT) {
        cortado = true;
        break;
      }
      cursor = r.items.pageInfo.endCursor;
    }
    return { itens: nos.map(paraItem).filter((i): i is ItemProject => !!i), cortado };
  }

  /**
   * Relê itens pelo id (polling do board), em lotes de 100. `ausentes` são os ids que o GitHub disse não achar
   * (`NOT_FOUND`); `semAcesso`, os que ele não mostrou por outro motivo (`FORBIDDEN`, SAML...): esses não contam
   * como fora do board.
   */
  async itensPorIds(
    itemIds: string[],
  ): Promise<{ itens: ItemProject[]; ausentes: string[]; semAcesso: string[] }> {
    const itens: ItemProject[] = [];
    const ausentes: string[] = [];
    const semAcesso: string[] = [];
    for (let i = 0; i < itemIds.length; i += 100) {
      const lote = itemIds.slice(i, i + 100);
      const { data, erros } = await this.graphqlParcial<{ nodes: (NoDoItem | null)[] }>(
        `query ItensPorIds($ids: [ID!]!) { nodes(ids: $ids) { ... on ProjectV2Item { ${CAMPOS_DO_ITEM} } } }`,
        { ids: lote },
        ['NOT_FOUND', 'FORBIDDEN'],
      );
      const outros = erros.filter((e) => e.type !== 'NOT_FOUND');
      const indiceDe = (e: ErroGraphql) => (typeof e.path?.[1] === 'number' ? e.path[1] : null);
      const bloqueados = new Set(outros.map(indiceDe));
      lote.forEach((id, k) => {
        const no = data.nodes[k] ?? null;
        const item = paraItem(no);
        if (item) itens.push(item);
        else if (no) return;
        // Erro sem caminho que não é NOT_FOUND: não dá para saber qual sumiu, então nenhum sumiu.
        else if (bloqueados.has(k) || bloqueados.has(null)) semAcesso.push(id);
        else ausentes.push(id);
      });
    }
    return { itens, ausentes, semAcesso };
  }

  /**
   * Itens das issues no Project `projectId` (node id), lidos pela issue: não percorre o board, então serve para
   * boards de qualquer tamanho. `filhas` traz as sub-issues abertas de cada issue (`repo#numero` em minúsculas).
   * Issue ou repositório que o GitHub não acha fica sem item; os que ele não mostra por outro motivo (`FORBIDDEN`,
   * SAML) também, e vêm em `semAcesso`. Itens arquivados não contam.
   */
  async itensDasIssues(
    projectId: string,
    issues: { repo: string; numero: number }[],
  ): Promise<{
    itens: ItemProject[];
    filhas: Map<string, { repo: string; numero: number }[]>;
    semAcesso: { repo: string; numero: number }[];
  }> {
    type NoIssue = {
      issue: {
        projectItems: { nodes: (NoDoItemComProject | null)[] };
        subIssues?: {
          nodes: ({
            number: number;
            state: string;
            repository: { nameWithOwner: string };
          } | null)[];
        };
      } | null;
    } | null;
    const itens: ItemProject[] = [];
    const filhas = new Map<string, { repo: string; numero: number }[]>();
    const semAcesso: { repo: string; numero: number }[] = [];
    const unicas = [
      ...new Map(issues.map((i) => [`${i.repo.toLowerCase()}#${i.numero}`, i])).values(),
    ];
    for (let i = 0; i < unicas.length; i += 25) {
      const lote = unicas.slice(i, i + 25);
      const variaveis: Record<string, unknown> = {};
      const declaracoes: string[] = [];
      const selecoes = lote.map((x, k) => {
        const [dono, nome] = x.repo.split('/');
        variaveis[`o${k}`] = dono;
        variaveis[`r${k}`] = nome;
        variaveis[`n${k}`] = x.numero;
        declaracoes.push(`$o${k}: String!, $r${k}: String!, $n${k}: Int!`);
        return `i${k}: repository(owner: $o${k}, name: $r${k}) { issue(number: $n${k}) {
          projectItems(first: 20, includeArchived: false) { nodes { project { id } ${CAMPOS_DO_ITEM} } }
          subIssues(first: 50) { nodes { number state repository { nameWithOwner } } } } }`;
      });
      const { data, erros } = await this.graphqlParcial<Record<string, NoIssue>>(
        `query ItensDasIssues(${declaracoes.join(', ')}) { ${selecoes.join('\n')} }`,
        variaveis,
        ['NOT_FOUND', 'FORBIDDEN'],
      );
      const bloqueadas = new Set(
        erros.filter((e) => e.type !== 'NOT_FOUND').map((e) => String(e.path?.[0] ?? '')),
      );
      lote.forEach((x, k) => {
        const issue = data?.[`i${k}`]?.issue;
        if (!issue) {
          if (bloqueadas.has(`i${k}`) || bloqueadas.has('')) semAcesso.push(x);
          return;
        }
        for (const no of issue.projectItems.nodes) {
          if (no?.project?.id !== projectId) continue;
          const item = paraItem(no);
          if (item) itens.push(item);
        }
        filhas.set(
          `${x.repo.toLowerCase()}#${x.numero}`,
          (issue.subIssues?.nodes ?? [])
            .filter((f): f is NonNullable<typeof f> => !!f && f.state === 'OPEN')
            .map((f) => ({ repo: f.repository.nameWithOwner, numero: f.number })),
        );
      });
    }
    return { itens, filhas, semAcesso };
  }

  /** Cria a issue (REST) e devolve o número, o link e o id global para as mutações do board. */
  async criarIssue(
    repo: string,
    dados: {
      titulo: string;
      corpo: string;
      labels: string[];
      responsaveis: string[];
      milestone: number | null;
    },
  ): Promise<{ numero: number; url: string; issueId: string }> {
    const [dono, nome] = separarRepo(repo);
    const r = await this.req<{ number: number; html_url: string; node_id: string }>(
      'POST',
      `/repos/${dono}/${nome}/issues`,
      {
        title: dados.titulo,
        body: dados.corpo,
        labels: dados.labels,
        assignees: dados.responsaveis,
        ...(dados.milestone !== null ? { milestone: dados.milestone } : {}),
      },
    );
    return { numero: r.number, url: r.html_url, issueId: r.node_id };
  }

  /** Põe a issue no board e devolve o id do item. */
  async adicionarAoProject(projectId: string, issueId: string): Promise<string> {
    const r = await this.graphql<{ addProjectV2ItemById: { item: { id: string } } }>(
      `mutation AdicionarAoProject($projectId: ID!, $contentId: ID!) {
        addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) { item { id } } }`,
      { projectId, contentId: issueId },
    );
    return r.addProjectV2ItemById.item.id;
  }

  /** Escreve um campo do item; `null` limpa o valor. */
  async atualizarCampo(
    projectId: string,
    itemId: string,
    campo: CampoBoard,
    valor: string | number | null,
  ): Promise<void> {
    if (valor === null) {
      await this.graphql(
        `mutation LimparCampo($projectId: ID!, $itemId: ID!, $fieldId: ID!) {
          clearProjectV2ItemFieldValue(input: { projectId: $projectId, itemId: $itemId, fieldId: $fieldId }) { projectV2Item { id } } }`,
        { projectId, itemId, fieldId: campo.id },
      );
      return;
    }
    let v: Record<string, unknown>;
    if (campo.tipo === 'single_select') {
      const opcao = campo.opcoes.find((o) => o.nome === String(valor));
      if (!opcao) throw new ErroGithub(`O campo ${campo.nome} não tem a opção "${valor}".`, 422);
      v = { singleSelectOptionId: opcao.id };
    } else if (campo.tipo === 'date') v = { date: String(valor) };
    else if (campo.tipo === 'number') v = { number: Number(valor) };
    else if (campo.tipo === 'text') v = { text: String(valor) };
    else throw new ErroGithub(`O campo ${campo.nome} não pode ser editado pelo Bayeux.`, 422);
    await this.graphql(
      `mutation AtualizarCampo($projectId: ID!, $itemId: ID!, $fieldId: ID!, $valor: ProjectV2FieldValue!) {
        updateProjectV2ItemFieldValue(input: { projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: $valor }) { projectV2Item { id } } }`,
      { projectId, itemId, fieldId: campo.id, valor: v },
    );
  }

  async adicionarSubIssue(paiIssueId: string, filhaIssueId: string): Promise<void> {
    await this.graphql(
      `mutation AdicionarSubIssue($issueId: ID!, $subIssueId: ID!) {
        addSubIssue(input: { issueId: $issueId, subIssueId: $subIssueId }) { issue { id } } }`,
      { issueId: paiIssueId, subIssueId: filhaIssueId },
    );
  }

  async labelsDoRepo(repo: string): Promise<{ nome: string; cor: string; descricao: string }[]> {
    const [dono, nome] = separarRepo(repo);
    const l = await this.req<{ name: string; color: string; description: string | null }[]>(
      'GET',
      `/repos/${dono}/${nome}/labels?per_page=100`,
    );
    return l.map((x) => ({ nome: x.name, cor: x.color, descricao: x.description ?? '' }));
  }

  async milestonesDoRepo(repo: string): Promise<{ numero: number; titulo: string }[]> {
    const [dono, nome] = separarRepo(repo);
    const l = await this.req<{ number: number; title: string }[]>(
      'GET',
      `/repos/${dono}/${nome}/milestones?state=open&per_page=100`,
    );
    return l.map((x) => ({ numero: x.number, titulo: x.title }));
  }

  /** Modelos em markdown de `.github/ISSUE_TEMPLATE` (nome e labels do front matter); sem a pasta, lista vazia. */
  async modelosDeIssue(repo: string): Promise<ModeloDeIssue[]> {
    const [dono, nome] = separarRepo(repo);
    const base = `/repos/${dono}/${nome}/contents/.github/ISSUE_TEMPLATE`;
    let arquivos: { name: string; type: string }[];
    try {
      arquivos = await this.req<{ name: string; type: string }[]>('GET', base);
    } catch (erro) {
      if (erro instanceof ErroGithub && erro.status === 404) return [];
      throw erro;
    }
    const modelos: ModeloDeIssue[] = [];
    for (const a of Array.isArray(arquivos) ? arquivos : []) {
      if (a.type !== 'file' || !/\.md$/i.test(a.name)) continue;
      const f = await this.req<{ content: string }>('GET', `${base}/${encodeURIComponent(a.name)}`);
      const texto = Buffer.from(f.content, 'base64').toString('utf8');
      const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(texto);
      const campo = (k: string) =>
        new RegExp(`^${k}:\\s*(.*)$`, 'm').exec(fm?.[1] ?? '')?.[1]?.trim();
      const unquote = (v: string | undefined) => (v ?? '').replace(/^["']|["']$/g, '');
      modelos.push({
        nome: unquote(campo('name')) || a.name.replace(/\.md$/i, ''),
        corpo: fm ? fm[2]! : texto,
        labels: unquote(campo('labels'))
          .split(',')
          .map((l) => l.trim())
          .filter(Boolean),
      });
    }
    return modelos;
  }

  /** Escopos do token (`X-OAuth-Scopes`); `null` se o GitHub não informar (token fine-grained ou de App). */
  async escopos(): Promise<string[] | null> {
    let cabecalho: string | null = null;
    await this.req('GET', '/user', undefined, undefined, (h) => {
      cabecalho = h.get('x-oauth-scopes');
    });
    if (cabecalho === null) return null;
    return (cabecalho as string)
      .split(',')
      .map((e) => e.trim())
      .filter(Boolean);
  }

  async garantirLabel(repo: string, nome: string, cor: string, descricao: string): Promise<void> {
    const [dono, nomeRepo] = separarRepo(repo);
    try {
      await this.req('POST', `/repos/${dono}/${nomeRepo}/labels`, {
        name: nome,
        color: cor,
        description: descricao,
      });
    } catch (erro) {
      // 422 = já existe.
      if (!(erro instanceof ErroGithub && erro.status === 422)) throw erro;
    }
  }

  async adicionarLabels(repo: string, numero: number, labels: string[]): Promise<void> {
    const [dono, nome] = separarRepo(repo);
    await this.req('POST', `/repos/${dono}/${nome}/issues/${numero}/labels`, { labels });
  }

  async removerLabel(repo: string, numero: number, label: string): Promise<void> {
    const [dono, nome] = separarRepo(repo);
    try {
      await this.req(
        'DELETE',
        `/repos/${dono}/${nome}/issues/${numero}/labels/${encodeURIComponent(label)}`,
      );
    } catch (erro) {
      if (!(erro instanceof ErroGithub && erro.status === 404)) throw erro;
    }
  }

  async comentar(repo: string, numero: number, texto: string): Promise<void> {
    const [dono, nome] = separarRepo(repo);
    await this.req('POST', `/repos/${dono}/${nome}/issues/${numero}/comments`, { body: texto });
  }

  // ── o PR no app ─────────────────────────────────────────────────────────

  async cabecalhoPr(repo: string, numero: number): Promise<CabecalhoPrGithub> {
    const [dono, nome] = separarRepo(repo);
    const p = await this.req<
      Parameters<ClienteGithub['paraPr']>[0] & {
        title: string;
        body: string | null;
        draft?: boolean;
        user: { login: string } | null;
        head: { sha: string; ref: string };
        base: { ref: string };
      }
    >('GET', `/repos/${dono}/${nome}/pulls/${numero}`);
    return {
      ...this.paraPr(p),
      titulo: p.title,
      corpo: p.body ?? '',
      rascunho: p.draft === true,
      autor: p.user?.login ?? '',
      head: p.head.ref,
      base: p.base.ref,
    };
  }

  async commitsDoPr(repo: string, numero: number): Promise<CommitPr[]> {
    const [dono, nome] = separarRepo(repo);
    const lista = await this.req<
      {
        sha: string;
        html_url: string;
        author: { login: string } | null;
        commit: { message: string; author: { name?: string; date?: string } | null };
      }[]
    >('GET', `/repos/${dono}/${nome}/pulls/${numero}/commits?per_page=100`);
    return lista.map((c) => ({
      sha: c.sha,
      mensagem: c.commit.message,
      autor: c.author?.login ?? c.commit.author?.name ?? '',
      em: c.commit.author?.date ?? null,
      url: c.html_url,
    }));
  }

  async arquivosDoPr(repo: string, numero: number): Promise<ArquivoPr[]> {
    const [dono, nome] = separarRepo(repo);
    const lista = await this.req<
      { filename: string; status: string; additions: number; deletions: number }[]
    >('GET', `/repos/${dono}/${nome}/pulls/${numero}/files?per_page=100`);
    return lista.map((a) => ({
      caminho: a.filename,
      situacao: a.status,
      adicoes: a.additions,
      remocoes: a.deletions,
    }));
  }

  async revisoesDoPr(repo: string, numero: number): Promise<RevisaoGithub[]> {
    const [dono, nome] = separarRepo(repo);
    const lista = await this.req<
      {
        id: number;
        user: { login: string } | null;
        state: string;
        body: string | null;
        submitted_at?: string | null;
        html_url: string;
        author_association?: string;
      }[]
    >('GET', `/repos/${dono}/${nome}/pulls/${numero}/reviews?per_page=100`);
    return lista.map((r) => ({
      id: r.id,
      autor: r.user?.login ?? '',
      associacao: r.author_association ?? 'NONE',
      estado: ESTADO_REVISAO[r.state] ?? 'comentario',
      corpo: r.body ?? '',
      em: r.submitted_at ?? null,
      url: r.html_url,
    }));
  }

  /** Comentários nas linhas do código e na conversa do PR, em ordem de data. */
  async comentariosDoPr(repo: string, numero: number): Promise<ComentarioGithub[]> {
    const [dono, nome] = separarRepo(repo);
    const [linhas, conversa] = await Promise.all([
      this.req<
        {
          id: number;
          user: { login: string } | null;
          body: string;
          created_at: string;
          html_url: string;
          path: string;
          line?: number | null;
          original_line?: number | null;
          in_reply_to_id?: number;
          author_association?: string;
        }[]
      >('GET', `/repos/${dono}/${nome}/pulls/${numero}/comments?per_page=100`),
      this.req<
        {
          id: number;
          user: { login: string } | null;
          body: string | null;
          created_at: string;
          html_url: string;
          author_association?: string;
        }[]
      >('GET', `/repos/${dono}/${nome}/issues/${numero}/comments?per_page=100`),
    ]);
    const todos: ComentarioGithub[] = [
      ...linhas.map((c) => ({
        id: c.id,
        tipo: 'linha' as const,
        autor: c.user?.login ?? '',
        associacao: c.author_association ?? 'NONE',
        corpo: c.body,
        em: c.created_at,
        url: c.html_url,
        caminho: c.path,
        linha: c.line ?? c.original_line ?? null,
        respostaA: c.in_reply_to_id ?? null,
      })),
      ...conversa.map((c) => ({
        id: c.id,
        tipo: 'conversa' as const,
        autor: c.user?.login ?? '',
        associacao: c.author_association ?? 'NONE',
        corpo: c.body ?? '',
        em: c.created_at,
        url: c.html_url,
        caminho: null,
        linha: null,
        respostaA: null,
      })),
    ];
    return todos.sort((a, b) => (a.em ?? '').localeCompare(b.em ?? ''));
  }

  /** Resposta no fio de um comentário de linha. */
  async responderComentarioDeLinha(
    repo: string,
    numero: number,
    comentarioId: number,
    texto: string,
  ): Promise<void> {
    const [dono, nome] = separarRepo(repo);
    await this.req(
      'POST',
      `/repos/${dono}/${nome}/pulls/${numero}/comments/${comentarioId}/replies`,
      { body: texto },
    );
  }
}

interface RespostaIssue {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  user: { login: string } | null;
  author_association?: string;
  labels?: (string | { name?: string })[];
  milestone?: { title: string } | null;
  assignees?: { login: string }[];
  pull_request?: unknown;
  created_at?: string;
}
