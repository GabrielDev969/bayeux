import { BadRequestException } from '@nestjs/common';
import { DadosAcaoBay, type AcaoBay, type QuadroBoard, type TarefaDetalhe } from '@bayeux/core';
import { SEM_REMOTO_GITHUB } from '../../git/issues.service';
import { JA_LIGADO } from '../../quadros/board.service';
import { nomeDaColunaNoPrompt } from '../../quadros/nome-coluna';
import { FORA_DAS_ISSUES_NOVAS } from '../../quadros/issues-novas.service';
import { buscarProjetoDaAcao, comProjeto, mensagemDe, plural, termoDesconhecido, type ContextoAcao, type PerguntaDoCartao } from './contexto';

/**
 * Ações de GitHub do Bay (v0.15): importar issues, ligar o board e as issues novas. Validar monta a prévia
 * com os mesmos services da tela (nada muda); executar roda só o que o cartão mostrou, depois do sim.
 */

type TipoGithub = 'importar_issues' | 'ligar_board' | 'importar_issues_novas' | 'dispensar_issues_novas';
type Dados<T extends TipoGithub> = Extract<DadosAcaoBay, { tipo: T }>;
type Item = { repo: string; numero: number };

export const TIPOS_ACAO_GITHUB: readonly TipoGithub[] = ['importar_issues', 'ligar_board', 'importar_issues_novas', 'dispensar_issues_novas'];
export const ehAcaoGithub = (tipo: string): tipo is TipoGithub => (TIPOS_ACAO_GITHUB as readonly string[]).includes(tipo);
export const ehDadosGithub = (d: DadosAcaoBay): d is Dados<TipoGithub> => ehAcaoGithub(d.tipo);

/** Erro do `importar_issues` sem board: o Bay mostra o campo do link (`<campo tipo="link" para="importar_issues">`). */
export const FALTA_LINK_DO_BOARD = 'Para importar, falta o link do board: cole o link do GitHub Project.';
/** Filtros que só existem num board: sem board ligado nem `project`, não há onde buscar. */
const SO_DO_BOARD = ['status', 'visao', 'consulta', 'prioridade', 'itemType', 'tamanho'] as const;
/** Títulos de issue que o cartão lista (o resto vira "e mais N"). */
const MAX_TITULOS = 10;
/** Issues por chamada aos services (o mesmo limite da tela). */
const LOTE = 50;

const chave = (i: Item) => `${i.repo.toLowerCase()}#${i.numero}`;
const numeros = (lista: Item[]) => lista.map((i) => `#${i.numero}`).join(', ');
const item = (i: Item): Item => ({ repo: i.repo, numero: i.numero });
function lotes<T>(lista: T[]): T[][] {
  const r: T[][] = [];
  for (let i = 0; i < lista.length; i += LOTE) r.push(lista.slice(i, i + LOTE));
  return r;
}
/** Até 10 linhas "repo#N título", e "e mais N". */
const titulos = <T extends Item & { titulo: string }>(lista: T[], extra: (i: T) => string = () => '') => [
  ...lista.slice(0, MAX_TITULOS).map((i) => `${i.repo}#${i.numero} ${i.titulo}${extra(i)}`),
  ...(lista.length > MAX_TITULOS ? [`e mais ${lista.length - MAX_TITULOS}`] : []),
];

/**
 * Pergunta com os números da prévia ("Importo 7 issues de Ready para o PainelWave?"): o daemon a põe na resposta
 * quando o texto da IA não traz `numero` (ela não sabe quantas são antes da prévia). `null` para os outros tipos.
 */
