import { BadRequestException } from '@nestjs/common';
import { DadosAcaoBay, type AcaoBay, type CampoBay, type ItemImportacao, type RelatorioGeracao } from '@bayeux/core';
import { and, eq } from 'drizzle-orm';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { projetos } from '../../banco/schema';
import { projetoQueGrava } from '../../comum/projeto';
import { MENSAGEM_GRAFO_WORKSPACE } from '../../grafo/grafo.service';
import {
  buscarProjetoDaAcao,
  CAMINHO_INCOMPLETO,
  caminhoCompleto,
  comProjeto,
  mensagemDe,
  type ContextoAcao,
  type PerguntaDoCartao,
  type ProjetoDaAcao,
} from './contexto';

/**
 * Ações de instruções e grafo do Bay (v0.15): importar skills de uma pasta, gerar as instruções e reindexar o
 * grafo. Validar monta a prévia com os mesmos services da tela; executar roda só o que o cartão mostrou, depois
 * do sim.
 */

type TipoInstrucoes = 'importar_skills' | 'gerar_instrucoes' | 'reindexar_grafo';
type Dados<T extends TipoInstrucoes> = Extract<DadosAcaoBay, { tipo: T }>;

export const TIPOS_ACAO_INSTRUCOES: readonly TipoInstrucoes[] = ['importar_skills', 'gerar_instrucoes', 'reindexar_grafo'];
export const ehAcaoInstrucoes = (tipo: string): tipo is TipoInstrucoes => (TIPOS_ACAO_INSTRUCOES as readonly string[]).includes(tipo);
export const ehDadosInstrucoes = (d: DadosAcaoBay): d is Dados<TipoInstrucoes> => ehAcaoInstrucoes(d.tipo);

/** Erro do `importar_skills` com uma pasta que não existe: o Bay mostra o campo de pasta. */
export const FALTA_PASTA_DAS_SKILLS = 'Para importar, falta a pasta das skills: escolha uma pasta que existe.';
/** O que o resultado oferece quando um item ficou de fora por trecho suspeito. */
export const OFERECE_IMPORTACAO = 'Posso abrir a tela de importação para você revisar.';
/** Arquivos que o cartão e o resultado listam por grupo (o resto vira "e mais N"). */
const MAX_LISTA = 10;

/** Item da prévia que entra na importação (o que o cartão mostrou). */
type ItemDoCartao = { id: string; nome: string; destino: 'workspace' | 'biblioteca' };
/** Item que fica de fora por trecho suspeito (filtro de injeção). */
type ItemDeFora = { id: string; nome: string };

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const lista = (itens: string[]) => [...itens.slice(0, MAX_LISTA), ...(itens.length > MAX_LISTA ? [`e mais ${itens.length - MAX_LISTA}`] : [])].join(', ');
const ROTULO_DESTINO = { workspace: 'instruções do projeto', biblioteca: 'biblioteca global' } as const;

/** O campo de pasta quando o cartão de importar falhou só pela pasta. */
export function campoInstrucoes(a: AcaoBay): CampoBay | null {
  if (a.tipo === 'importar_skills' && a.erros.some((e) => e.startsWith(FALTA_PASTA_DAS_SKILLS) || e.endsWith(CAMINHO_INCOMPLETO)))
    return { tipo: 'pasta', para: 'importar_skills', rotulo: 'Pasta das skills' };
  return null;
}

