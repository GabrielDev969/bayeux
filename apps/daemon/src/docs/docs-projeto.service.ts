import {
  lerRefPacote,
  refPacote,
  type ConsultaLib,
  type DependenciaProjeto,
  type DocsDoProjeto,
  type ExemploTestado,
  type ManifestoBayeux,
  type ResolucaoLib,
  type ResultadoBuscaDocs,
  type ResumoDocs,
} from '@bayeux/core';
import { acharDependencia, dentroDaFaixa, escolherPacote, lerDependencias } from '@bayeux/docs';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { realpath } from 'node:fs/promises';
import { sep } from 'node:path';
import { BANCO, type Banco } from '../banco/banco';
import { pedidosDocs, projetos } from '../banco/schema';
import { buscarProjeto, dadosDe, projetoQueGrava } from '../comum/projeto';
import { EventosService } from '../eventos/eventos.service';
import { InstrucoesService } from '../instrucoes/instrucoes.service';
import { ManifestoService } from '../projetos/manifesto.service';
import { DocsService, type PacoteIndexado } from './docs.service';

/** O que se sabe do projeto de onde vem uma consulta: dependências e pacotes registrados no `bayeux.json`. */
interface ContextoProjeto {
  projetoId: string | null;
  deps: DependenciaProjeto[];
  referenciados: Set<string>;
}

const SEM_PROJETO: ContextoProjeto = { projetoId: null, deps: [], referenciados: new Set() };

interface Resolvido {
  resolucao: ResolucaoLib;
  pacote: PacoteIndexado | null;
}

/** Registra (ou troca a versão de) um pacote de docs no manifesto; `null` tira. Uma versão por pacote. */
function registrarDocs(manifesto: ManifestoBayeux, id: string, versao: string | null): ManifestoBayeux {
  const lista = (manifesto.biblioteca.docs ?? []).filter((t) => (lerRefPacote(t)?.id ?? t) !== id);
  if (versao !== null) lista.push(refPacote(id, versao));
  lista.sort();
  return { ...manifesto, biblioteca: { ...manifesto.biblioteca, docs: lista } };
}

/**
 * Documentação versionada no projeto e nas consultas dos agentes (v0.8): resolve a lib pela versão
 * do projeto (ordem de busca: exata → compatível com aviso → nenhuma, que vira pedido de "Criar
 * pacote"), busca os trechos, registra pacotes no `bayeux.json` e avisa quando a versão do projeto
 * sai da faixa do pacote.
 */