export function perguntaGithub(ctx: ContextoAcao, a: AcaoBay): PerguntaDoCartao | null {
  if (a.erros.length || !a.projetoId) return null;
  const r = DadosAcaoBay.safeParse({ ...a.dados, tipo: a.tipo });
  const nome = buscarProjetoDaAcao(ctx, a.projetoId)?.nome;
  if (!r.success || !nome) return null;
  const d = r.data;
  if (d.tipo === 'importar_issues') {
    const n = d.issues?.length ?? 0;
    return { numero: n, pergunta: `Importo ${plural(n, 'issue', 'issues')}${d.filtro.status ? ` de ${d.filtro.status}` : ''} para o ${nome}?` };
  }
  if (d.tipo === 'importar_issues_novas' || d.tipo === 'dispensar_issues_novas') {
    const n = d.itens?.length ?? 0;
    return { numero: n, pergunta: `${d.tipo === 'importar_issues_novas' ? 'Importo' : 'Dispenso'} ${plural(n, 'issue nova', 'issues novas')} do ${nome}?` };
  }
  return null;
}

export async function validarAcaoGithub(ctx: ContextoAcao, a: AcaoBay, d: DadosAcaoBay): Promise<AcaoBay> {
  if (!ehDadosGithub(d)) throw new Error(`Ação fora do grupo GitHub: ${d.tipo}`);
  return comProjeto(ctx, a, d.projeto, (projeto) => {
    switch (d.tipo) {
      case 'importar_issues':
        return validarImportar(ctx, a, d, projeto);
      case 'ligar_board':
        return validarLigar(ctx, a, d, projeto);
      case 'importar_issues_novas':
      case 'dispensar_issues_novas':
        return validarNovas(ctx, a, d, projeto);
    }
  });
}

export async function executarAcaoGithub(ctx: ContextoAcao, a: AcaoBay): Promise<string> {
  const d = DadosAcaoBay.parse({ ...a.dados, tipo: a.tipo });
  if (!ehDadosGithub(d)) throw new Error(`Ação fora do grupo GitHub: ${d.tipo}`);
  const projetoId = a.projetoId!;
  switch (d.tipo) {
    case 'importar_issues':
      return executarImportar(ctx, projetoId, d, (a.dados['deFora'] as Item[] | undefined) ?? []);
    case 'ligar_board': {
      const r = await ctx.board.ligar(projetoId, { link: d.link });
      return [
        `Liguei o board "${r.quadro.nome}" com ${plural(r.quadro.colunas.length, 'coluna', 'colunas')}, ainda sem configurar: nada é escrito no GitHub até lá.`,
        ...r.avisos,
        'Configurar agora? Abro a seção Board com a proposta para você conferir.',
      ].join(' ');
    }
    case 'importar_issues_novas':
      return executarImportarNovas(ctx, projetoId, d);
    case 'dispensar_issues_novas': {
      const quadroId = d.quadroId!;
      const falhas: Item[] = [];
      for (const i of d.itens) {
        try {
          ctx.issuesNovas.dispensar(projetoId, quadroId, i.repo, i.numero);
        } catch (erro) {
          // Só a issue que saiu da lista (importada ou dispensada por outro caminho) é pulada; o resto falha.
          if (mensagemDe(erro) !== FORA_DAS_ISSUES_NOVAS) throw erro;
          falhas.push(i);
        }
      }
      const feitas = d.itens.filter((i) => !falhas.includes(i));
      if (!feitas.length) throw new BadRequestException({ mensagem: `Nenhuma dispensada: ${numeros(falhas)} já não estão nas issues novas.` });
      return [
        `Dispensei ${numeros(feitas)}: não voltam a aparecer nas issues novas.`,
        ...(falhas.length ? [`${numeros(falhas)} já não estavam na lista.`] : []),
      ].join(' ');
    }
  }
}

// ── importar_issues ──────────────────────────────────────────────────────────

