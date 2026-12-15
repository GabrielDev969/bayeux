import type { ArquivoPr, CheckCi, CommitPr, EstadoPr, EstadoRevisao } from '@bayeux/core';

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

  private async graphql<T>(consulta: string, variaveis: Record<string, unknown>): Promise<T> {
    const r = await this.req<{ data?: T; errors?: { message: string; type?: string }[] }>(
      'POST',
      '/graphql',
      { query: consulta, variables: variaveis },
    );
    if (r.errors?.length)
      throw new ErroGithub(`GitHub (GraphQL): ${r.errors.map((e) => e.message).join(' — ')}`, 200);
    return r.data as T;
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
    dados: { titulo: string; corpo: string; head: string; base: string },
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
      },
    );
    return this.paraPr(p);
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
   * Issues abertas de um GitHub Project (v2) de organização (`org/12`) ou do usuário (`@me/3`). Os filtros vão
   * para o GitHub na mesma sintaxe da busca do board (boards grandes têm milhares de itens), e as páginas são
   * lidas até `MAX_ITENS_PROJECT`; `cortado` diz se sobrou item depois disso.
   */
  async issuesDoProject(
    project: string,
    filtro: FiltroDoProject = {},
  ): Promise<{ issues: IssueGithub[]; cortado: boolean }> {
    const [dono, numeroTexto] = project.split('/');
    const numero = Number(numeroTexto);
    const campos = `items(first: 100, after: $c, query: $q) { pageInfo { hasNextPage endCursor } nodes { content { __typename ... on Issue {
      number title body url state authorAssociation
      author { login }
      repository { nameWithOwner }
      labels(first: 20) { nodes { name } }
      milestone { title }
      assignees(first: 10) { nodes { login } }
    } } } }`;
    type No = {
      content: {
        __typename: string;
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
      } | null;
    };
    type Pagina = { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: No[] };
    const q = consultaDoProject(filtro);
    const nos: No[] = [];
    let cursor: string | null = null;
    let cortado = false;
    for (;;) {
      let pagina: Pagina;
      if (dono === '@me') {
        const r = await this.graphql<{ viewer: { projectV2: { items: Pagina } | null } }>(
          `query($n: Int!, $c: String, $q: String) { viewer { projectV2(number: $n) { ${campos} } } }`,
          { n: numero, c: cursor, q },
        );
        if (!r.viewer.projectV2) throw new ErroGithub(`Project ${project} não encontrado.`, 404);
        pagina = r.viewer.projectV2.items;
      } else {
        const r = await this.graphql<{
          organization: { projectV2: { items: Pagina } | null } | null;
        }>(
          `query($o: String!, $n: Int!, $c: String, $q: String) { organization(login: $o) { projectV2(number: $n) { ${campos} } } }`,
          { o: dono, n: numero, c: cursor, q },
        );
        if (!r.organization?.projectV2)
          throw new ErroGithub(
            `Project ${project} não encontrado (ou o token não tem acesso a Projects: use um token com read:project).`,
            404,
          );
        pagina = r.organization.projectV2.items;
      }
      nos.push(...pagina.nodes);
      if (!pagina.pageInfo.hasNextPage || !pagina.pageInfo.endCursor) break;
      if (nos.length >= MAX_ITENS_PROJECT) {
        cortado = true;
        break;
      }
      cursor = pagina.pageInfo.endCursor;
    }
    const issues = nos
      .map((n) => n.content)
      .filter(
        (c): c is NonNullable<No['content']> =>
          !!c && c.__typename === 'Issue' && c.state === 'OPEN',
      )
      .map((c) => ({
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
      }));
    return { issues, cortado };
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
