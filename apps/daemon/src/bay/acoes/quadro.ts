import { BadRequestException } from '@nestjs/common';
import { DadosAcaoBay, type AcaoBay, type Coluna, type QuadroBoard } from '@bayeux/core';
import { and, eq } from 'drizzle-orm';
import { tarefas, tarefasColunas } from '../../banco/schema';
import { nomeDaColunaNoPrompt } from '../../quadros/nome-coluna';
import { mensagemColunaInexistente } from '../../quadros/quadros.service';
import { buscarProjetoDaAcao, comProjeto, mensagemDe, termoDesconhecido, type ContextoAcao, type PerguntaDoCartao, type ProjetoDaAcao } from './contexto';

/**
 * Ação de quadro do Bay (v0.15): mover a tarefa de coluna. A prévia só lê (quadro, coluna de origem e de destino, e
 * as regras do arrastar da tela); depois do sim, move uma vez pelo mesmo `arrastar` da tela. Com board do GitHub,
 * mover é mover no GitHub.
 */

type TipoQuadro = 'mover_coluna';
type Dados<T extends TipoQuadro> = Extract<DadosAcaoBay, { tipo: T }>;

export const TIPOS_ACAO_QUADRO: readonly TipoQuadro[] = ['mover_coluna'];
export const ehAcaoQuadro = (tipo: string): tipo is TipoQuadro => (TIPOS_ACAO_QUADRO as readonly string[]).includes(tipo);
export const ehDadosQuadro = (d: DadosAcaoBay): d is Dados<TipoQuadro> => ehAcaoQuadro(d.tipo);

/** O que a prévia guardou no cartão para a execução. */
interface Previa {
  quadroId: string;
  colunaId: string;
  /** Nomes como o usuário viu no cartão. */
  de: string;
  para: string;
  /** Nome do board do GitHub; `null` no quadro local. */
  board: string | null;
}

const SEM_COLUNA = 'sem coluna';
const nome = (n: string) => nomeDaColunaNoPrompt(n);
const previaDe = (a: AcaoBay) => a.dados['previa'] as Previa | undefined;

/** "Movo a T-003 para In progress?" e, com board, "... no GitHub?". */
export function perguntaQuadro(_ctx: ContextoAcao, a: AcaoBay): PerguntaDoCartao | null {
  const p = previaDe(a);
  if (a.erros.length || !p) return null;
  const codigo = String(a.dados['tarefa']);
  return { contem: p.para, pergunta: `Movo a ${codigo} para ${p.para}${p.board ? ' no GitHub' : ''}?` };
}

export async function validarAcaoQuadro(ctx: ContextoAcao, a: AcaoBay, d: DadosAcaoBay): Promise<AcaoBay> {
  if (!ehDadosQuadro(d)) throw new Error(`Ação fora do grupo quadro: ${d.tipo}`);
  return comProjeto(ctx, a, d.projeto, (projeto) => validarMover(ctx, a, d, projeto));
}

export async function executarAcaoQuadro(ctx: ContextoAcao, a: AcaoBay): Promise<string> {
  const d = DadosAcaoBay.parse({ ...a.dados, tipo: a.tipo });
  if (!ehDadosQuadro(d)) throw new Error(`Ação fora do grupo quadro: ${d.tipo}`);
  const projeto = buscarProjetoDaAcao(ctx, a.projetoId!);
  const p = previaDe(a);
  if (!projeto || !a.tarefaId || !p) throw new BadRequestException({ mensagem: 'O cartão não tem a prévia do movimento: peça um novo cartão.' });
  // De onde ela sai agora (pode ter mudado depois do cartão): o destino é o que o usuário confirmou.
  const quadro = (await ctx.quadros.quadros(projeto.id)).find((q) => q.id === p.quadroId);
  const agora = quadro ? colunaAtual(ctx, a.tarefaId, quadro) : null;
  await ctx.quadros.arrastar(projeto.id, a.tarefaId, { quadroId: p.quadroId, colunaId: p.colunaId });
  const de = agora ? nome(agora.nome) : SEM_COLUNA;
  const onde = p.board ? ` no GitHub (board ${p.board})` : '';
  if (agora?.id === p.colunaId) return `A ${d.tarefa} já estava em ${p.para}${onde}.`;
  return [`Movi a ${d.tarefa} de ${de} para ${p.para}${onde}.`, ...(de !== p.de ? [`No cartão ela estava em ${p.de}.`] : [])].join(' ');
}