/** "Importo 5 itens de <pasta> para X?", "Gero as instruções de X?", "Reindexo o grafo de X?". */
export function perguntaInstrucoes(ctx: ContextoAcao, a: AcaoBay): PerguntaDoCartao | null {
  if (a.erros.length || !a.projetoId) return null;
  const r = DadosAcaoBay.safeParse({ ...a.dados, tipo: a.tipo });
  const nome = buscarProjetoDaAcao(ctx, a.projetoId)?.nome;
  if (!r.success || !nome) return null;
  const d = r.data;
  if (d.tipo === 'importar_skills') {
    const n = itensDoCartao(a).length;
    return { numero: n, pergunta: `Importo ${plural(n, 'item', 'itens')} de ${d.pasta} para ${nome}?` };
  }
  if (d.tipo === 'gerar_instrucoes') return { contem: nome, pergunta: `Gero as instruções de ${nome}?` };
  if (d.tipo === 'reindexar_grafo') return { contem: nome, pergunta: `Reindexo o grafo de ${nome}?` };
  return null;
}

export async function validarAcaoInstrucoes(ctx: ContextoAcao, a: AcaoBay, d: DadosAcaoBay): Promise<AcaoBay> {
  if (!ehDadosInstrucoes(d)) throw new Error(`Ação fora do grupo instruções: ${d.tipo}`);
  return comProjeto(ctx, a, d.projeto, (projeto) => {
    switch (d.tipo) {
      case 'importar_skills':
        return validarImportar(ctx, a, d, projeto);
      case 'gerar_instrucoes':
        return validarGerar(ctx, a, projeto);
      case 'reindexar_grafo':
        return validarReindexar(ctx, a, projeto);
    }
  });
}

export async function executarAcaoInstrucoes(ctx: ContextoAcao, a: AcaoBay): Promise<string> {
  const d = DadosAcaoBay.parse({ ...a.dados, tipo: a.tipo });
  if (!ehDadosInstrucoes(d)) throw new Error(`Ação fora do grupo instruções: ${d.tipo}`);
  const projeto = buscarProjetoDaAcao(ctx, a.projetoId!);
  if (!projeto) throw new BadRequestException({ mensagem: 'Projeto não encontrado.' });
  switch (d.tipo) {
    case 'importar_skills':
      return executarImportar(ctx, a, projeto);
    case 'gerar_instrucoes':
      return executarGerar(ctx, projeto);
    case 'reindexar_grafo':
      return executarReindexar(ctx, d, projeto);
  }
}

/** Um repositório de workspace não recebe instruções nem importação: a mensagem da tela. */
function recusaDoRepositorio(ctx: ContextoAcao, projeto: ProjetoDaAcao): string | null {
  try {
    projetoQueGrava(ctx.banco, projeto.id);
    return null;
  } catch (erro) {
    return mensagemDe(erro);
  }
}

// ── importar_skills ──────────────────────────────────────────────────────────

const itensDoCartao = (a: AcaoBay) => (a.dados['itens'] as ItemDoCartao[] | undefined) ?? [];
const itensDeFora = (a: AcaoBay) => (a.dados['deFora'] as ItemDeFora[] | undefined) ?? [];

/** O destino da sugestão, dentro do que o tipo aceita (regras só vão para as instruções do projeto), como a tela. */
function destinoSugerido(item: ItemImportacao): 'workspace' | 'biblioteca' | null {
  if (item.sugestao === 'ignorar') return null;
  if (item.tipo === 'regras' && item.sugestao !== 'workspace') return null;
  return item.sugestao;
}