async function validarImportar(ctx: ContextoAcao, a: AcaoBay, d: Dados<'importar_issues'>, projeto: { id: string; nome: string }): Promise<AcaoBay> {
  a.titulo = `Importar issues para ${projeto.nome}`;
  const quadro = ctx.board.quadroGithub(projeto.id);
  const semBoard = !quadro && !d.filtro.project;
  if (semBoard && SO_DO_BOARD.some((k) => d.filtro[k] !== undefined)) return { ...a, erros: [FALTA_LINK_DO_BOARD] };
  // Por voz, a coluna vem de uma transcrição que pode ter errado ("cama" por Ready): confere antes da prévia.
  // As labels não são conferidas: o service só as conhece com uma chamada nova ao GitHub.
  if (ctx.porVoz && d.filtro.status && quadro && (!d.filtro.project || d.filtro.project.toLowerCase() === quadro.project?.toLowerCase())) {
    const erro = termoDesconhecido(d.filtro.status, quadro.colunas.map((c) => nomeDaColunaNoPrompt(c.nome)));
    if (erro) return { ...a, erros: [erro] };
  }
  let previa;
  try {
    previa = await ctx.issues.previa(projeto.id, d.filtro);
  } catch (erro) {
    const msg = mensagemDe(erro);
    // Sem board, só o repositório sem remoto do GitHub pede o link do board; o resto (GitHub desconectado,
    // limite, falha do GitHub) é o erro dele, com a tela que resolve.
    if (semBoard && msg === SEM_REMOTO_GITHUB) return { ...a, erros: [`${FALTA_LINK_DO_BOARD} (${msg})`] };
    return { ...a, erros: [comOfertaDeConectar(msg)] };
  }
  // Trecho suspeito de prompt injection: fica fora do cartão; só a tela de importar confirma (D-019).
  const suspeitas = previa.issues.filter((i) => i.achados.length);
  const entram = previa.issues.filter((i) => !i.achados.length);
  const ja = entram.filter((i) => i.jaImportada);
  // Raízes da prévia: a importação traz as sub-issues abertas delas, cada uma numa tarefa.
  const raizes = entram.filter((r) => previa.issues.some((f) => f.pai && chave(f.pai) === chave(r)));
  const status = d.filtro.status;
  const filtros = [
    d.filtro.responsavel && `responsável ${d.filtro.responsavel}`,
    d.filtro.label && `label ${d.filtro.label}`,
    d.filtro.milestone && `milestone ${d.filtro.milestone}`,
    d.filtro.prioridade && `prioridade ${d.filtro.prioridade}`,
    d.filtro.itemType && `tipo ${d.filtro.itemType}`,
    d.filtro.tamanho && `tamanho ${d.filtro.tamanho}`,
    d.filtro.visao !== undefined && `visão ${d.filtro.visao}`,
    d.filtro.consulta && `consulta "${d.filtro.consulta}"`,
    d.filtro.project && d.filtro.project.toLowerCase() !== quadro?.project?.toLowerCase() && `Project ${d.filtro.project}`,
  ].filter(Boolean);
  a.titulo = `Importar ${plural(entram.length, 'issue', 'issues')}${status ? ` de ${status}` : ''} para o ${projeto.nome}`;
  a.detalhes = [
    `${plural(entram.length, 'issue', 'issues')}${status ? ` em ${status}` : ''}${suspeitas.length ? `, ${suspeitas.length} fora por texto suspeito` : ''}`,
    ...(filtros.length ? [`Filtros: ${filtros.join(' · ')}`] : []),
    ...titulos(entram, (i) => (i.tarefaLigada ? ` (já no Bayeux: ${i.tarefaLigada.codigo})` : '')),
    ...(ja.length ? [`${ja.length} já no Bayeux (${quadro ? 'atualiza' : 'fica como está'})`] : []),
    ...(raizes.length ? [`Inclui sub-issues: ${numeros(raizes)} ${raizes.length === 1 ? 'traz' : 'trazem'} as sub-issues abertas, cada uma numa tarefa.`] : []),
  ];
  const externas = entram.filter((i) => i.externa);
  const avisos = [
    previa.aviso,
    suspeitas.length
      ? `Ficam de fora ${numeros(suspeitas)}, com trechos que parecem instrução escondida: para importá-las, abra a importação, leia e confirme lá.`
      : null,
    externas.length ? `${numeros(externas)} de autor de fora do repositório: o agente só roda com a sua aprovação.` : null,
  ].filter((x): x is string => !!x);
  a.aviso = avisos.length ? avisos.join(' ') : null;
  a.dados = { ...a.dados, issues: entram.map(item), deFora: suspeitas.map(item) };
  if (!entram.length)
    return {
      ...a,
      erros: [suspeitas.length ? 'Todas as issues encontradas têm trechos suspeitos: abra a importação para ler e confirmar.' : 'Nenhuma issue aberta com esses filtros.'],
    };
  return { ...a, erros: [] };
}

