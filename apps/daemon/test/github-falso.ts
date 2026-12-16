import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { CampoBoard, VisaoBoard } from '@bayeux/core';

/**
 * GitHub simulado para os testes da v0.9: login pelo navegador (device flow), usuário, PRs (em rascunho e
 * "ready for review", v0.14), checks,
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
  /** PR em rascunho (v0.14); sem o campo, não é. */
  draft?: boolean;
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
  /** Issue fechada (o padrão é aberta). */
  fechada?: boolean;
  /** Issue pai nativa (sub-issues). */
  pai?: { repo: string; numero: number };
}

export interface ItemFalso {
  itemId: string;
  repo: string;
  numero: number;
  /** Valor por id do campo; o `valor` de single_select é o nome da opção. */
  valores: Record<string, { valor: string | null; atualizadoEm: string }>;
  atualizadoPor: string | null;
  /** Item arquivado no board. */
  arquivado?: boolean;
}

/** Project v2 simulado (v0.13): campos, visões e itens do board. */
export interface ProjectFalso {
  /** Login do dono (organização, ou usuário com `usuario`). */
  dono: string;
  numero: number;
  id: string;
  titulo: string;
  podeEscrever: boolean;
  usuario?: boolean;
  campos: CampoBoard[];
  visoes: VisaoBoard[];
  itens: ItemFalso[];
}

/** Monta o board igual ao do Wave Painel (org GroupWave-Painel-3-0, Project 1) e o registra no falso. */
export function boardDoPainel(falso: GithubFalso): ProjectFalso {
  const opcoes = (prefixo: string, nomes: string[]) =>
    nomes.map((nome) => ({ id: `${prefixo}-${nome.toLowerCase().replace(/\s+/g, '-')}`, nome }));
  const board: ProjectFalso = {
    dono: 'GroupWave-Painel-3-0',
    numero: 1,
    id: 'PVT_painel',
    titulo: 'Painel 3.0',
    podeEscrever: true,
    campos: [
      {
        id: 'F_status',
        nome: 'Status',
        tipo: 'single_select',
        opcoes: opcoes('st', ['Triage', 'Backlog', 'Refinement', 'Ready', 'In progress', 'In review', 'Done', 'Blocked']),
      },
      { id: 'F_priority', nome: 'Priority', tipo: 'single_select', opcoes: opcoes('pr', ['P0', 'P1', 'P2']) },
      { id: 'F_size', nome: 'Size', tipo: 'single_select', opcoes: opcoes('sz', ['XS', 'S', 'M', 'L', 'XL']) },
      { id: 'F_points', nome: 'Story points', tipo: 'number', opcoes: [] },
      { id: 'F_start', nome: 'Start date', tipo: 'date', opcoes: [] },
      { id: 'F_target', nome: 'Target date', tipo: 'date', opcoes: [] },
      { id: 'F_type', nome: 'Item Type', tipo: 'single_select', opcoes: opcoes('ty', ['Bug', 'Feature', 'Task']) },
    ],
    visoes: [{ numero: 3, nome: 'Ready', filtro: 'status:Ready assignee:@me' }],
    itens: [],
  };
  falso.projects.push(board);
  return board;
}

export interface CheckFalso {
  id: number;
  name: string;
  status: 'queued' | 'in_progress' | 'completed';
  conclusion: string | null;
}

const OPERACOES = new Set([
  'LerProject',
  'ItensDoProject',
  'ItensPorIds',
  'ItensDasIssues',
  'AdicionarAoProject',
  'AtualizarCampo',
  'LimparCampo',
  'AdicionarSubIssue',
  'MarcarPronto',
]);