async function validarImportar(ctx: ContextoAcao, a: AcaoBay, d: Dados<'importar_skills'>, projeto: ProjetoDaAcao): Promise<AcaoBay> {
  a.titulo = `Importar skills para ${projeto.nome}`;
  const recusa = recusaDoRepositorio(ctx, projeto);
  if (recusa) return { ...a, erros: [recusa] };
  let pasta: string;
  try {
    pasta = caminhoCompleto(d.pasta);
  } catch (erro) {
    return { ...a, erros: [mensagemDe(erro)] };
  }
  if (!existsSync(pasta)) return { ...a, erros: [`${FALTA_PASTA_DAS_SKILLS} (${pasta} não existe)`] };
  // A mesma análise da tela: lê a pasta e pede o destino ao modelo pequeno; nada é gravado no projeto.
  let analise;
  try {
    analise = await ctx.importacao.analisar({ projetoId: projeto.id, origens: [pasta] });
  } catch (erro) {
    return { ...a, erros: [mensagemDe(erro)] };
  }
  const entram: ItemDoCartao[] = [];
  const deFora: ItemDeFora[] = [];
  const linhas: string[] = [];
  let comCaminhosFixos = 0;
  for (const item of analise.itens) {
    const destino = destinoSugerido(item);
    const marcas: string[] = [];
    if (item.caminhosFixos.length) marcas.push(`${plural(item.caminhosFixos.length, 'caminho fixo', 'caminhos fixos')}`);
    if (item.criaBranchOuWorktree.length) marcas.push('cria branch ou worktree');
    if (item.conflitos?.length) marcas.push('faz o que o processo de entrega já faz');
    if (item.pulados.length) marcas.push(`${plural(item.pulados.length, 'arquivo pulado', 'arquivos pulados')}`);
    let alvo: string;
    if (item.achadosInjecao.length) {
      // Trecho suspeito de prompt injection: só a tela de importação confirma (D-019); o Bay nunca confirma.
      alvo = 'fica de fora: trecho suspeito';
      deFora.push({ id: item.id, nome: item.nome });
    } else if (!destino) {
      alvo = `não importa (${item.motivo})`;
    } else if (destino === 'workspace' && item.jaExiste) {
      alvo = 'já existe no projeto: não é sobrescrito';
    } else {
      alvo = ROTULO_DESTINO[destino];
      entram.push({ id: item.id, nome: item.nome, destino });
      if (item.caminhosFixos.length) comCaminhosFixos++;
    }
    linhas.push(`${item.nome} (${item.tipo}) → ${alvo}${marcas.length ? ` · ${marcas.join(' · ')}` : ''}`);
  }
  a.titulo = `Importar ${plural(entram.length, 'item', 'itens')} para ${projeto.nome}`;
  a.detalhes = [`Pasta: ${pasta}`, ...linhas.slice(0, 30), ...(linhas.length > 30 ? [`e mais ${linhas.length - 30}`] : [])];
  const avisos = [
    ...analise.avisos,
    deFora.length
      ? `Ficam de fora ${lista(deFora.map((i) => i.nome))}, com trechos que parecem instrução escondida: para importá-los, abra a importação, leia e confirme lá.`
      : null,
    comCaminhosFixos ? `${plural(comCaminhosFixos, 'item tem', 'itens têm')} caminhos fixos: entram como estão; a correção é na tela de importação.` : null,
  ].filter((x): x is string => !!x);
  a.aviso = avisos.length ? avisos.join(' ') : null;
  // A execução importa exatamente os itens da prévia, com o destino sugerido.
  a.dados = { ...a.dados, pasta, itens: entram, deFora };
  if (!entram.length)
    return {
      ...a,
      erros: [
        deFora.length && deFora.length === analise.itens.length
          ? 'Todos os itens têm trechos suspeitos: abra a importação para ler e confirmar.'
          : `Nada para importar de ${pasta}.`,
      ],
    };
  return { ...a, erros: [] };
}