async function executarImportar(ctx: ContextoAcao, projetoId: string, d: Dados<'importar_issues'>, deFora: Item[]): Promise<string> {
  // Importa exatamente as issues da prévia do cartão, sem buscar de novo.
  if (!d.issues?.length) throw new BadRequestException({ mensagem: 'O cartão não tem a prévia das issues: peça um novo cartão.' });
  const antes = new Set([...ctx.issues.ligadas(ctx.quadros.dono(projetoId)).values()].map((l) => l.tarefaId));
  const feitas = new Map<string, TarefaDetalhe>();
  const pedidas = new Set(d.issues.map(chave));
  let faltaram: { issues: number; motivo: string } | null = null;
  const lista = lotes(d.issues);
  for (const [k, lote] of lista.entries()) {
    try {
      const r = await ctx.issues.importar(projetoId, { issues: lote, confirmarAchados: false, juntar: [], comFilhas: true });
      for (const t of r) feitas.set(t.tarefa.id, t);
    } catch (erro) {
      // Um lote que falha para a importação, mas o que já entrou aparece no resultado.
      faltaram = { issues: lista.slice(k).flat().length, motivo: mensagemDe(erro) };
      break;
    }
  }
  if (faltaram && !feitas.size) throw new BadRequestException({ mensagem: faltaram.motivo });
  const todas = [...feitas.values()];
  const novas = todas.filter((t) => !antes.has(t.tarefa.id));
  const atualizadas = todas.filter((t) => antes.has(t.tarefa.id));
  const filhas = novas.filter((t) => t.tarefa.issues.length && t.tarefa.issues.every((i) => i.papel === 'filha' && !pedidas.has(chave(i))));
  const codigos = (l: TarefaDetalhe[]) => l.map((t) => t.tarefa.codigo).join(', ');
  return [
    novas.length ? `Criei ${plural(novas.length, 'tarefa nova', 'tarefas novas')} na fila: ${codigos(novas)}.` : 'Nenhuma tarefa nova.',
    ...(filhas.length ? [`Inclui ${plural(filhas.length, 'sub-issue', 'sub-issues')} das raízes: ${codigos(filhas)}.`] : []),
    ...(atualizadas.length ? [`Atualizei ${atualizadas.length} já no Bayeux: ${codigos(atualizadas)}.`] : []),
    ...(faltaram ? [`O resto falhou (${plural(faltaram.issues, 'issue', 'issues')} não ${faltaram.issues === 1 ? 'entrou' : 'entraram'}): ${faltaram.motivo}`] : []),
    ...(deFora.length
      ? [`Ficaram de fora ${numeros(deFora)}, com trechos que parecem instrução escondida. Quer que eu abra a importação para você ler e confirmar?`]
      : []),
  ].join(' ');
}

/** GitHub desconectado: o erro ganha a oferta de abrir as Configurações (a tela que resolve). */
function comOfertaDeConectar(msg: string): string {
  return msg.startsWith('Conecte o GitHub') ? `${msg} Posso abrir as Configurações para você conectar.` : msg;
}

// ── ligar_board ──────────────────────────────────────────────────────────────

async function validarLigar(ctx: ContextoAcao, a: AcaoBay, d: Dados<'ligar_board'>, projeto: { id: string; nome: string }): Promise<AcaoBay> {
  a.titulo = `Ligar o board a ${projeto.nome}`;
  let l;
  try {
    l = await ctx.board.lerParaLigar(projeto.id, d.link);
  } catch (erro) {
    return { ...a, erros: [comOfertaDeConectar(mensagemDe(erro))] };
  }
  a.titulo = `Ligar o board "${l.titulo}" a ${projeto.nome}`;
  a.detalhes = [
    `Project: ${l.project} · ${l.url}`,
    l.colunas.length ? `Colunas: ${l.colunas.join(', ')}` : 'O board não tem o campo Status: as tarefas ficam sem coluna do board.',
    'Liga sem configurar: nada é escrito no GitHub até você configurar.',
  ];
  return { ...a, erros: l.jaLigado ? [JA_LIGADO] : [] };
}

