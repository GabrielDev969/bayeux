import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * GitHub simulado para os testes da v0.9: login pelo navegador (device flow), usuário, PRs, checks,
 * logs, issues, labels, comentários e GraphQL de Projects. Também recebe o Telegram (`/bot<token>/...`)
 * e o ntfy (`/ntfy`). Tudo em memória, em 127.0.0.1.
 */

export interface PrFalso {
  /** `dono/nome` (v0.12: PRs de vários repositórios); sem ele, o PR vale para qualquer repositório. */
  repo?: string;
  number: number;
  title: string;
  body: string;
  head: string;
  base: string;
  state: 'open' | 'closed';
  merged: boolean;
  sha: string;
}

export interface IssueFalsa {
  repo: string;
  number: number;
  title: string;
  body: string;
  autor: string;
  associacao: string;
  labels: string[];
  milestone?: string;
  /** `created_at` da issue. */
  em?: string;
  /** Logins dos responsáveis. */
  responsaveis?: string[];
  /** Valor do campo Status no board (GitHub Project). */
  statusNoBoard?: string;
}

export interface CheckFalso {
  id: number;
  name: string;
  status: 'queued' | 'in_progress' | 'completed';
  conclusion: string | null;
}

export class GithubFalso {
  readonly token = 'ghu_token_valido_de_teste';
  readonly login = 'gabriel';
  url = '';
  private servidor: Server | null = null;
  /** Vezes que o access_token responde "pendente" antes de entregar o token. */
  pendentesNoLogin = 1;
  /** `expires_in` do token do login pelo navegador (GitHub App com expiração ligada); `null` = não expira. */
  expiraNoLogin: number | null = null;
  /** Simula o token expirado ou revogado: toda chamada autenticada responde 401. */
  tokenRevogado = false;
  prs: PrFalso[] = [];
  /** Repositórios da conta (`GET /user/repos`); `url` troca o link de clone (um remoto bare local no e2e). */
  repositoriosDaConta: { repo: string; privado: boolean; url?: string }[] = [];
  issues: IssueFalsa[] = [];
  labels = new Set<string>();
  /** Variáveis de cada consulta GraphQL de Project (a busca `q` e o cursor `c`). */
  consultasProject: Record<string, unknown>[] = [];
  /** Itens por página na busca do Project (o GitHub usa 100; os testes diminuem). */
  tamanhoPaginaProject = 100;
  comentarios: {
    repo: string;
    numero: number;
    texto: string;
    id?: number;
    autor?: string;
    em?: string;
  }[] = [];
  /** Revisões dos PRs (aprovou, pediu mudanças, comentou). */
  revisoes: {
    pr: number;
    id: number;
    autor: string;
    state: string;
    body: string;
    em?: string;
    associacao?: string;
  }[] = [];
  /** Comentários nas linhas do código (e as respostas no fio). */
  comentariosDeLinha: {
    associacao?: string;
    pr: number;
    id: number;
    autor: string;
    body: string;
    path: string;
    line: number;
    in_reply_to_id?: number;
    em?: string;
  }[] = [];
  arquivosDoPr: { filename: string; status: string; additions: number; deletions: number }[] = [
    { filename: 'src/cupom.ts', status: 'added', additions: 1, deletions: 0 },
  ];
  private proximoId = 5000;
  checks = new Map<string, CheckFalso[]>();
  logs = new Map<number, string>();
  telegram: { token: string; corpo: Record<string, unknown> }[] = [];
  ntfy: { autorizacao: string | undefined; corpo: Record<string, unknown> }[] = [];
  /** Sha da branch no remoto (o teste lê do repositório bare de `repo`). */
  shaDaBranch: (branch: string, repo?: string) => string = () => '0'.repeat(40);
  pedidos: string[] = [];
  /** Quantos `PATCH` de PR ainda respondem 500 (falha do GitHub no meio da publicação). */
  falharPatchDePr = 0;
  /** Repositórios (`dono/nome`) cuja lista de issues responde 500. */
  falharIssuesDe = new Set<string>();