async function executarImportar(ctx: ContextoAcao, a: AcaoBay, projeto: ProjetoDaAcao): Promise<string> {
  const itens = itensDoCartao(a);
  const deFora = itensDeFora(a);
  if (!itens.length) throw new BadRequestException({ mensagem: 'O cartão não tem a prévia da importação: peça um novo cartão.' });
  // Nunca `confirmarAchados`: os itens com trecho suspeito nem vão no pedido.
  const r = await ctx.importacao.aplicar({
    projetoId: projeto.id,
    itens: itens.map((i) => ({ id: i.id, destino: i.destino, corrigirCaminhos: false })),
    confirmarAchados: [],
  });
  const nome = (id: string) => itens.find((i) => i.id === id)?.nome ?? id;
  const vencida = (motivo: string) => /última análise|analise a pasta de novo/i.test(motivo);
  const importados = r.importados.map((i) => `${nome(i.id)} → ${ROTULO_DESTINO[i.destino as 'workspace' | 'biblioteca'] ?? i.destino}`);
  return [
    importados.length ? `Importei ${plural(importados.length, 'item', 'itens')} em ${projeto.nome}: ${lista(importados)}.` : 'Nenhum item foi importado.',
    ...r.ignorados.map((i) => `${nome(i.id)} não entrou: ${vencida(i.motivo) ? 'a análise venceu (houve outra depois deste cartão); peça um novo cartão.' : i.motivo}`),
    ...r.avisos,
    ...(r.duplicatasGlobais.length
      ? [`${plural(r.duplicatasGlobais.length, 'item continua', 'itens continuam')} também em ~/.claude: a cópia global sai pela tela de importação.`]
      : []),
    ...(deFora.length
      ? [
          `${deFora.length === 1 ? 'Ficou de fora 1 item' : `Ficaram de fora ${deFora.length} itens`} (${lista(deFora.map((i) => i.nome))}), com trechos que parecem instrução escondida. ${OFERECE_IMPORTACAO}`,
        ]
      : []),
  ].join(' ');
}

// ── gerar_instrucoes ─────────────────────────────────────────────────────────

async function validarGerar(ctx: ContextoAcao, a: AcaoBay, projeto: ProjetoDaAcao): Promise<AcaoBay> {
  a.titulo = `Gerar as instruções de ${projeto.nome}`;
  const recusa = recusaDoRepositorio(ctx, projeto);
  if (recusa) return { ...a, erros: [recusa] };
  // A lista da tela de Instruções (só leitura): o que muda, o que fica e o que tem erro.
  const l = await ctx.instrucoes.listar(projeto.id);
  const gerados = l.arquivos.filter((x) => x.papel === 'gerado');
  const caminhos = (estados: string[]) => gerados.filter((x) => estados.includes(x.estado)).map((x) => x.caminho);
  const comErro = l.arquivos.filter((x) => x.erro).map((x) => x.caminho);
  const detalhes: string[] = [];
  if (!l.gerado) {
    detalhes.push(
      l.gerarArquivos
        ? 'Primeira geração: cria as fontes em .bayeux (se faltarem) e gera o AGENTS.md, o CLAUDE.md e a pasta .claude.'
        : 'Primeira geração: cria as fontes em .bayeux (se faltarem) e gera só o AGENTS.md e o CLAUDE.md.',
    );
    if (existsSync(join(projeto.caminho, 'CLAUDE.md'))) detalhes.push('O CLAUDE.md que já existe fica como está; o Bayeux só acrescenta o trecho dele no fim, entre marcadores.');
  } else {
    const atualiza = caminhos(['fonte-mudou', 'ausente']);
    detalhes.push(atualiza.length ? `Atualiza: ${lista(atualiza)}` : 'Os gerados estão em dia: nada deve mudar.');
  }
  const editados = caminhos(['editado-a-mao']);
  const deFora = caminhos(['de-fora']);
  if (editados.length) detalhes.push(`Fica como está (editado à mão): ${lista(editados)}`);
  if (deFora.length) detalhes.push(`Fica como está (de fora do Bayeux): ${lista(deFora)}`);
  if (comErro.length) detalhes.push(`Fica de fora (fonte com erro): ${lista(comErro)}`);
  detalhes.push('Nada é sobrescrito: arquivo de fora ou editado à mão só muda pela tela de Instruções.');
  a.detalhes = detalhes;
  return { ...a, erros: [] };
}