function idDaIssue(repo: string, numero: number): string {
  return `I_${repo}#${numero}`;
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
  /** Projects v2 (v0.13); sem nenhum, o GraphQL antigo serve as `issues` como itens do board. */
  projects: ProjectFalso[] = [];
  /** Erro GraphQL (HTTP 200) que a consulta de Project de organização devolve, como SAML (`FORBIDDEN`). */
  erroDeOrganizacao: { type: string; message: string } | null = null;
  /** Mutações GraphQL recebidas, com as variáveis. */
  mutacoes: { nome: string; variaveis: Record<string, unknown> }[] = [];
  /** Buscas feitas nos itens de um Project (a variável `q`), na ordem. */
  consultas: string[] = [];
  /** Cabeçalho `X-OAuth-Scopes` de `GET /user`; `null` = não manda (token fine-grained ou de App). */
  escopos: string | null = null;
  milestones: { repo: string; numero: number; titulo: string }[] = [];
  /** Modelos em `.github/ISSUE_TEMPLATE` (markdown com front matter). */
  modelos: { repo: string; arquivo: string; conteudo: string }[] = [];
  /** Itens que `nodes(ids:)` não mostra por falta de acesso (`FORBIDDEN`, como SAML ou repositório privado). */
  itensProibidos = new Set<string>();
  /** Repositórios cujas issues a consulta `ItensDasIssues` não mostra (`FORBIDDEN`, como SAML). */
  reposProibidos = new Set<string>();
  /** Consultas `ItensDasIssues` que ainda respondem 502. */
  falharItensDasIssues = 0;
  /** Consultas `ItensPorIds` que ainda respondem 502 (lote inteiro falha). */
  falharItensPorIds = 0;
  /** Quantas mutações `AtualizarCampo` ainda respondem 502 (erro passageiro do GitHub). */
  falharAtualizarCampo = 0;
  /** Repositório em que `POST /issues` responde 500. */
  falharCriarIssueEm: string | null = null;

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
      draft: p.draft ?? false,
      node_id: `PR_${repo}#${p.number}`,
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

  private projectDe(dono: string, numero: number): ProjectFalso | undefined {
    const d = dono.toLowerCase();
    return this.projects.find((p) => p.dono.toLowerCase() === d && p.numero === numero);
  }

  private issueDoItem(it: ItemFalso): IssueFalsa | undefined {
    return this.issues.find((i) => i.repo === it.repo && i.number === it.numero);
  }

  private conteudo(i: IssueFalsa) {
    return {
      __typename: 'Issue',
      id: idDaIssue(i.repo, i.number),
      number: i.number,
      title: i.title,
      body: i.body,
      url: `https://github.com/${i.repo}/issues/${i.number}`,
      state: i.fechada ? 'CLOSED' : 'OPEN',
      authorAssociation: i.associacao,
      author: { login: i.autor },
      repository: { nameWithOwner: i.repo },
      labels: { nodes: i.labels.map((name) => ({ name })) },
      milestone: i.milestone ? { title: i.milestone } : null,
      assignees: { nodes: (i.responsaveis ?? []).map((login) => ({ login })) },
      parent: i.pai ? { number: i.pai.numero, repository: { nameWithOwner: i.pai.repo } } : null,
    };
  }

  private noDoItem(p: ProjectFalso, it: ItemFalso) {
    const i = this.issueDoItem(it);
    if (!i) return null;
    const status = p.campos.find((c) => c.nome === 'Status');
    const valores = Object.entries(it.valores).flatMap(([fieldId, v]): Record<string, unknown>[] => {
      const campo = p.campos.find((c) => c.id === fieldId);
      if (!campo || v.valor === null) return [];
      const field = { id: campo.id, name: campo.nome };
      const base = { updatedAt: v.atualizadoEm, field };
      if (campo.tipo === 'single_select')
        return [
          {
            __typename: 'ProjectV2ItemFieldSingleSelectValue',
            name: v.valor,
            optionId: campo.opcoes.find((o) => o.nome === v.valor)?.id ?? null,
            ...base,
            ...(campo.id === status?.id && it.atualizadoPor ? { creator: { login: it.atualizadoPor } } : {}),
          },
        ];
      if (campo.tipo === 'date') return [{ __typename: 'ProjectV2ItemFieldDateValue', date: v.valor, ...base }];
      if (campo.tipo === 'number')
        return [{ __typename: 'ProjectV2ItemFieldNumberValue', number: Number(v.valor), ...base }];
      return [{ __typename: 'ProjectV2ItemFieldTextValue', text: v.valor, ...base }];
    });
    return { id: it.itemId, content: this.conteudo(i), fieldValues: { nodes: valores } };
  }

  /** Itens que a issue tem no board, sem `is:` e com os termos do filtro (`status:`, `priority:`...). */
  private filtrarItens(p: ProjectFalso, q: string): ItemFalso[] {
    const termos = [...q.matchAll(/(\S+?):("[^"]*"|\S+)/g)].map(
      (m) => [m[1]!.toLowerCase(), m[2]!.replace(/"/g, '').toLowerCase()] as const,
    );
    const valorDo = (it: ItemFalso, nomeCampo: string) => {
      const campo = p.campos.find((c) => c.nome.toLowerCase().replace(/\s+/g, '-') === nomeCampo);
      return campo ? it.valores[campo.id]?.valor?.toLowerCase() : undefined;
    };
    return p.itens.filter((it) => {
      const i = this.issueDoItem(it);
      if (!i) return false;
      return termos.every(([k, v]) => {
        if (k === 'is') return v === 'open' ? !i.fechada : v === 'closed' ? !!i.fechada : true;
        if (k === 'assignee') return (i.responsaveis ?? []).some((r) => r.toLowerCase() === (v === '@me' ? this.login.toLowerCase() : v));
        if (k === 'label') return i.labels.some((l) => l.toLowerCase() === v);
        if (k === 'milestone') return i.milestone?.toLowerCase() === v;
        if (k === 'type') return true;
        return valorDo(it, k) === v;
      });
    });
  }

  private operacao(nome: string, query: string, v: Record<string, unknown>): unknown {
    const erro = (message: string) => ({ errors: [{ message }] });
    const lerProject = (): ProjectFalso | null | 'sem-dono' => {
      const dono = /viewer \{/.test(query) ? this.login : String(v.o ?? '');
      const p = this.projectDe(dono, Number(v.n));
      if (!p) return null;
      // Project de usuário só responde pela raiz `user`/`viewer`; de organização, só por `organization`.
      if (query.includes('organization(') && p.usuario) return 'sem-dono';
      if (query.includes('user(') && !p.usuario) return 'sem-dono';
      return p;
    };
    const raiz = (p: unknown) =>
      /viewer \{/.test(query)
        ? { viewer: { projectV2: p } }
        : query.includes('organization(')
          ? { organization: { projectV2: p } }
          : { user: { projectV2: p } };
    switch (nome) {
      case 'LerProject': {
        if (this.erroDeOrganizacao && query.includes('organization(')) return { errors: [this.erroDeOrganizacao] };
        const p = lerProject();
        if (p === 'sem-dono') return { errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to an Organization or User with that login.' }] };
        if (!p) return { data: raiz(null) };
        const nos = p.campos.map((c) =>
          c.tipo === 'single_select'
            ? { __typename: 'ProjectV2SingleSelectField', id: c.id, name: c.nome, dataType: 'SINGLE_SELECT', options: c.opcoes.map((o) => ({ id: o.id, name: o.nome })) }
            : c.tipo === 'outro'
              ? { __typename: 'ProjectV2IterationField', id: c.id, name: c.nome, dataType: 'ITERATION' }
              : { __typename: 'ProjectV2Field', id: c.id, name: c.nome, dataType: c.tipo.toUpperCase() },
        );
        return {
          data: raiz({
            id: p.id,
            title: p.titulo,
            url: `https://github.com/${p.usuario ? 'users' : 'orgs'}/${p.dono}/projects/${p.numero}`,
            viewerCanUpdate: p.podeEscrever,
            fields: { nodes: nos },
            views: { nodes: p.visoes.map((x) => ({ number: x.numero, name: x.nome, filter: x.filtro })) },
          }),
        };
      }
      case 'ItensDoProject': {
        const p = lerProject();
        if (p === 'sem-dono') return { errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to an Organization or User with that login.' }] };
        if (!p) return { data: raiz(null) };
        const todos = this.filtrarItens(p, String(v.q ?? ''));
        const inicio = Number(v.c ?? 0);
        const pagina = todos.slice(inicio, inicio + this.tamanhoPaginaProject);
        const fim = inicio + pagina.length;
        return {
          data: raiz({
            items: {
              pageInfo: { hasNextPage: fim < todos.length, endCursor: String(fim) },
              nodes: pagina.map((it) => this.noDoItem(p, it)),
            },
          }),
        };
      }
      case 'ItensPorIds': {
        const proibidos = (v.ids as string[]).flatMap((id, i) =>
          this.itensProibidos.has(id) ? [{ type: 'FORBIDDEN', path: ['nodes', i], message: 'Resource not accessible by integration' }] : [],
        );
        const nos = (v.ids as string[]).map((id) => {
          if (this.itensProibidos.has(id)) return null;
          for (const p of this.projects) {
            const it = p.itens.find((x) => x.itemId === id);
            if (it) return this.noDoItem(p, it);
          }
          return null;
        });
        const erros = (v.ids as string[]).flatMap((id, i) =>
          nos[i] || this.itensProibidos.has(id) ? [] : [{ type: 'NOT_FOUND', path: ['nodes', i], message: `Could not resolve to a node with the global id of '${id}'` }],
        );
        const todos = [...erros, ...proibidos];
        return { data: { nodes: nos }, ...(todos.length ? { errors: todos } : {}) };
      }
      case 'ItensDasIssues': {
        // `i<k>: repository(owner: $o<k>, name: $r<k>) { issue(number: $n<k>) { projectItems subIssues } }`
        const data: Record<string, unknown> = {};
        const erros: Record<string, unknown>[] = [];
        for (let k = 0; v[`o${k}`] !== undefined; k++) {
          const repo = `${String(v[`o${k}`])}/${String(v[`r${k}`])}`;
          const numero = Number(v[`n${k}`]);
          if (this.reposProibidos.has(repo)) {
            data[`i${k}`] = null;
            erros.push({ type: 'FORBIDDEN', path: [`i${k}`], message: 'Resource protected by organization SAML enforcement.' });
            continue;
          }
          const i = this.issues.find((x) => x.repo.toLowerCase() === repo.toLowerCase() && x.number === numero);
          if (!i) {
            data[`i${k}`] = { issue: null };
            erros.push({ type: 'NOT_FOUND', path: [`i${k}`, 'issue'], message: `Could not resolve to an issue with the number of ${numero}.` });
            continue;
          }
          const itens = this.projects.flatMap((p) =>
            p.itens.filter((it) => it.repo === i.repo && it.numero === i.number && !(it.arquivado && query.includes('includeArchived: false'))).map((it) => ({ ...this.noDoItem(p, it), project: { id: p.id } })),
          );
          const filhas = this.issues.filter((f) => f.pai && f.pai.repo === i.repo && f.pai.numero === i.number);
          data[`i${k}`] = {
            issue: {
              projectItems: { nodes: itens },
              subIssues: { nodes: filhas.map((f) => ({ number: f.number, state: f.fechada ? 'CLOSED' : 'OPEN', repository: { nameWithOwner: f.repo } })) },
            },
          };
        }
        return { data, ...(erros.length ? { errors: erros } : {}) };
      }
      case 'AdicionarAoProject': {
        this.mutacoes.push({ nome, variaveis: v });
        const p = this.projects.find((x) => x.id === v.projectId);
        const i = this.issues.find((x) => idDaIssue(x.repo, x.number) === v.contentId);
        if (!p || !i) return erro('Could not resolve to a node with the global id');
        const existente = p.itens.find((x) => x.repo === i.repo && x.numero === i.number);
        const itemId = existente?.itemId ?? `item-${p.id}-${p.itens.length + 1}`;
        if (!existente)
          p.itens.push({ itemId, repo: i.repo, numero: i.number, valores: {}, atualizadoPor: null });
        return { data: { addProjectV2ItemById: { item: { id: itemId } } } };
      }
      case 'AtualizarCampo':
      case 'LimparCampo': {
        this.mutacoes.push({ nome, variaveis: v });
        const p = this.projects.find((x) => x.id === v.projectId);
        const it = p?.itens.find((x) => x.itemId === v.itemId);
        const campo = p?.campos.find((c) => c.id === v.fieldId);
        if (!p || !it || !campo) return erro('Could not resolve to a node with the global id');
        if (!p.podeEscrever) return erro('Resource not accessible by personal access token');
        if (nome === 'LimparCampo') delete it.valores[campo.id];
        else {
          const val = v.valor as Record<string, unknown>;
          let valor: string;
          if (typeof val.singleSelectOptionId === 'string') {
            const o = campo.opcoes.find((x) => x.id === val.singleSelectOptionId);
            if (!o) return erro('The single select option id is invalid');
            valor = o.nome;
          } else valor = String(val.date ?? val.number ?? val.text ?? '');
          it.valores[campo.id] = { valor, atualizadoEm: new Date().toISOString() };
          if (campo.nome === 'Status') it.atualizadoPor = this.login;
        }
        return { data: { [nome === 'LimparCampo' ? 'clearProjectV2ItemFieldValue' : 'updateProjectV2ItemFieldValue']: { projectV2Item: { id: it.itemId } } } };
      }
      case 'MarcarPronto': {
        this.mutacoes.push({ nome, variaveis: v });
        const pr = this.prs.find((x) => `PR_${x.repo ?? ''}#${x.number}` === v.id || (!x.repo && String(v.id).endsWith(`#${x.number}`)));
        if (!pr) return erro('Could not resolve to a node with the global id');
        pr.draft = false;
        return { data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } } };
      }
      case 'AdicionarSubIssue': {
        this.mutacoes.push({ nome, variaveis: v });
        const pai = this.issues.find((x) => idDaIssue(x.repo, x.number) === v.issueId);
        const filha = this.issues.find((x) => idDaIssue(x.repo, x.number) === v.subIssueId);
        if (!pai || !filha) return erro('Could not resolve to a node with the global id');
        filha.pai = { repo: pai.repo, numero: pai.number };
        return { data: { addSubIssue: { issue: { id: v.issueId } } } };
      }
    }
    return erro(`Operação desconhecida: ${nome}`);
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
    if (rota === '/user') {
      res.writeHead(200, {
        'content-type': 'application/json',
        ...(this.escopos !== null ? { 'x-oauth-scopes': this.escopos } : {}),
      });
      res.end(JSON.stringify({ login: this.login }));
      return;
    }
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
      const operacao = /^\s*(?:query|mutation)\s+(\w+)/.exec(String(c.query))?.[1];
      if (operacao === 'ItensDasIssues' && this.falharItensDasIssues > 0) {
        this.falharItensDasIssues--;
        return this.json(res, 502, { message: 'Bad Gateway' });
      }
      if (operacao === 'ItensPorIds' && this.falharItensPorIds > 0) {
        this.falharItensPorIds--;
        return this.json(res, 502, { message: 'Bad Gateway' });
      }
      if (operacao === 'AtualizarCampo' && this.falharAtualizarCampo > 0) {
        this.falharAtualizarCampo--;
        this.mutacoes.push({ nome: operacao, variaveis: (c.variables ?? {}) as Record<string, unknown> });
        return this.json(res, 502, { message: 'Bad Gateway' });
      }
      if (operacao === 'ItensDoProject') this.consultas.push(String((c.variables as { q?: string })?.q ?? ''));
      if (operacao && OPERACOES.has(operacao) && !(operacao === 'ItensDoProject' && !this.projects.length))
        return this.json(res, 200, this.operacao(operacao, String(c.query), (c.variables ?? {}) as Record<string, unknown>));
      // A busca do board: `is:issue is:open assignee:x label:y status:z` (valores com aspas se tiverem espaço).
      const termos = [...String((c.variables as { q?: string })?.q ?? '').matchAll(/(\w+):("[^"]*"|\S+)/g)].map(
        (m) => [m[1]!, m[2]!.replace(/"/g, '').toLowerCase()] as const,
      );
      const passa = (i: IssueFalsa) =>
        termos.every(([k, v]) =>
          k === 'assignee'
            ? (i.responsaveis ?? []).some((r) => r.toLowerCase() === (v === '@me' ? this.login.toLowerCase() : v))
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
        id: `item-${i.repo}#${i.number}`,
        content: this.conteudo(i),
        fieldValues: { nodes: [] },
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
        draft: c.draft === true,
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
    if (resto === '/issues' && metodo === 'POST') {
      if (this.falharCriarIssueEm === repo) return this.json(res, 500, { message: 'Server Error' });
      const c = await this.corpo(req);
      const numero = Math.max(0, ...this.issues.filter((i) => i.repo === repo).map((i) => i.number)) + 1;
      const marco = this.milestones.find((x) => x.repo === repo && x.numero === Number(c.milestone));
      this.issues.push({
        repo,
        number: numero,
        title: String(c.title),
        body: String(c.body ?? ''),
        autor: this.login,
        associacao: 'OWNER',
        labels: (c.labels as string[] | undefined) ?? [],
        responsaveis: (c.assignees as string[] | undefined) ?? [],
        ...(marco ? { milestone: marco.titulo } : {}),
      });
      return this.json(res, 201, {
        number: numero,
        html_url: `https://github.com/${repo}/issues/${numero}`,
        node_id: idDaIssue(repo, numero),
      });
    }
    if (resto === '/labels' && metodo === 'GET')
      return this.json(res, 200, [...this.labels].map((name) => ({ name, color: 'ededed', description: '' })));
    if (resto === '/milestones' && metodo === 'GET')
      return this.json(
        res,
        200,
        this.milestones.filter((x) => x.repo === repo).map((x) => ({ number: x.numero, title: x.titulo })),
      );
    const modelo = /^\/contents\/\.github\/ISSUE_TEMPLATE(?:\/(.+))?$/.exec(resto);
    if (modelo) {
      const deste = this.modelos.filter((x) => x.repo === repo);
      if (!modelo[1])
        return deste.length
          ? this.json(res, 200, deste.map((x) => ({ name: x.arquivo, type: 'file' })))
          : this.json(res, 404, { message: 'Not Found' });
      const arq = deste.find((x) => x.arquivo === decodeURIComponent(modelo[1]!));
      return arq
        ? this.json(res, 200, { type: 'file', encoding: 'base64', content: Buffer.from(arq.conteudo).toString('base64') })
        : this.json(res, 404, { message: 'Not Found' });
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
    const responsaveis = /^\/issues\/(\d+)\/assignees$/.exec(resto);
    if (responsaveis && metodo === 'POST') {
      const i = this.issues.find((x) => x.repo === repo && x.number === Number(responsaveis[1]));
      if (!i) return this.json(res, 404, { message: 'Not Found' });
      const c = await this.corpo(req);
      i.responsaveis = [...new Set([...(i.responsaveis ?? []), ...((c.assignees as string[] | undefined) ?? [])])];
      return this.json(res, 201, this.paraIssue(i));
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