/** A coluna em que a tarefa está no quadro; `null` se ela não está nele. */
function colunaAtual(ctx: ContextoAcao, tarefaId: string, quadro: QuadroBoard): Coluna | null {
  const linha = ctx.banco
    .select({ colunaId: tarefasColunas.colunaId })
    .from(tarefasColunas)
    .where(and(eq(tarefasColunas.tarefaId, tarefaId), eq(tarefasColunas.quadroId, quadro.id)))
    .get();
  return quadro.colunas.find((c) => c.id === linha?.colunaId) ?? null;
}

/**
 * O quadro em que mover, o mesmo que a tela usaria: o `quadroId` da ação (se for do projeto); senão o board do
 * GitHub em que a tarefa está, ou o quadro local.
 */
function quadroDoMovimento(ctx: ContextoAcao, todos: QuadroBoard[], tarefaId: string, quadroId?: string): QuadroBoard | null {
  if (quadroId) return todos.find((q) => q.id === quadroId) ?? null;
  const ids = new Set(
    ctx.banco
      .select({ q: tarefasColunas.quadroId })
      .from(tarefasColunas)
      .where(eq(tarefasColunas.tarefaId, tarefaId))
      .all()
      .map((l) => l.q),
  );
  const dela = todos.filter((q) => ids.has(q.id));
  return dela.find((q) => q.tipo === 'github') ?? dela.find((q) => q.tipo === 'local') ?? todos.find((q) => q.tipo === 'local') ?? null;
}

async function validarMover(ctx: ContextoAcao, a: AcaoBay, d: Dados<'mover_coluna'>, projeto: ProjetoDaAcao): Promise<AcaoBay> {
  a.titulo = `Mover ${d.tarefa} para ${nome(d.coluna)}`;
  // As tarefas e os quadros de um repositório de workspace são os do workspace.
  const dono = ctx.quadros.dono(projeto.id);
  const tarefa = ctx.banco
    .select({ id: tarefas.id })
    .from(tarefas)
    .where(and(eq(tarefas.projetoId, dono), eq(tarefas.numero, Number(d.tarefa.slice(2)))))
    .get();
  if (!tarefa) return { ...a, erros: [`A tarefa ${d.tarefa} não existe em ${projeto.nome}. Use um código do resumo.`] };
  a.tarefaId = tarefa.id;

  const quadro = quadroDoMovimento(ctx, await ctx.quadros.quadros(projeto.id), tarefa.id, d.quadroId);
  if (!quadro) return { ...a, erros: ['Quadro não encontrado neste projeto.'] };
  const board = quadro.tipo === 'github' ? quadro.nome : null;
  if (board) a.detalhes = [`Move no GitHub (board ${board}).`];
  // As regras do arrastar da tela (board só leitura ou sem configurar), só lendo.
  try {
    ctx.quadros.conferirArrastar(projeto.id, quadro.id);
  } catch (erro) {
    return { ...a, erros: [mensagemDe(erro)] };
  }
  // Por voz, a coluna pode ser erro de transcrição: a mensagem com as opções leva o Bay a perguntar.
  const desconhecida = ctx.porVoz ? termoDesconhecido(d.coluna, quadro.colunas.map((c) => nome(c.nome))) : null;
  if (desconhecida) return { ...a, erros: [desconhecida] };
  const coluna = await ctx.quadros.colunaPorNome(projeto.id, tarefa.id, d.coluna, quadro.id);
  if (!coluna) return { ...a, erros: [mensagemColunaInexistente(d.coluna, quadro.colunas.map((c) => nome(c.nome)))] };
  const atual = colunaAtual(ctx, tarefa.id, quadro);
  const de = atual ? nome(atual.nome) : SEM_COLUNA;
  const para = nome(coluna.nome);
  a.titulo = `${d.tarefa}: ${de} → ${para}`;
  if (atual?.id === coluna.id) return { ...a, erros: [`A ${d.tarefa} já está em ${para}.`] };
  const previa: Previa = { quadroId: quadro.id, colunaId: coluna.id, de, para, board };
  a.dados = { ...a.dados, previa };
  return { ...a, erros: [] };
}