async function executarGerar(ctx: ContextoAcao, projeto: ProjetoDaAcao): Promise<string> {
  // Sem `sobrescrever`: o que foi editado à mão ou é de fora fica como está.
  const r: RelatorioGeracao = await ctx.instrucoes.gerar(projeto.id, []);
  const feitos = [
    r.criados.length && plural(r.criados.length, 'criado', 'criados'),
    r.atualizados.length && plural(r.atualizados.length, 'atualizado', 'atualizados'),
    r.removidos.length && plural(r.removidos.length, 'removido', 'removidos'),
  ].filter(Boolean);
  return [
    feitos.length ? `Gerei as instruções de ${projeto.nome}: ${feitos.join(', ')}.` : `As instruções de ${projeto.nome} já estavam em dia.`,
    ...(r.criados.length + r.atualizados.length ? [`Arquivos: ${lista([...r.criados, ...r.atualizados])}.`] : []),
    ...(r.preservados.length ? [`Ficaram como estavam, por serem de fora do Bayeux: ${lista(r.preservados)}.`] : []),
    ...(r.pulados.length ? [`Não sobrescrevi o que foi editado à mão: ${lista(r.pulados)}.`] : []),
    ...(r.erros.length ? [`Ficaram de fora por erro na fonte: ${lista(r.erros.map((e) => e.caminho))}.`] : []),
  ].join(' ');
}

// ── reindexar_grafo ──────────────────────────────────────────────────────────

/** O que reindexar: o projeto, o repositório pedido, ou cada repositório do workspace. */
function alvosDoGrafo(ctx: ContextoAcao, projeto: ProjetoDaAcao): ProjetoDaAcao[] {
  if (projeto.tipo !== 'workspace') return [projeto];
  return ctx.banco
    .select()
    .from(projetos)
    .where(and(eq(projetos.workspaceId, projeto.id), eq(projetos.tipo, 'repositorio')))
    .all();
}

const rotuloDoAlvo = (p: ProjetoDaAcao) => p.repoId ?? p.nome;

async function validarReindexar(ctx: ContextoAcao, a: AcaoBay, projeto: ProjetoDaAcao): Promise<AcaoBay> {
  a.titulo = `Reindexar o grafo de ${projeto.nome}`;
  const completo = a.dados['completo'] === true;
  const alvos = alvosDoGrafo(ctx, projeto);
  if (!alvos.length) return { ...a, erros: [`${MENSAGEM_GRAFO_WORKSPACE} O workspace ${projeto.nome} ainda não tem repositórios.`] };
  const indexando = alvos.filter((p) => ctx.grafo.estado(p.id).status === 'indexando');
  a.detalhes = [
    ...(projeto.tipo === 'workspace' ? [`Repositórios: ${alvos.map(rotuloDoAlvo).join(', ')} (cada um tem o seu grafo)`] : [`Pasta: ${projeto.caminho}`]),
    completo ? 'Completo: reanalisa todos os arquivos.' : 'Incremental: reanalisa só os arquivos que mudaram.',
    'Roda em segundo plano: o grafo atualiza sozinho quando terminar.',
  ];
  if (indexando.length) {
    const quem = projeto.tipo === 'workspace' ? lista(indexando.map(rotuloDoAlvo)) : projeto.nome;
    return { ...a, erros: [`O grafo de ${quem} já está sendo indexado: espere terminar.`] };
  }
  return { ...a, erros: [] };
}

async function executarReindexar(ctx: ContextoAcao, d: Dados<'reindexar_grafo'>, projeto: ProjetoDaAcao): Promise<string> {
  const alvos = alvosDoGrafo(ctx, projeto);
  if (!alvos.length) throw new BadRequestException({ mensagem: `O workspace ${projeto.nome} ainda não tem repositórios.` });
  // Não espera o fim: a indexação roda em segundo plano, como pelo botão da tela.
  for (const alvo of alvos) ctx.grafo.indexar(alvo.id, d.completo ?? false);
  if (projeto.tipo === 'workspace') return `Comecei a reindexar o grafo de ${alvos.map(rotuloDoAlvo).join(', ')} (workspace ${projeto.nome}).`;
  return `Comecei a reindexar o grafo de ${projeto.nome}.`;
}