// ── issues novas ─────────────────────────────────────────────────────────────

/** O quadro pedido (do projeto dono e do GitHub) ou o primeiro board ligado. */
function quadroDe(ctx: ContextoAcao, projetoId: string, quadroId: string | undefined): QuadroBoard | null {
  if (!quadroId) return ctx.board.quadroGithub(projetoId);
  const q = ctx.quadros.obterQuadro(ctx.quadros.dono(projetoId), quadroId);
  return q.tipo === 'github' ? q : null;
}

async function validarNovas(
  ctx: ContextoAcao,
  a: AcaoBay,
  d: Dados<'importar_issues_novas' | 'dispensar_issues_novas'>,
  projeto: { id: string; nome: string },
): Promise<AcaoBay> {
  const importar = d.tipo === 'importar_issues_novas';
  a.titulo = `${importar ? 'Importar' : 'Dispensar'} as issues novas de ${projeto.nome}`;
  const q = quadroDe(ctx, projeto.id, d.quadroId);
  if (!q) return { ...a, erros: [`${projeto.nome} não tem board do GitHub ligado.`] };
  const lista = await ctx.issuesNovas.listar(projeto.id, q.id);
  const pedidas = importar && (d.todas || !d.itens) ? null : d.itens!;
  const naLista = new Set(lista.map(chave));
  const fora = (pedidas ?? []).filter((i) => !naLista.has(chave(i)));
  const escolhidas = pedidas ? lista.filter((i) => pedidas.some((p) => chave(p) === chave(i))) : lista;
  const { todas: _todas, ...resto } = a.dados;
  a.dados = { ...resto, quadroId: q.id, itens: escolhidas.map(item) };
  a.titulo = `${importar ? 'Importar' : 'Dispensar'} ${plural(escolhidas.length, 'issue nova', 'issues novas')} do ${projeto.nome}`;
  a.detalhes = [`Board: ${q.nome}`, ...titulos(escolhidas)];
  if (!importar && escolhidas.length) a.detalhes.push('Dispensadas, não voltam a aparecer nas issues novas.');
  const erros: string[] = [];
  if (fora.length) erros.push(`${numeros(fora)} não ${fora.length === 1 ? 'está' : 'estão'} nas issues novas de ${q.nome}.`);
  if (!escolhidas.length && !fora.length) erros.push(`Não há issues novas em ${q.nome}.`);
  return { ...a, erros };
}

async function executarImportarNovas(ctx: ContextoAcao, projetoId: string, d: Dados<'importar_issues_novas'>): Promise<string> {
  // Só as issues que o cartão mostrou (uma que chegou depois espera outro cartão).
  const itens = d.itens ?? [];
  if (!d.quadroId || !itens.length) throw new BadRequestException({ mensagem: 'O cartão não tem a lista das issues novas: peça um novo cartão.' });
  const tarefas: TarefaDetalhe[] = [];
  let falhou: string | null = null;
  for (const lote of lotes(itens)) {
    try {
      tarefas.push(...(await ctx.issuesNovas.importar(projetoId, d.quadroId, { itens: lote })));
    } catch (erro) {
      falhou = mensagemDe(erro);
      break;
    }
  }
  if (falhou && !tarefas.length) throw new BadRequestException({ mensagem: falhou });
  const sobraram = new Set((await ctx.issuesNovas.listar(projetoId, d.quadroId)).map(chave));
  const ficaram = itens.filter((i) => sobraram.has(chave(i)));
  return [
    tarefas.length ? `Importei: ${tarefas.map((t) => t.tarefa.codigo).join(', ')} na fila.` : 'Nenhuma tarefa nova.',
    ...(ficaram.length ? [`Ficaram de fora ${numeros(ficaram)}${falhou ? `; o resto falhou: ${falhou}` : ': abra as issues novas para ver o motivo.'}`] : []),
  ].join(' ');
}
