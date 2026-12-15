import {
  ROTULO_TIPO_ITEM,
  type AdicionarAoProjeto,
  type ArquivoItem,
  type BibliotecaDoProjeto,
  type DiffBiblioteca,
  type InstaladoBiblioteca,
  type ManifestoBayeux,
  type TipoItem,
} from '@bayeux/core';
import {
  arquivosDoProjeto,
  arquivosNoProjeto,
  chaveItem,
  compararVersoes,
  detectarLinguagens,
  diffLinhas,
  hashDosArquivos,
  instaladosDoManifesto,
  lerArquivosItem,
  principalNoProjeto,
  registrarNoManifesto,
  resolverItens,
  sugestoesParaProjeto,
  type ItemLido,
  type ItemResolvido,
} from '@bayeux/library';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { BANCO, type Banco } from '../banco/banco';
import { apagar, gravar, lerTexto, listarArquivos } from '../comum/arquivos';
import { basename } from 'node:path';
import { buscarProjeto, dadosDe, projetoQueGrava, type LinhaProjeto } from '../comum/projeto';
import { ContasService } from '../contas/contas.service';
import { EventosService } from '../eventos/eventos.service';
import { coletarContexto } from '../instrucoes/contexto';
import { InstrucoesService } from '../instrucoes/instrucoes.service';
import type { DadosDoProjeto } from '../projetos/dados';
import { ManifestoService } from '../projetos/manifesto.service';
import { BibliotecaService } from './biblioteca.service';

/** Tudo o que a biblioteca precisa saber de um projeto para resolver os itens dele. */
interface Contexto {
  projeto: LinhaProjeto;
  dados: DadosDoProjeto;
  raiz: string;
  contaId: string;
  itens: ItemLido[];
  resolvidos: Map<string, ItemResolvido>;
  manifesto: ManifestoBayeux | null;
}

const artigo = (tipo: TipoItem) => (tipo === 'skill' || tipo === 'equipe' ? 'a' : 'o');

/**
 * Itens da biblioteca dentro de um projeto (v0.7): sugestões pela stack, cópia com versão para a fonte
 * em `.bayeux/` (o adaptador do Claude Code sai dela), registro `id@versao` no `bayeux.json`, aviso de
 * versão nova com diff e atualização opcional. Usa a biblioteca da conta do projeto.
 */
