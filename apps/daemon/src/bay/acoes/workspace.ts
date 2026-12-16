import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ARQUIVO_WORKSPACE, CriarProjeto, DadosAcaoBay, type AcaoBay, type CampoBay, type EventoClone } from '@bayeux/core';
import { and, eq, ne } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import { readdir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { projetos } from '../../banco/schema';
import { pastaExistente } from '../../comum/projeto';
import { nomeDoRepositorio, repoDoGithub } from '../../git/repositorio';
import { buscarProjetoDaAcao, comProjeto, mensagemDe, type ContextoAcao, type PerguntaDoCartao } from './contexto';

/**
 * Ações de workspace e projeto do Bay (v0.15): criar um workspace (clonando os repositórios um por um), adicionar
 * um repositório e abrir (ou criar) um projeto. Validar só lê, com as mesmas checagens da tela; executar chama os
 * mesmos services da tela, depois do sim.
 */

type TipoWorkspace = 'criar_workspace' | 'adicionar_repositorio' | 'abrir_projeto';
type Dados<T extends TipoWorkspace> = Extract<DadosAcaoBay, { tipo: T }>;

export const TIPOS_ACAO_WORKSPACE: readonly TipoWorkspace[] = ['criar_workspace', 'adicionar_repositorio', 'abrir_projeto'];
export const ehAcaoWorkspace = (tipo: string): tipo is TipoWorkspace => (TIPOS_ACAO_WORKSPACE as readonly string[]).includes(tipo);
export const ehDadosWorkspace = (d: DadosAcaoBay): d is Dados<TipoWorkspace> => ehAcaoWorkspace(d.tipo);

/** Erro do `abrir_projeto` com uma pasta que não existe: o Bay mostra o campo de pasta. */
export const FALTA_PASTA_DO_PROJETO = 'Para abrir, falta a pasta do projeto: escolha uma pasta que existe ou peça para criar uma nova.';

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** `dono/nome` de um link de repositório do GitHub (`https://github.com/dono/repo[.git]`); `null` para outros links. */
function repoDoLink(link: string): string | null {
  return /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+$/.test(semBarraNoFim(link)) ? repoDoGithub(link) : null;
}
const semBarraNoFim = (link: string) => link.replace(/\/+$/, '');

/** Arquivos que o sistema põe sozinho numa pasta: ela continua "vazia" para o workspace. */
const DO_SISTEMA = new Set(['.DS_Store', 'Thumbs.db']);

export const CAMINHO_INCOMPLETO = 'Use o caminho completo da pasta (ex.: /Users/…) ou escolha pelo campo.';

/**
 * Caminho como o usuário disse, completo: `~` vira a pasta do usuário; outro caminho relativo é recusado (ele
 * valeria a partir da pasta do daemon, não de onde o usuário imagina).
 */
function caminhoCompleto(caminho: string): string {
  const c = caminho === '~' ? homedir() : caminho.startsWith('~/') ? join(homedir(), caminho.slice(2)) : caminho;
  if (!isAbsolute(c)) throw new BadRequestException({ mensagem: `${caminho}: ${CAMINHO_INCOMPLETO}` });
  return c;
}

/** Ações que clonam: o cartão vai para `rodando` (evento `bay.acao`) antes de começar. */
export function ehAcaoDemorada(a: AcaoBay): boolean {
  return a.tipo === 'criar_workspace' || (a.tipo === 'adicionar_repositorio' && typeof a.dados['link'] === 'string');
}

/** O campo que o chat mostra quando o cartão falhou só pelo que o usuário escolhe (a pasta do projeto). */
export function campoWorkspace(a: AcaoBay): CampoBay | null {
  if (a.tipo === 'abrir_projeto' && a.erros.some((e) => e.startsWith(FALTA_PASTA_DO_PROJETO) || e.endsWith(CAMINHO_INCOMPLETO))) return { tipo: 'pasta', para: 'abrir_projeto', rotulo: 'Pasta do projeto' };
  return null;
}

/** "Crio o workspace X com 3 repositórios?", "Adiciono org/api ao workspace X?", "Abro a pasta …?". */
export function perguntaWorkspace(ctx: ContextoAcao, a: AcaoBay): PerguntaDoCartao | null {
  if (a.erros.length) return null;
  const r = DadosAcaoBay.safeParse({ ...a.dados, tipo: a.tipo });
  if (!r.success) return null;
  const d = r.data;
  if (d.tipo === 'criar_workspace') {
    const n = d.repositorios.length;
    return n
      ? { numero: n, pergunta: `Crio o workspace ${d.nome} em ${d.pasta} com ${plural(n, 'repositório', 'repositórios')}?` }
      : { contem: 'sem repositórios', pergunta: `Crio o workspace ${d.nome} em ${d.pasta} sem repositórios?` };
  }
  if (d.tipo === 'adicionar_repositorio') {
    const ws = a.projetoId ? buscarProjetoDaAcao(ctx, a.projetoId)?.nome : undefined;
    if (!ws) return null;
    const rotulo = d.link ? (repoDoLink(d.link) ?? d.link) : basename(d.caminho!);
    return { contem: rotulo, pergunta: `Adiciono ${rotulo} ao workspace ${ws}?` };
  }
  if (d.tipo === 'abrir_projeto') {
    if (d.criar) {
      const alvo = join(d.caminho, d.criar.nome);
      return { contem: alvo, pergunta: `Crio a pasta ${alvo} e abro como projeto?` };
    }
    return { contem: d.caminho, pergunta: `Abro a pasta ${d.caminho}?` };
  }
  return null;
}

export async function validarAcaoWorkspace(ctx: ContextoAcao, a: AcaoBay, d: DadosAcaoBay): Promise<AcaoBay> {
  if (!ehDadosWorkspace(d)) throw new Error(`Ação fora do grupo workspace: ${d.tipo}`);
  switch (d.tipo) {
    case 'criar_workspace':
      return validarCriar(ctx, a, d);
    case 'adicionar_repositorio':
      return comProjeto(ctx, a, d.projeto, (ws) => validarAdicionar(ctx, a, d, ws));
    case 'abrir_projeto':
      return validarAbrir(ctx, a, d);
  }
}

export async function executarAcaoWorkspace(ctx: ContextoAcao, a: AcaoBay): Promise<string> {
  const d = DadosAcaoBay.parse({ ...a.dados, tipo: a.tipo });
  if (!ehDadosWorkspace(d)) throw new Error(`Ação fora do grupo workspace: ${d.tipo}`);
  switch (d.tipo) {
    case 'criar_workspace':
      return executarCriar(ctx, a, d);
    case 'adicionar_repositorio':
      return executarAdicionar(ctx, a, d);
    case 'abrir_projeto':
      return executarAbrir(ctx, a, d);
  }
}

/**
 * Clona o link para o workspace pelo mesmo caminho da tela (`adicionarPorUrl`) e espera o fim pelo evento
 * `workspace.clone`. Devolve o id do repositório, ou o motivo da falha.
 */
async function clonar(ctx: ContextoAcao, wsId: string, link: string): Promise<{ repoId: string } | { falha: string }> {
  // Ouve antes de chamar: o fim do clone pode chegar antes de saber o id.
  const fins: EventoClone[] = [];
  let conferir = (): void => undefined;
  const parar = ctx.eventos.ouvir((e) => {
    if (e.tipo === 'workspace.clone' && e.workspaceId === wsId && e.estado !== 'clonando') {
      fins.push(e);
      conferir();
    }
  });
  try {
    const repo = repoDoLink(link) ?? undefined;
    const { repoId } = await ctx.workspaces.adicionarPorUrl(wsId, link, repo);
    const fim = await new Promise<EventoClone>((ok) => {
      conferir = () => {
        // O fim com o mesmo id; ou, se o id do fim mudou (o registro confirmou outro id), o primeiro fim deste
        // workspace depois que este clone saiu da lista dos que estão rodando: nunca fica esperando para sempre.
        const f = fins.find((e) => e.repoId === repoId) ?? (ctx.workspaces.emClone(wsId, repoId) ? undefined : fins.at(-1));
        if (f) ok(f);
      };
      conferir();
    });
    return fim.estado === 'concluido' ? { repoId } : { falha: fim.mensagem ?? 'Não foi possível clonar o repositório.' };
  } catch (erro) {
    return { falha: mensagemDe(erro) };
  } finally {
    parar();
  }
}

// ── criar_workspace ──────────────────────────────────────────────────────────

async function validarCriar(ctx: ContextoAcao, a: AcaoBay, d: Dados<'criar_workspace'>): Promise<AcaoBay> {
  a.titulo = `Criar o workspace ${d.nome}`;
  const erros: string[] = [];
  let pasta = d.pasta;
  let estado = '';
  try {
    // As mesmas checagens do "Novo workspace", sem criar nada.
    const p = await ctx.workspaces.conferirPastaNova(caminhoCompleto(d.pasta));
    pasta = p.absoluta;
    estado = p.existe ? ' (vazia)' : ' (nova)';
    if (p.existe && (await readdir(p.absoluta)).some((f) => !DO_SISTEMA.has(f))) erros.push(`A pasta ${p.absoluta} já existe e não está vazia: escolha uma pasta nova ou vazia.`);
  } catch (erro) {
    erros.push(mensagemDe(erro));
  }
  const repos = d.repositorios.map((link) => ({ link: semBarraNoFim(link), repo: repoDoLink(link) }));
  for (const r of repos) if (!r.repo) erros.push(`${r.link} não é um link de repositório do GitHub (https://github.com/dono/repo).`);
  const pastas = new Map<string, string[]>();
  for (const r of repos.filter((x) => x.repo)) {
    const nome = nomeDoRepositorio(r.link).toLowerCase();
    pastas.set(nome, [...(pastas.get(nome) ?? []), r.repo!]);
  }
  for (const [nome, lista] of pastas) if (lista.length > 1) erros.push(`${lista.join(' e ')} iriam para a mesma pasta ${nome}: deixe só um.`);
  a.dados = { ...a.dados, pasta, repositorios: repos.map((r) => r.link) };
  a.detalhes = [
    `Pasta: ${pasta}${estado}`,
    ...(repos.length
      ? [`Clona ${plural(repos.length, 'repositório', 'repositórios')}, um por vez:`, ...repos.map((r) => r.repo ?? r.link)]
      : ['Sem repositórios: o workspace nasce vazio e você adiciona depois.']),
  ];
  return { ...a, erros };
}

async function executarCriar(ctx: ContextoAcao, a: AcaoBay, d: Dados<'criar_workspace'>): Promise<string> {
  // Falha ao criar o workspace: o cartão falha. Depois, um clone que falha não desfaz os outros.
  const ws = await ctx.workspaces.criar({ pasta: d.pasta, nome: d.nome });
  a.projetoId = ws.projeto.id;
  const nome = ws.projeto.nome;
  if (!d.repositorios.length) return `Workspace ${nome} criado, ainda sem repositórios.`;
  const falhas: string[] = [];
  for (const link of d.repositorios) {
    const r = await clonar(ctx, ws.projeto.id, link);
    if ('falha' in r) falhas.push(`${repoDoLink(link) ?? link} falhou: ${r.falha}`);
  }
  const total = d.repositorios.length;
  if (!falhas.length) return `Workspace ${nome} criado com ${plural(total, 'repositório', 'repositórios')}.`;
  return `Workspace ${nome} criado; ${total - falhas.length} de ${total} clonados; ${falhas.join('; ')}`;
}

// ── adicionar_repositorio ────────────────────────────────────────────────────

async function validarAdicionar(
  ctx: ContextoAcao,
  a: AcaoBay,
  d: Dados<'adicionar_repositorio'>,
  ws: { id: string; nome: string; tipo: string; caminho: string },
): Promise<AcaoBay> {
  a.titulo = `Adicionar o repositório ao ${ws.nome}`;
  if (ws.tipo !== 'workspace') return { ...a, erros: [`${ws.nome} não é um workspace: repositórios entram só num workspace.`] };
  const papel = d.papel ? [`Papel: ${d.papel}`] : [];
  if (d.link) {
    const repo = repoDoLink(d.link);
    if (!repo) return { ...a, erros: [`${d.link} não é um link de repositório do GitHub (https://github.com/dono/repo).`] };
    a.dados = { ...a.dados, link: semBarraNoFim(d.link) };
    a.titulo = `Adicionar ${repo} ao workspace ${ws.nome}`;
    const destino = join(ws.caminho, nomeDoRepositorio(d.link));
    a.detalhes = [`Clona ${d.link} em ${destino}`, ...papel];
    const ja = (await ctx.workspaces.repositorios(ws.id)).find((r) => r.remoto && repoDoGithub(r.remoto)?.toLowerCase() === repo.toLowerCase());
    if (ja) return { ...a, erros: [`${repo} já está no workspace ${ws.nome} (${ja.id}).`] };
    if (existsSync(destino))
      return { ...a, erros: [`A pasta ${basename(destino)} já existe no workspace (${destino}): o repositório já está nele ou sobrou de um clone anterior.`] };
    return { ...a, erros: [] };
  }
  let pasta: string;
  try {
    pasta = await ctx.workspaces.conferirLocal(ws.id, caminhoCompleto(d.caminho!));
  } catch (erro) {
    return { ...a, erros: [mensagemDe(erro)] };
  }
  // A execução usa a pasta que o cartão mostrou.
  a.dados = { ...a.dados, caminho: pasta };
  a.titulo = `Adicionar ${basename(pasta)} ao workspace ${ws.nome}`;
  a.detalhes = [`Pasta: ${pasta} (fica onde está e não recebe nada do Bayeux)`, ...papel];
  return { ...a, erros: [] };
}

async function executarAdicionar(ctx: ContextoAcao, a: AcaoBay, d: Dados<'adicionar_repositorio'>): Promise<string> {
  const ws = buscarProjetoDaAcao(ctx, a.projetoId!);
  if (!ws) throw new BadRequestException({ mensagem: 'Workspace não encontrado.' });
  let repoId: string;
  let rotulo: string;
  if (d.link) {
    const r = await clonar(ctx, ws.id, d.link);
    if ('falha' in r) throw new BadRequestException({ mensagem: r.falha });
    repoId = r.repoId;
    rotulo = repoDoLink(d.link) ?? repoId;
  } else {
    repoId = (await ctx.workspaces.adicionarLocal(ws.id, d.caminho!)).id;
    rotulo = repoId;
  }
  if (d.papel) {
    try {
      await ctx.workspaces.mudarRepositorio(ws.id, repoId, { papel: d.papel });
    } catch (erro) {
      // O repositório já entrou: o cartão fica feito e diz o que faltou.
      return `${rotulo} adicionado; o papel não foi definido: ${mensagemDe(erro)}`;
    }
  }
  return `Adicionei ${rotulo} ao workspace ${ws.nome}.`;
}

// ── abrir_projeto ────────────────────────────────────────────────────────────

/** Projeto ou workspace já aberto nesta pasta (repositórios de workspace não contam). */
function aberto(ctx: ContextoAcao, pasta: string) {
  return ctx.banco
    .select()
    .from(projetos)
    .where(and(eq(projetos.caminho, pasta), ne(projetos.tipo, 'repositorio')))
    .get();
}

async function validarAbrir(ctx: ContextoAcao, a: AcaoBay, d: Dados<'abrir_projeto'>): Promise<AcaoBay> {
  let caminho: string;
  try {
    caminho = caminhoCompleto(d.caminho);
  } catch (erro) {
    return { ...a, erros: [mensagemDe(erro)] };
  }
  const antes: string[] = [];
  if (d.criar) {
    a.titulo = `Criar o projeto ${d.criar.nome}`;
    const v = CriarProjeto.safeParse({ caminho, nome: d.criar.nome });
    if (!v.success) return { ...a, erros: v.error.issues.map((i) => i.message) };
    let pai: string;
    try {
      pai = await pastaExistente(caminho);
    } catch (erro) {
      return { ...a, erros: [mensagemDe(erro)] };
    }
    const alvo = join(pai, d.criar.nome);
    if (!existsSync(alvo)) {
      // A execução usa a pasta-pai que o cartão mostrou.
      a.dados = { ...a.dados, caminho: pai };
      a.detalhes = [`Cria a pasta ${alvo} com a estrutura inicial e abre como projeto.`];
      return { ...a, erros: [] };
    }
    // A pasta já existe: nunca recebe a estrutura por cima; o cartão vira "abrir".
    const { criar: _criar, ...resto } = a.dados;
    a.dados = resto;
    caminho = alvo;
    antes.push(`A pasta ${alvo} já existe; vou abri-la.`);
  }
  a.titulo = `Abrir ${basename(caminho)}`;
  let pasta: string;
  try {
    pasta = await pastaExistente(caminho);
  } catch (erro) {
    return { ...a, erros: [erro instanceof NotFoundException ? `${FALTA_PASTA_DO_PROJETO} (${caminho} não existe)` : mensagemDe(erro)] };
  }
  // A execução e a pergunta usam a pasta que o cartão mostrou.
  a.dados = { ...a.dados, caminho: pasta };
  const ja = aberto(ctx, pasta);
  a.titulo = `Abrir ${ja?.nome ?? basename(pasta)}`;
  a.detalhes = [...antes, `Pasta: ${pasta}`];
  if (ja) {
    a.projetoId = ja.id;
    a.detalhes.push(`Já está aberto no Bayeux: nada muda.`);
  } else if (existsSync(join(pasta, ARQUIVO_WORKSPACE))) a.detalhes.push('É a pasta de um workspace: abre o workspace.');
  return { ...a, erros: [] };
}

async function executarAbrir(ctx: ContextoAcao, a: AcaoBay, d: Dados<'abrir_projeto'>): Promise<string> {
  if (d.criar) {
    const r = await ctx.projetos.criar(d.caminho, d.criar.nome);
    a.projetoId = r.projeto.id;
    return `Criei e abri o projeto ${r.projeto.nome} em ${r.projeto.caminho}.`;
  }
  const ja = aberto(ctx, await realpath(d.caminho).catch(() => d.caminho));
  const tipo = (t: string) => (t === 'workspace' ? 'workspace' : 'projeto');
  if (ja) {
    a.projetoId = ja.id;
    return `O ${tipo(ja.tipo)} ${ja.nome} já está aberto no Bayeux.`;
  }
  const r = await ctx.projetos.abrir(d.caminho);
  a.projetoId = r.projeto.id;
  return `Abri o ${tipo(r.tipo)} ${r.projeto.nome}.`;
}