@Injectable()
export class DocsProjetoService {
  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly docs: DocsService,
    private readonly manifestos: ManifestoService,
    private readonly instrucoes: InstrucoesService,
    private readonly eventos: EventosService,
  ) {}

  // ── contexto ──────────────────────────────────────────────────────────────

  /** Projeto pelo id ou pela pasta (cwd do Claude Code no terminal: a pasta do projeto ou uma subpasta). */
  private async projetoDe(consulta: { projetoId?: string; pasta?: string }) {
    if (consulta.projetoId) return buscarProjeto(this.banco, consulta.projetoId);
    if (!consulta.pasta) return null;
    // O projeto é guardado pelo caminho real (no macOS, /var é link para /private/var).
    const pasta = (await realpath(consulta.pasta).catch(() => consulta.pasta!)).replace(/[\\/]+$/, '');
    const todos = this.banco.select().from(projetos).all();
    return todos.filter((p) => pasta === p.caminho || pasta.startsWith(p.caminho + sep)).sort((a, b) => b.caminho.length - a.caminho.length)[0] ?? null;
  }

  private async contexto(consulta: { projetoId?: string; pasta?: string }): Promise<ContextoProjeto> {
    const projeto = await this.projetoDe(consulta);
    if (!projeto) return SEM_PROJETO;
    const [deps, manifesto] = await Promise.all([lerDependencias(projeto.caminho), this.manifestos.lerSeValido(dadosDe(this.banco, projeto))]);
    return { projetoId: projeto.id, deps, referenciados: new Set(manifesto?.biblioteca.docs ?? []) };
  }

  private resolverNoContexto(ctx: ContextoProjeto, nome: string, versaoPedida: string | undefined, registrarPedido: boolean): Resolvido {
    const candidatos = this.docs.candidatos(nome);
    const nomes = [nome, ...new Set(candidatos.flatMap((c) => c.dependencias))];
    const dep = acharDependencia(ctx.deps, nomes);
    const versao = versaoPedida?.trim() || dep?.versao || null;
    const escolha = escolherPacote(
      candidatos.map((c) => ({ ref: c.ref, versao: c.versao, faixa: c.faixa, verificado: c.verificado, referenciado: ctx.referenciados.has(c.ref) })),
      versao,
    );
    const pacote = escolha.candidato ? candidatos.find((c) => c.ref === escolha.candidato!.ref)! : null;
    if (!pacote && registrarPedido && ctx.projetoId) this.registrarPedido(ctx.projetoId, dep?.nome ?? nome.trim(), versao, dep?.homepage ?? null);
    return {
      pacote,
      resolucao: {
        encaixe: escolha.encaixe,
        ...(pacote ? { pacote: pacote.ref, verificado: pacote.verificado } : {}),
        versao,
        ...(escolha.aviso ? { aviso: escolha.aviso } : {}),
        outros: candidatos.map((c) => c.ref).filter((r) => r !== pacote?.ref),
      },
    };
  }

  private registrarPedido(projetoId: string, lib: string, versao: string | null, link: string | null): void {
    const linha = { projetoId, lib, versao, link, pedidoEm: new Date().toISOString() };
    this.banco
      .insert(pedidosDocs)
      .values(linha)
      .onConflictDoUpdate({ target: [pedidosDocs.projetoId, pedidosDocs.lib], set: { versao, link, pedidoEm: linha.pedidoEm } })
      .run();
    this.eventos.emitir({ tipo: 'projeto.docs', projetoId });
  }

  // ── consultas dos agentes ─────────────────────────────────────────────────

  async resolver(consulta: ConsultaLib): Promise<ResolucaoLib> {
    await this.docs.sincronizar();
    return this.resolverNoContexto(await this.contexto(consulta), consulta.nome, consulta.versao, true).resolucao;
  }

  async buscar(consulta: ConsultaLib & { tema: string; limite: number }): Promise<ResultadoBuscaDocs> {
    await this.docs.sincronizar();
    const { resolucao, pacote } = this.resolverNoContexto(await this.contexto(consulta), consulta.nome, consulta.versao, true);
    return { resolucao, trechos: pacote ? this.docs.trechos(pacote.ref, consulta.tema, consulta.limite) : [] };
  }

  async lerResumo(consulta: ConsultaLib): Promise<ResumoDocs> {
    await this.docs.sincronizar();
    const { resolucao, pacote } = this.resolverNoContexto(await this.contexto(consulta), consulta.nome, consulta.versao, true);
    if (!pacote) return { resolucao, resumo: '', mudancas: '' };
    const [resumo, mudancas] = await Promise.all([
      this.docs.arquivo(pacote.id, pacote.versao, 'resumo.md'),
      this.docs.arquivo(pacote.id, pacote.versao, 'mudancas.md'),
    ]);
    return { resolucao, resumo, mudancas };
  }

  /**
   * O agente rodou um exemplo do pacote com sucesso: a prova fica pendente até o usuário confirmar na
   * biblioteca. O agente não marca o pacote como verificado sozinho (o relato pode ser falso).
   */
  async exemploTestado(projetoId: string, codigoTarefa: string, entrada: ExemploTestado): Promise<string> {
    await this.docs.sincronizar();
    const { pacote, resolucao } = this.resolverNoContexto(await this.contexto({ projetoId }), entrada.lib, undefined, false);
    if (!pacote) throw new BadRequestException({ mensagem: `Não há pacote de documentação para "${entrada.lib}" neste projeto.${resolucao.aviso ? ` ${resolucao.aviso}` : ''}` });
    const nome = entrada.exemplo.replace(/^exemplos\//, '');
    const arquivos = await this.docs.arquivos(pacote.id, pacote.versao);
    const exemplos = arquivos.filter((a) => a.caminho.startsWith('exemplos/')).map((a) => a.caminho.slice('exemplos/'.length));
    if (!exemplos.includes(nome)) {
      throw new BadRequestException({
        mensagem: `O pacote ${pacote.ref} não tem o exemplo "${nome}". Exemplos: ${exemplos.join(', ') || 'nenhum'}.`,
      });
    }
    await this.docs.registrarVerificacaoPendente(pacote.id, pacote.versao, {
      tarefa: codigoTarefa,
      exemplo: nome,
      comando: entrada.comando,
      saida: entrada.saida.slice(-4000),
    });
    return `Prova do exemplo ${nome} registrada no pacote ${pacote.ref} (tarefa ${codigoTarefa}). O usuário confirma na biblioteca antes de o pacote virar verificado.`;
  }

  // ── no projeto ────────────────────────────────────────────────────────────

  async estado(projetoId: string): Promise<DocsDoProjeto> {
    const projeto = buscarProjeto(this.banco, projetoId);
    await this.docs.sincronizar();
    const [deps, manifesto] = await Promise.all([lerDependencias(projeto.caminho), this.manifestos.lerSeValido(dadosDe(this.banco, projeto))]);
    const indexados = this.docs.indexados();
    const porRef = new Map(indexados.map((p) => [p.ref, p]));
    const refs = manifesto?.biblioteca.docs ?? [];
    const ctx: ContextoProjeto = { projetoId, deps, referenciados: new Set(refs) };

    const referenciados: DocsDoProjeto['referenciados'] = [];
    for (const ref of refs) {
      const lido = lerRefPacote(ref);
      if (!lido) continue;
      const p = porRef.get(ref);
      const dep = acharDependencia(deps, [lido.id, ...(p?.dependencias ?? [])]);
      referenciados.push({
        ref,
        id: lido.id,
        versao: lido.versao,
        instalado: !!p,
        verificado: p?.verificado ?? false,
        faixa: p?.faixa ?? null,
        dependencia: dep?.nome ?? null,
        versaoProjeto: dep?.versao ?? null,
        foraDaFaixa: !!(p && dep?.versao && !dentroDaFaixa(p.faixa, dep.versao)),
      });
    }

    // Sugestões: pacotes instalados que casam com uma dependência e ainda não estão no projeto.
    const idsNoProjeto = new Set(referenciados.filter((r) => !r.foraDaFaixa).map((r) => r.id));
    const sugestoes: DocsDoProjeto['sugestoes'] = [];
    const vistas = new Set<string>();
    for (const dep of deps) {
      if (vistas.has(dep.nome)) continue;
      vistas.add(dep.nome);
      const { pacote, resolucao } = this.resolverNoContexto(ctx, dep.nome, undefined, false);
      if (!pacote || idsNoProjeto.has(pacote.id) || sugestoes.some((s) => s.ref === pacote.ref) || ctx.referenciados.has(pacote.ref)) continue;
      sugestoes.push({ ref: pacote.ref, dependencia: dep.nome, versaoProjeto: dep.versao, encaixe: resolucao.encaixe, verificado: pacote.verificado });
    }

    // Pedidos que continuam sem pacote (os que já têm saem sozinhos).
    const pedidos: DocsDoProjeto['pedidos'] = [];
    for (const l of this.banco.select().from(pedidosDocs).where(eq(pedidosDocs.projetoId, projetoId)).all()) {
      const { pacote } = this.resolverNoContexto(ctx, l.lib, l.versao ?? undefined, false);
      if (pacote) {
        this.banco.delete(pedidosDocs).where(and(eq(pedidosDocs.projetoId, projetoId), eq(pedidosDocs.lib, l.lib))).run();
        continue;
      }
      pedidos.push({ lib: l.lib, versao: l.versao, link: l.link, pedidoEm: l.pedidoEm });
    }

    return { referenciados, sugestoes, pedidos, dependencias: deps };
  }

  /** Registra o pacote no `bayeux.json` (troca a versão se outra do mesmo pacote já estiver) e regenera as instruções. */
  async adicionar(projetoId: string, ref: string): Promise<DocsDoProjeto> {
    projetoQueGrava(this.banco, projetoId);
    const lido = lerRefPacote(ref);
    if (!lido) throw new BadRequestException({ mensagem: `Referência inválida: ${ref}` });
    await this.docs.sincronizar();
    if (!this.docs.indexados().some((p) => p.ref === ref)) throw new NotFoundException({ mensagem: `O pacote ${ref} não está instalado.` });
    await this.gravarNoManifesto(projetoId, lido.id, lido.versao);
    return this.estado(projetoId);
  }

  async remover(projetoId: string, ref: string): Promise<DocsDoProjeto> {
    projetoQueGrava(this.banco, projetoId);
    const lido = lerRefPacote(ref);
    if (!lido) throw new BadRequestException({ mensagem: `Referência inválida: ${ref}` });
    const projeto = buscarProjeto(this.banco, projetoId);
    const manifesto = await this.manifestos.lerSeValido(dadosDe(this.banco, projeto));
    if (!manifesto?.biblioteca.docs.includes(ref)) throw new NotFoundException({ mensagem: `${ref} não está no projeto.` });
    await this.gravarNoManifesto(projetoId, lido.id, null);
    return this.estado(projetoId);
  }

  async descartarPedido(projetoId: string, lib: string): Promise<DocsDoProjeto> {
    projetoQueGrava(this.banco, projetoId);
    buscarProjeto(this.banco, projetoId);
    this.banco.delete(pedidosDocs).where(and(eq(pedidosDocs.projetoId, projetoId), eq(pedidosDocs.lib, lib))).run();
    this.eventos.emitir({ tipo: 'projeto.docs', projetoId });
    return this.estado(projetoId);
  }

  private async gravarNoManifesto(projetoId: string, id: string, versao: string | null): Promise<void> {
    await this.instrucoes.aplicarFontes(projetoId, async (_pasta, dados) => {
      const manifesto = await this.manifestos.ler(dados);
      if (!manifesto) throw new NotFoundException({ mensagem: `O projeto não tem ${dados.relativa}/bayeux.json válido.` });
      await this.manifestos.gravar(dados, registrarDocs(manifesto, id, versao));
      return [`${dados.relativa}/bayeux.json`];
    });
    this.eventos.emitir({ tipo: 'projeto.docs', projetoId });
  }
}