@Injectable()
export class BibliotecaProjetoService {
  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly biblioteca: BibliotecaService,
    private readonly manifestos: ManifestoService,
    private readonly instrucoes: InstrucoesService,
    private readonly contas: ContasService,
    private readonly eventos: EventosService,
  ) {}

  async estado(projetoId: string): Promise<BibliotecaDoProjeto> {
    const projeto = buscarProjeto(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    const contaId = this.contas.resolver(null, null, projeto.contaId);
    const { raiz } = this.biblioteca.daConta(contaId);
    const [{ itens, perfis }, linguagens, contexto, manifesto] = await Promise.all([
      this.biblioteca.lerTudo(raiz),
      detectarLinguagens(projeto.caminho),
      // A pasta de um workspace não é um projeto: não há stack a sugerir olhando a raiz.
      projeto.tipo === 'workspace' ? Promise.resolve({ pacotes: [], stack: {}, comandos: [] }) : coletarContexto(projeto.caminho),
      this.manifestos.lerSeValido(dados),
    ]);
    const perfisMeta = perfis.map((p) => p.metadados);
    const instalados = instaladosDoManifesto(manifesto);
    const chavesInstaladas = new Set(instalados.map((i) => chaveItem(i.tipo, i.id)));

    // O projeto vence: um item com o mesmo nome em `.bayeux/` que não veio da biblioteca não é sugerido.
    const proprios = new Set<string>();
    const caminhosProprios = new Map<string, string>();
    for (const [chave, { item }] of resolverItens(itens, perfisMeta, linguagens)) {
      if (chavesInstaladas.has(chave)) continue;
      const caminho = principalNoProjeto(item.metadados.tipo, item.metadados.id, dados.relativa);
      if ((await lerTexto(projeto.caminho, caminho)) !== null) {
        proprios.add(chave);
        caminhosProprios.set(chave, caminho);
      }
    }

    const { sugestoes, sobrepostos } = sugestoesParaProjeto({
      itens,
      perfis: perfisMeta,
      linguagens,
      stack: contexto.stack,
      instalados: chavesInstaladas,
      proprios,
    });

    const resolvidos = resolverItens(itens, perfisMeta, linguagens);
    const ctx: Contexto = { projeto, dados, raiz, contaId, itens, resolvidos, manifesto };
    const lista: InstaladoBiblioteca[] = [];
    for (const i of instalados) lista.push(await this.situacao(ctx, i.tipo, i.id, i.versao));

    return {
      contaId,
      linguagens,
      sugestoes: sugestoes.map((s) => ({ ...this.biblioteca.paraItem(s.item), origem: s.origem, frameworksEmComum: s.frameworksEmComum })),
      instalados: lista,
      proprios: sobrepostos.map((s) => {
        const chave = chaveItem(s.item.metadados.tipo, s.item.metadados.id);
        return { tipo: s.item.metadados.tipo, id: s.item.metadados.id, caminho: caminhosProprios.get(chave)! };
      }),
    };
  }

  /** Copia o item para a fonte do projeto, registra no `bayeux.json` e regenera o `.claude/` (se o projeto já foi gerado). */
  async adicionar(projetoId: string, corpo: AdicionarAoProjeto): Promise<BibliotecaDoProjeto> {
    projetoQueGrava(this.banco, projetoId);
    const ctx = await this.contexto(projetoId);
    const chave = chaveItem(corpo.tipo, corpo.id);
    const resolvido = ctx.resolvidos.get(chave);
    if (!resolvido) {
      throw new NotFoundException({ mensagem: `"${corpo.id}" não está na biblioteca ou não combina com a stack deste projeto.` });
    }
    if (instaladosDoManifesto(ctx.manifesto).some((i) => i.tipo === corpo.tipo && i.id === corpo.id)) {
      throw new ConflictException({ mensagem: `"${corpo.id}" já está no projeto.` });
    }
    const principal = principalNoProjeto(corpo.tipo, corpo.id, ctx.dados.relativa);
    if ((await lerTexto(ctx.projeto.caminho, principal)) !== null) {
      throw new ConflictException({
        mensagem: `O projeto já tem ${artigo(corpo.tipo)} ${ROTULO_TIPO_ITEM[corpo.tipo].toLowerCase()} "${corpo.id}" (${principal}); o do projeto vale.`,
      });
    }
    await this.copiar(ctx, resolvido, new Map());
    return this.estado(projetoId);
  }

  async diff(projetoId: string, tipo: TipoItem, id: string): Promise<DiffBiblioteca> {
    const ctx = await this.contexto(projetoId);
    const { instalado, resolvido } = this.instalado(ctx, tipo, id);
    const doProjeto = await this.arquivosNoProjeto(ctx.projeto.caminho, ctx.dados, tipo, id);
    const novos = await lerArquivosItem(ctx.raiz, resolvido.item.perfil, tipo, id);
    const situacao = await this.situacao(ctx, tipo, id, instalado.versao);
    const caminhos = [...new Set([...doProjeto.map((a) => a.caminho), ...novos.map((a) => a.caminho)])].sort();
    const arquivos = caminhos
      .map((caminho) => {
        const antes = doProjeto.find((a) => a.caminho === caminho)?.conteudo ?? '';
        const depois = novos.find((a) => a.caminho === caminho)?.conteudo ?? '';
        return { caminho, ...diffLinhas(antes, depois) };
      })
      .filter((a) => a.linhas.some((l) => l.tipo !== 'igual'));
    return { tipo, id, de: instalado.versao, para: resolvido.item.metadados.versao, editadoNoProjeto: situacao.editadoNoProjeto, arquivos };
  }

  /** Aplica a versão que a biblioteca tem hoje (sobrescreve a cópia do projeto, mesmo editada). */
  async atualizar(projetoId: string, tipo: TipoItem, id: string): Promise<BibliotecaDoProjeto> {
    projetoQueGrava(this.banco, projetoId);
    const ctx = await this.contexto(projetoId);
    const { resolvido } = this.instalado(ctx, tipo, id);
    await this.copiar(ctx, resolvido, await this.mapaNoProjeto(ctx.projeto.caminho, ctx.dados, tipo, id));
    return this.estado(projetoId);
  }

  /** Tira o item do projeto: apaga a cópia em `.bayeux/` e o registro no `bayeux.json`. */
  async remover(projetoId: string, tipo: TipoItem, id: string): Promise<BibliotecaDoProjeto> {
    projetoQueGrava(this.banco, projetoId);
    const ctx = await this.contexto(projetoId);
    if (!instaladosDoManifesto(ctx.manifesto).some((i) => i.tipo === tipo && i.id === id)) {
      throw new NotFoundException({ mensagem: `"${id}" não foi adicionado da biblioteca a este projeto.` });
    }
    const atuais = await this.mapaNoProjeto(ctx.projeto.caminho, ctx.dados, tipo, id);
    await this.instrucoes.aplicarFontes(projetoId, async (pasta, dados) => {
      for (const caminho of atuais.keys()) await apagar(pasta, caminho, dados.relativa);
      const manifesto = (await this.manifestos.ler(dados)) ?? ctx.manifesto;
      if (manifesto) await this.manifestos.gravar(dados, registrarNoManifesto(manifesto, tipo, id, null));
      return [...atuais.keys()];
    });
    this.eventos.emitir({ tipo: 'projeto.biblioteca', projetoId });
    return this.estado(projetoId);
  }

  // ── auxiliares ──────────────────────────────────────────────────────────────

  private async contexto(projetoId: string): Promise<Contexto> {
    const projeto = buscarProjeto(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    const contaId = this.contas.resolver(null, null, projeto.contaId);
    const { raiz } = this.biblioteca.daConta(contaId);
    const [{ itens, perfis }, linguagens, manifesto] = await Promise.all([
      this.biblioteca.lerTudo(raiz),
      detectarLinguagens(projeto.caminho),
      this.manifestos.lerSeValido(dados),
    ]);
    return { projeto, dados, raiz, contaId, itens, resolvidos: resolverItens(itens, perfis.map((p) => p.metadados), linguagens), manifesto };
  }

  /** O item instalado e o que a biblioteca tem hoje para ele (a versão do nível que vale ou, se não combinar mais, a global). */
  private instalado(ctx: Contexto, tipo: TipoItem, id: string): { instalado: { versao: string }; resolvido: ItemResolvido } {
    const instalado = instaladosDoManifesto(ctx.manifesto).find((i) => i.tipo === tipo && i.id === id);
    if (!instalado) throw new NotFoundException({ mensagem: `"${id}" não foi adicionado da biblioteca a este projeto.` });
    const resolvido = this.disponivel(ctx, tipo, id);
    if (!resolvido) throw new NotFoundException({ mensagem: `"${id}" não está mais na biblioteca.` });
    return { instalado, resolvido };
  }

  private disponivel(ctx: Contexto, tipo: TipoItem, id: string): ItemResolvido | null {
    const resolvido = ctx.resolvidos.get(chaveItem(tipo, id));
    if (resolvido) return resolvido;
    const global = ctx.itens.find((i) => i.perfil === null && i.metadados.tipo === tipo && i.metadados.id === id);
    return global ? { item: global, origem: { nivel: 'global' } } : null;
  }

  private async situacao(ctx: Contexto, tipo: TipoItem, id: string, versaoInstalada: string): Promise<InstaladoBiblioteca> {
    const resolvido = this.disponivel(ctx, tipo, id);
    const doProjeto = await this.arquivosNoProjeto(ctx.projeto.caminho, ctx.dados, tipo, id);
    const ausente = (await lerTexto(ctx.projeto.caminho, principalNoProjeto(tipo, id, ctx.dados.relativa))) === null;
    let editadoNoProjeto = false;
    if (resolvido && !ausente) {
      // A cópia instalada é a da versão guardada em `.versoes/`; se o projeto mudou depois, foi editado lá.
      const instalada =
        (await this.biblioteca.lerVersao(ctx.raiz, resolvido.item.perfil, tipo, id, versaoInstalada)) ??
        (resolvido.item.perfil !== null ? await this.biblioteca.lerVersao(ctx.raiz, null, tipo, id, versaoInstalada) : null);
      if (instalada) editadoNoProjeto = hashDosArquivos(instalada) !== hashDosArquivos(doProjeto);
    }
    const versaoDisponivel = resolvido?.item.metadados.versao ?? null;
    return {
      tipo,
      id,
      versaoInstalada,
      versaoDisponivel,
      atualizacao: versaoDisponivel !== null && compararVersoes(versaoDisponivel, versaoInstalada) > 0,
      editadoNoProjeto,
      ausente,
      origem: resolvido?.origem ?? null,
      descricao: resolvido?.item.metadados.descricao ?? '',
    };
  }

  /** Arquivos do item no projeto, como caminhos do projeto. */
  private async mapaNoProjeto(pasta: string, dados: DadosDoProjeto, tipo: TipoItem, id: string): Promise<Map<string, string>> {
    const mapa = new Map<string, string>();
    const caminhos = tipo === 'skill' ? await listarArquivos(pasta, `${dados.relativa}/skills/${id}`) : [principalNoProjeto(tipo, id, dados.relativa)];
    for (const caminho of caminhos) {
      const texto = await lerTexto(pasta, caminho);
      if (texto !== null) mapa.set(caminho, texto);
    }
    return mapa;
  }

  private async arquivosNoProjeto(pasta: string, dados: DadosDoProjeto, tipo: TipoItem, id: string): Promise<ArquivoItem[]> {
    return arquivosDoProjeto(tipo, id, await this.mapaNoProjeto(pasta, dados, tipo, id), dados.relativa);
  }

  /** Grava a versão da biblioteca no projeto (apagando arquivos da skill que saíram) e registra no manifesto. */
  private async copiar(ctx: Contexto, resolvido: ItemResolvido, atuais: Map<string, string>): Promise<void> {
    const { tipo, id, versao } = resolvido.item.metadados;
    const novos = arquivosNoProjeto(tipo, id, await lerArquivosItem(ctx.raiz, resolvido.item.perfil, tipo, id), ctx.dados.relativa);
    await this.instrucoes.aplicarFontes(ctx.projeto.id, async (pasta, dados) => {
      for (const caminho of atuais.keys()) if (!novos.has(caminho)) await apagar(pasta, caminho, dados.relativa);
      for (const [caminho, conteudo] of novos) await gravar(pasta, caminho, conteudo);
      const manifesto = (await this.manifestos.lerSeValido(dados)) ?? (await this.manifestos.garantir(dados, basename(pasta), {}));
      await this.manifestos.gravar(dados, registrarNoManifesto(manifesto, tipo, id, versao));
      return [...novos.keys(), ...[...atuais.keys()].filter((c) => !novos.has(c))];
    });
    this.eventos.emitir({ tipo: 'projeto.biblioteca', projetoId: ctx.projeto.id });
  }
}