  async iniciar(): Promise<void> {
    this.servidor = createServer((req, res) => void this.tratar(req, res));
    await new Promise<void>((r) => this.servidor!.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.servidor.address() as AddressInfo).port}`;
  }

  async parar(): Promise<void> {
    await new Promise<void>((r) => (this.servidor ? this.servidor.close(() => r()) : r()));
  }

  private async corpo(req: IncomingMessage): Promise<Record<string, unknown>> {
    const partes: Buffer[] = [];
    for await (const p of req) partes.push(p as Buffer);
    const texto = Buffer.concat(partes).toString('utf8');
    return texto ? (JSON.parse(texto) as Record<string, unknown>) : {};
  }

  private json(res: ServerResponse, status: number, dados: unknown): void {
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(dados));
  }

  private paraPr(repo: string, p: PrFalso) {
    return {
      number: p.number,
      title: p.title,
      body: p.body,
      html_url: `https://github.com/${repo}/pull/${p.number}`,
      state: p.state,
      merged: p.merged,
      merged_at: p.merged ? '2026-12-13T00:00:00Z' : null,
      head: { ref: p.head, sha: p.sha },
      base: { ref: p.base },
      draft: false,
      user: { login: this.login },
    };
  }

  private paraIssue(i: IssueFalsa) {
    return {
      number: i.number,
      title: i.title,
      body: i.body,
      html_url: `https://github.com/${i.repo}/issues/${i.number}`,
      user: { login: i.autor },
      author_association: i.associacao,
      labels: i.labels.map((name) => ({ name })),
      milestone: i.milestone ? { title: i.milestone, number: 1 } : null,
      assignees: [],
      ...(i.em ? { created_at: i.em } : {}),
    };
  }

  private async tratar(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x');
    const metodo = req.method ?? 'GET';
    const rota = url.pathname;
    this.pedidos.push(`${metodo} ${rota}${url.search}`);

    // Telegram e ntfy
    const tg = /^\/bot([^/]+)\/sendMessage$/.exec(rota);
    if (tg) {
      this.telegram.push({ token: tg[1]!, corpo: await this.corpo(req) });
      return this.json(res, 200, { ok: true });
    }
    if (rota === '/ntfy' && metodo === 'POST') {
      this.ntfy.push({ autorizacao: req.headers.authorization, corpo: await this.corpo(req) });
      return this.json(res, 200, { id: 'x' });
    }

    // Login pelo navegador
    if (rota === '/login/device/code') {
      const c = await this.corpo(req);
      if (c.client_id !== 'Iv1.teste')
        return this.json(res, 200, { error: 'incorrect_client_credentials' });
      return this.json(res, 200, {
        device_code: 'dc',
        user_code: 'ABCD-1234',
        verification_uri: 'https://github.com/login/device',
        expires_in: 900,
        interval: 1,
      });
    }
    if (rota === '/login/oauth/access_token') {
      if (this.pendentesNoLogin-- > 0)
        return this.json(res, 200, { error: 'authorization_pending' });
      return this.json(res, 200, {
        access_token: this.token,
        token_type: 'bearer',
        ...(this.expiraNoLogin ? { expires_in: this.expiraNoLogin } : {}),
      });
    }

    if (this.tokenRevogado || req.headers.authorization !== `Bearer ${this.token}`)
      return this.json(res, 401, { message: 'Bad credentials' });
    if (rota === '/user') return this.json(res, 200, { login: this.login });
    if (rota === '/user/repos')
      return this.json(
        res,
        200,
        this.repositoriosDaConta.map((r) => ({
          full_name: r.repo,
          clone_url: r.url ?? `https://github.com/${r.repo}.git`,
          private: r.privado,
        })),
      );

    if (rota === '/graphql') {
      const c = await this.corpo(req);
      this.consultasProject.push(c.variables as Record<string, unknown>);
      // A busca do board: `is:issue is:open assignee:x label:y status:z` (valores com aspas se tiverem espaço).
      const termos = [...String((c.variables as { q?: string })?.q ?? '').matchAll(/(\w+):("[^"]*"|\S+)/g)].map(
        (m) => [m[1]!, m[2]!.replace(/"/g, '').toLowerCase()] as const,
      );
      const passa = (i: IssueFalsa) =>
        termos.every(([k, v]) =>
          k === 'assignee'
            ? (i.responsaveis ?? []).some((r) => r.toLowerCase() === v)
            : k === 'label'
              ? i.labels.some((l) => l.toLowerCase() === v)
              : k === 'milestone'
                ? i.milestone?.toLowerCase() === v
                : k === 'status'
                  ? i.statusNoBoard?.toLowerCase() === v
                  : true,
        );
      const todos = this.issues.filter(passa);
      const inicio = Number((c.variables as { c?: string | null })?.c ?? 0);
      const pagina = todos.slice(inicio, inicio + this.tamanhoPaginaProject);
      const fim = inicio + pagina.length;
      const nos = pagina.map((i) => ({
        content: {
          __typename: 'Issue',
          number: i.number,
          title: i.title,
          body: i.body,
          url: `https://github.com/${i.repo}/issues/${i.number}`,
          state: 'OPEN',
          authorAssociation: i.associacao,
          author: { login: i.autor },
          repository: { nameWithOwner: i.repo },
          labels: { nodes: i.labels.map((name) => ({ name })) },
          milestone: i.milestone ? { title: i.milestone } : null,
          assignees: { nodes: (i.responsaveis ?? []).map((login) => ({ login })) },
        },
      }));
      const projeto = {
        items: { pageInfo: { hasNextPage: fim < todos.length, endCursor: String(fim) }, nodes: nos },
      };
      return this.json(res, 200, {
        data: String(c.query).includes('viewer')
          ? { viewer: { projectV2: projeto } }
          : { organization: { projectV2: projeto } },
      });
    }

    const m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)$/.exec(rota);
    if (!m) return this.json(res, 404, { message: 'Not Found' });
    const repo = `${m[1]}/${m[2]}`;
    const resto = m[3]!;
    const doRepo = (p: PrFalso) => !p.repo || p.repo === repo;

    if (resto === '/pulls' && metodo === 'POST') {
      const c = await this.corpo(req);
      const head = String(c.head);
      if (this.prs.some((p) => doRepo(p) && p.head === head && p.state === 'open'))
        return this.json(res, 422, {
          message: 'Validation Failed',
          errors: [{ message: 'A pull request already exists' }],
        });
      const pr: PrFalso = {
        repo,
        number: this.prs.length + 100,
        title: String(c.title),
        body: String(c.body),
        head,
        base: String(c.base),
        state: 'open',
        merged: false,
        sha: this.shaDaBranch(head, repo),
      };
      this.prs.push(pr);
      return this.json(res, 201, this.paraPr(repo, pr));
    }
    if (resto === '/pulls' && metodo === 'GET') {
      const head = url.searchParams.get('head')?.split(':')[1];
      return this.json(
        res,
        200,
        this.prs
          .filter((p) => doRepo(p) && (!head || p.head === head))
          .map((p) => this.paraPr(repo, { ...p, sha: this.shaDaBranch(p.head, repo) })),
      );
    }
    const pr = /^\/pulls\/(\d+)$/.exec(resto);
    if (pr) {
      const p = this.prs.find((x) => doRepo(x) && x.number === Number(pr[1]));
      if (p && metodo === 'PATCH') {
        if (this.falharPatchDePr > 0) {
          this.falharPatchDePr--;
          return this.json(res, 500, { message: 'Server Error' });
        }
        const c = await this.corpo(req);
        if (typeof c.body === 'string') p.body = c.body;
        if (typeof c.title === 'string') p.title = c.title;
      }
      return p
        ? this.json(res, 200, this.paraPr(repo, { ...p, sha: this.shaDaBranch(p.head, repo) }))
        : this.json(res, 404, { message: 'Not Found' });
    }
    const subPr = /^\/pulls\/(\d+)\/(commits|files|reviews|comments)$/.exec(resto);
    if (subPr) {
      const numero = Number(subPr[1]);
      const p = this.prs.find((x) => doRepo(x) && x.number === numero);
      if (!p) return this.json(res, 404, { message: 'Not Found' });
      const em = (e?: string) => e ?? '2026-12-14T10:00:00Z';
      switch (subPr[2]) {
        case 'commits':
          return this.json(res, 200, [
            {
              sha: this.shaDaBranch(p.head, repo),
              html_url: `https://github.com/${repo}/commit/${this.shaDaBranch(p.head, repo)}`,
              author: { login: this.login },
              commit: { message: p.title, author: { name: 'Gabriel', date: em() } },
            },
          ]);
        case 'files':
          return this.json(res, 200, this.arquivosDoPr);
        case 'reviews':
          return this.json(
            res,
            200,
            this.revisoes
              .filter((r) => r.pr === numero)
              .map((r) => ({
                id: r.id,
                user: { login: r.autor },
                author_association: r.associacao ?? 'MEMBER',
                state: r.state,
                body: r.body,
                submitted_at: em(r.em),
                html_url: `https://github.com/${repo}/pull/${numero}#review-${r.id}`,
              })),
          );
        case 'comments':
          return this.json(
            res,
            200,
            this.comentariosDeLinha
              .filter((c) => c.pr === numero)
              .map((c) => ({
                id: c.id,
                user: { login: c.autor },
                author_association: c.associacao ?? 'MEMBER',
                body: c.body,
                path: c.path,
                line: c.line,
                in_reply_to_id: c.in_reply_to_id,
                created_at: em(c.em),
                html_url: `https://github.com/${repo}/pull/${numero}#discussion_r${c.id}`,
              })),
          );
      }
    }
    const resposta = /^\/pulls\/(\d+)\/comments\/(\d+)\/replies$/.exec(resto);
    if (resposta && metodo === 'POST') {
      const c = await this.corpo(req);
      const original = this.comentariosDeLinha.find((x) => x.id === Number(resposta[2]));
      if (!original) return this.json(res, 404, { message: 'Not Found' });
      const id = this.proximoId++;
      this.comentariosDeLinha.push({
        pr: Number(resposta[1]),
        id,
        autor: this.login,
        body: String(c.body),
        path: original.path,
        line: original.line,
        in_reply_to_id: original.id,
        em: '2026-12-14T11:00:00Z',
      });
      return this.json(res, 201, { id });
    }
    const runs = /^\/commits\/([^/]+)\/check-runs$/.exec(resto);
    if (runs) {
      const lista = this.checks.get(runs[1]!) ?? [];
      return this.json(res, 200, {
        total_count: lista.length,
        check_runs: lista.map((c) => ({
          ...c,
          html_url: `https://github.com/${repo}/runs/${c.id}`,
        })),
      });
    }
    if (/^\/commits\/[^/]+\/status$/.test(resto))
      return this.json(res, 200, { state: 'pending', statuses: [] });
    const log = /^\/actions\/jobs\/(\d+)\/logs$/.exec(resto);
    if (log) {
      res.writeHead(200, { 'content-type': 'text/plain' }).end(this.logs.get(Number(log[1])) ?? '');
      return;
    }
    if (resto === '/issues' && metodo === 'GET') {
      if (this.falharIssuesDe.has(repo)) return this.json(res, 500, { message: 'Server Error' });
      const label = url.searchParams.get('labels');
      return this.json(
        res,
        200,
        this.issues
          .filter((i) => i.repo === repo && (!label || i.labels.includes(label)))
          .map((i) => this.paraIssue(i)),
      );
    }
    const issue = /^\/issues\/(\d+)$/.exec(resto);
    if (issue) {
      const i = this.issues.find((x) => x.repo === repo && x.number === Number(issue[1]));
      return i
        ? this.json(res, 200, this.paraIssue(i))
        : this.json(res, 404, { message: 'Not Found' });
    }
    if (resto === '/labels' && metodo === 'POST') {
      const c = await this.corpo(req);
      if (this.labels.has(String(c.name)))
        return this.json(res, 422, { message: 'Validation Failed' });
      this.labels.add(String(c.name));
      return this.json(res, 201, { name: c.name });
    }
    const labelsIssue = /^\/issues\/(\d+)\/labels(?:\/(.+))?$/.exec(resto);
    if (labelsIssue) {
      const i = this.issues.find((x) => x.repo === repo && x.number === Number(labelsIssue[1]));
      if (!i) return this.json(res, 404, { message: 'Not Found' });
      if (metodo === 'POST') {
        const c = await this.corpo(req);
        for (const l of c.labels as string[]) if (!i.labels.includes(l)) i.labels.push(l);
        return this.json(
          res,
          200,
          i.labels.map((name) => ({ name })),
        );
      }
      if (metodo === 'DELETE') {
        const nome = decodeURIComponent(labelsIssue[2] ?? '');
        if (!i.labels.includes(nome))
          return this.json(res, 404, { message: 'Label does not exist' });
        i.labels = i.labels.filter((l) => l !== nome);
        return this.json(
          res,
          200,
          i.labels.map((name) => ({ name })),
        );
      }
    }
    const comentario = /^\/issues\/(\d+)\/comments$/.exec(resto);
    if (comentario && metodo === 'POST') {
      const c = await this.corpo(req);
      const id = this.proximoId++;
      this.comentarios.push({
        repo,
        numero: Number(comentario[1]),
        texto: String(c.body),
        id,
        autor: this.login,
        em: '2026-12-14T11:00:00Z',
      });
      return this.json(res, 201, { id });
    }
    if (comentario && metodo === 'GET') {
      return this.json(
        res,
        200,
        this.comentarios
          .filter((x) => x.repo === repo && x.numero === Number(comentario[1]))
          .map((x, i) => ({
            id: x.id ?? i + 1,
            user: { login: x.autor ?? this.login },
            author_association: 'OWNER',
            body: x.texto,
            created_at: x.em ?? '2026-12-14T10:00:00Z',
            html_url: `https://github.com/${repo}/pull/${x.numero}#issuecomment-${x.id ?? i + 1}`,
          })),
      );
    }
    return this.json(res, 404, { message: 'Not Found' });
  }
}
