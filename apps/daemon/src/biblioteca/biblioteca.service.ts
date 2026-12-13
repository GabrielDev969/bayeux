import {
  type ArquivoItem,
  type CopiarItem,
  type CriarItem,
  type CriarPerfil,
  type FiltroBiblioteca,
  type ItemBiblioteca,
  type ItemBibliotecaDetalhe,
  type ListaBiblioteca,
  type MetadadosItem,
  type NovaVersaoItem,
  type PerfilStack,
  type TipoItem,
  type VersoesItem,
} from '@bayeux/core';
import {
  compararVersoes,
  gravarItem,
  gravarPerfil,
  lerArquivosItem,
  lerItem,
  lerVersao,
  listarItens,
  listarPerfis,
  listarVersoes,
  removerItem,
  subirVersao,
  type ItemLido,
  type PerfilLido,
} from '@bayeux/library';
import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BANCO, type Banco } from '../banco/banco';
import { itensBiblioteca } from '../banco/schema';
import { apagar, gravar, lerTexto } from '../comum/arquivos';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { ConfiguracoesService } from '../configuracoes/configuracoes.service';
import { ContasService } from '../contas/contas.service';
import { EventosService } from '../eventos/eventos.service';
import { paraAgenteClaude, paraSkillClaude } from '../instrucoes/claude-code';
import { hashDe } from '../instrucoes/texto';
import { validarConteudo } from './conteudo';

/** Registro do que a biblioteca copiou para o perfil do Claude Code de uma conta (para não apagar o que é do usuário). */
const ARQUIVO_NO_PERFIL = 'biblioteca-no-perfil.json';

/** Biblioteca de uma conta: a pasta e se é a compartilhada. */
export interface BibliotecaDaConta {
  contaId: string;
  raiz: string;
  compartilhada: boolean;
}

const paraLista = (texto: string): string[] => {
  try {
    const v = JSON.parse(texto) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

/**
 * Biblioteca global (especificação, "Biblioteca global"; v0.7). A pasta é a fonte da verdade
 * (`@bayeux/library`); a tabela `itens_biblioteca` é o índice refeito a cada leitura.
 *
 * Separada por conta (padrão): `<base>/contas/<pasta>/biblioteca/`, e a conta do login padrão usa
 * `<base>/biblioteca/`. Compartilhada: todas usam `<base>/biblioteca/`.
 */
@Injectable()
export class BibliotecaService implements OnModuleInit {
  private readonly logger = new Logger('Biblioteca');
  private filaPerfis: Promise<void> = Promise.resolve();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
    private readonly contas: ContasService,
    private readonly configuracoes: ConfiguracoesService,
    private readonly eventos: EventosService,
  ) {}

  onModuleInit(): void {
    // Separada ↔ compartilhada muda a biblioteca de cada conta e, com ela, o que vai para os perfis.
    this.configuracoes.aoMudar(async (antes, depois) => {
      if (antes.bibliotecaPorConta === depois.bibliotecaPorConta) return;
      await this.sincronizarPerfis();
      this.eventos.emitir({ tipo: 'biblioteca.atualizada', contaId: null });
    });
    // Conta nova (ou removida): com a biblioteca compartilhada, o perfil novo recebe os itens.
    this.eventos.ouvir((evento) => {
      if (evento.tipo === 'contas.atualizadas') void this.sincronizarPerfis();
    });
    void this.sincronizarPerfis();
  }

  /** Pasta da biblioteca de uma conta (sem conta, a padrão geral). 404 se a conta não existir. */
  daConta(contaId?: string | null): BibliotecaDaConta {
    const id = contaId ?? this.contas.padrao();
    const pastas = this.contas.pastasDaConta(id);
    const compartilhada = !this.configuracoes.obter().bibliotecaPorConta;
    const raiz = compartilhada || pastas === null ? join(this.opcoes.dirBase, 'biblioteca') : join(pastas.pasta, 'biblioteca');
    return { contaId: id, raiz, compartilhada };
  }

  /** Itens e perfis da pasta, atualizando o índice. */
  async lerTudo(raiz: string): Promise<{ itens: ItemLido[]; perfis: PerfilLido[] }> {
    const [itens, perfis] = await Promise.all([listarItens(raiz), listarPerfis(raiz)]);
    this.indexar(raiz, itens);
    return { itens, perfis };
  }

  async listar(filtro: FiltroBiblioteca): Promise<ListaBiblioteca> {
    const bib = this.daConta(filtro.contaId);
    const { itens, perfis } = await this.lerTudo(bib.raiz);
    const condicoes = [eq(itensBiblioteca.raiz, bib.raiz)];
    if (filtro.tipo) condicoes.push(eq(itensBiblioteca.tipo, filtro.tipo));
    let linhas = this.banco.select().from(itensBiblioteca).where(and(...condicoes)).all();
    const busca = filtro.busca?.toLowerCase();
    if (busca) {
      linhas = linhas.filter((l) =>
        [l.itemId, l.descricao, l.papel ?? '', ...paraLista(l.tags), ...paraLista(l.frameworks)].some((t) => t.toLowerCase().includes(busca)),
      );
    }
    const lista: ItemBiblioteca[] = linhas
      .map((l) => ({
        id: l.itemId,
        tipo: l.tipo as TipoItem,
        versao: l.versao,
        papel: l.papel ?? undefined,
        linguagens: paraLista(l.linguagens) as ItemBiblioteca['linguagens'],
        frameworks: paraLista(l.frameworks),
        tags: paraLista(l.tags),
        autor: l.autor ?? undefined,
        descricao: l.descricao,
        noPerfil: l.noPerfil,
        perfil: l.perfil === '' ? null : l.perfil,
        atualizadoEm: l.atualizadoEm,
      }))
      .sort((a, b) => (a.perfil ?? '').localeCompare(b.perfil ?? '') || a.tipo.localeCompare(b.tipo) || a.id.localeCompare(b.id));
    const perfisStack: PerfilStack[] = perfis.map((p) => ({
      ...p.metadados,
      itens: itens.filter((i) => i.perfil === p.metadados.nome).length,
    }));
    return { contaId: bib.contaId, compartilhada: bib.compartilhada, itens: lista, perfis: perfisStack };
  }

  async detalhe(tipo: TipoItem, id: string, contaId?: string, perfil?: string): Promise<ItemBibliotecaDetalhe> {
    const bib = this.daConta(contaId);
    const item = await this.item(bib.raiz, perfil ?? null, tipo, id);
    return { ...this.paraItem(item), arquivos: await lerArquivosItem(bib.raiz, item.perfil, tipo, id) };
  }

  async criar(corpo: CriarItem): Promise<ItemBibliotecaDetalhe> {
    const bib = this.daConta(corpo.contaId);
    const perfil = corpo.perfil ?? null;
    await this.exigirPerfil(bib.raiz, perfil);
    const { id, tipo } = corpo.metadados;
    if (await lerItem(bib.raiz, perfil, tipo, id)) {
      throw new ConflictException({ mensagem: `Já existe ${tipo === 'padrao' ? 'um padrão' : tipo === 'skill' ? 'uma skill' : tipo === 'equipe' ? 'uma equipe' : 'um agente'} "${id}" ${perfil ? `no perfil ${perfil}` : 'na biblioteca'}. Publique uma nova versão dele.` });
    }
    validarConteudo(tipo, id, corpo.arquivos);
    await gravarItem(bib.raiz, perfil, corpo.metadados, corpo.arquivos);
    await this.depoisDeMudar(bib);
    return this.detalhe(tipo, id, bib.contaId, corpo.perfil);
  }

  /** Publica uma nova versão (sobe patch, minor ou major) e guarda a anterior em `.versoes/`. */
  async novaVersao(tipo: TipoItem, id: string, corpo: NovaVersaoItem): Promise<ItemBibliotecaDetalhe> {
    const bib = this.daConta(corpo.contaId);
    const atual = await this.item(bib.raiz, corpo.perfil ?? null, tipo, id);
    validarConteudo(tipo, id, corpo.arquivos);
    const metadados: MetadadosItem = { ...corpo.metadados, id, tipo, versao: subirVersao(atual.metadados.versao, corpo.subir) };
    await gravarItem(bib.raiz, atual.perfil, metadados, corpo.arquivos);
    await this.depoisDeMudar(bib);
    return this.detalhe(tipo, id, bib.contaId, corpo.perfil);
  }

  async remover(tipo: TipoItem, id: string, contaId?: string, perfil?: string): Promise<void> {
    const bib = this.daConta(contaId);
    const item = await this.item(bib.raiz, perfil ?? null, tipo, id);
    await removerItem(bib.raiz, item.perfil, tipo, id);
    await this.depoisDeMudar(bib);
  }

  async versoes(tipo: TipoItem, id: string, contaId?: string, perfil?: string): Promise<VersoesItem> {
    const bib = this.daConta(contaId);
    const item = await this.item(bib.raiz, perfil ?? null, tipo, id);
    return { versoes: await listarVersoes(bib.raiz, item.perfil, tipo, id) };
  }

  /** Conteúdo de uma versão publicada (para o diff no projeto); `null` se ela não foi guardada. */
  lerVersao(raiz: string, perfil: string | null, tipo: TipoItem, id: string, versao: string): Promise<ArquivoItem[] | null> {
    return lerVersao(raiz, perfil, tipo, id, versao);
  }

  /** Copia um item para a biblioteca de outra conta (o perfil de stack vai junto). */
  async copiar(tipo: TipoItem, id: string, corpo: CopiarItem): Promise<ItemBibliotecaDetalhe> {
    const origem = this.daConta(corpo.contaId);
    const destino = this.daConta(corpo.paraContaId);
    if (origem.raiz === destino.raiz) throw new BadRequestException({ mensagem: 'As duas contas usam a mesma biblioteca.' });
    const perfil = corpo.perfil ?? null;
    const item = await this.item(origem.raiz, perfil, tipo, id);
    const existente = await lerItem(destino.raiz, perfil, tipo, id);
    if (existente && compararVersoes(existente.metadados.versao, item.metadados.versao) >= 0) {
      throw new ConflictException({ mensagem: `A outra conta já tem "${id}" na versão ${existente.metadados.versao}.` });
    }
    if (perfil !== null) {
      const meta = (await listarPerfis(origem.raiz)).find((p) => p.metadados.nome === perfil);
      if (meta && !(await listarPerfis(destino.raiz)).some((p) => p.metadados.nome === perfil)) await gravarPerfil(destino.raiz, meta.metadados);
    }
    await gravarItem(destino.raiz, perfil, item.metadados, await lerArquivosItem(origem.raiz, perfil, tipo, id));
    await this.depoisDeMudar(destino);
    return this.detalhe(tipo, id, destino.contaId, corpo.perfil);
  }

  async criarPerfil(corpo: CriarPerfil): Promise<PerfilStack> {
    const bib = this.daConta(corpo.contaId);
    const { contaId: _conta, ...meta } = corpo;
    if ((await listarPerfis(bib.raiz)).some((p) => p.metadados.nome === meta.nome)) {
      throw new ConflictException({ mensagem: `O perfil ${meta.nome} já existe.` });
    }
    await gravarPerfil(bib.raiz, meta);
    this.avisar(bib);
    return { ...meta, itens: 0 };
  }

  /**
   * Copia os itens globais marcados "no perfil" (agentes e skills, já no formato do Claude Code) para o
   * perfil de cada conta, e apaga os que saíram. Só mexe no que ela mesma gravou e ninguém editou depois.
   * A conta do login padrão fica de fora: o Bayeux não escreve no `~/.claude`.
   */
  sincronizarPerfis(): Promise<void> {
    const vez = this.filaPerfis.then(async () => {
      for (const conta of this.contas.listar().contas) {
        try {
          await this.sincronizarPerfil(conta.id);
        } catch (erro) {
          this.logger.warn(`Não deu para copiar a biblioteca para o perfil da conta ${conta.nome}: ${(erro as Error).message}`);
        }
      }
    });
    this.filaPerfis = vez.catch(() => undefined);
    return vez;
  }

  private async sincronizarPerfil(contaId: string): Promise<void> {
    const pastas = this.contas.pastasDaConta(contaId);
    if (!pastas) return;
    const bib = this.daConta(contaId);
    const esperados = new Map<string, string>();
    for (const item of await listarItens(bib.raiz)) {
      const { tipo, id, noPerfil } = item.metadados;
      if (item.perfil !== null || !noPerfil || (tipo !== 'agente' && tipo !== 'skill')) continue;
      const arquivos = await lerArquivosItem(bib.raiz, null, tipo, id);
      try {
        if (tipo === 'agente') {
          esperados.set(`agents/${id}.md`, paraAgenteClaude(id, arquivos.find((a) => a.caminho === 'agente.md')!.conteudo));
        } else {
          for (const a of arquivos) esperados.set(`skills/${id}/${a.caminho}`, a.caminho === 'SKILL.md' ? paraSkillClaude(id, a.conteudo) : a.conteudo);
        }
      } catch (erro) {
        this.logger.warn(`Item ${id} ficou fora do perfil: ${(erro as Error).message}`);
      }
    }

    const caminhoRegistro = join(pastas.pasta, ARQUIVO_NO_PERFIL);
    let registro: Record<string, string> = {};
    try {
      const lido = JSON.parse(await readFile(caminhoRegistro, 'utf8')) as { arquivos?: unknown };
      if (lido.arquivos && typeof lido.arquivos === 'object') registro = lido.arquivos as Record<string, string>;
    } catch {
      // sem registro: nada foi copiado ainda
    }
    const novo: Record<string, string> = {};
    const nosso = (disco: string | null, caminho: string) => disco === null || registro[caminho] === hashDe(disco);

    for (const [caminho, conteudo] of esperados) {
      const disco = await lerTexto(pastas.perfil, caminho);
      if (disco === conteudo) {
        novo[caminho] = hashDe(conteudo);
      } else if (nosso(disco, caminho)) {
        await gravar(pastas.perfil, caminho, conteudo);
        novo[caminho] = hashDe(conteudo);
      } else if (registro[caminho]) {
        novo[caminho] = registro[caminho]; // editado no perfil: fica como está
      }
    }
    for (const caminho of Object.keys(registro)) {
      if (esperados.has(caminho)) continue;
      const disco = await lerTexto(pastas.perfil, caminho);
      if (disco !== null && registro[caminho] === hashDe(disco)) await apagar(pastas.perfil, caminho, caminho.startsWith('skills/') ? 'skills' : 'agents');
      else if (disco !== null) novo[caminho] = registro[caminho]!;
    }
    if (Object.keys(novo).length > 0 || Object.keys(registro).length > 0) {
      await writeFile(caminhoRegistro, `${JSON.stringify({ arquivos: novo }, null, 2)}\n`, { mode: 0o600 });
    }
  }

  private async depoisDeMudar(bib: BibliotecaDaConta): Promise<void> {
    await this.lerTudo(bib.raiz);
    await this.sincronizarPerfis();
    this.avisar(bib);
  }

  private avisar(bib: BibliotecaDaConta): void {
    this.eventos.emitir({ tipo: 'biblioteca.atualizada', contaId: bib.compartilhada ? null : bib.contaId });
  }

  private async item(raiz: string, perfil: string | null, tipo: TipoItem, id: string): Promise<ItemLido> {
    const item = await lerItem(raiz, perfil, tipo, id);
    if (!item) throw new NotFoundException({ mensagem: `"${id}" não está na biblioteca${perfil ? ` (perfil ${perfil})` : ''}.` });
    return item;
  }

  private async exigirPerfil(raiz: string, perfil: string | null): Promise<void> {
    if (perfil !== null && !(await listarPerfis(raiz)).some((p) => p.metadados.nome === perfil)) {
      throw new NotFoundException({ mensagem: `O perfil ${perfil} não existe nesta biblioteca.` });
    }
  }

  paraItem(item: ItemLido): ItemBiblioteca {
    return { ...item.metadados, perfil: item.perfil, atualizadoEm: item.atualizadoEm };
  }

  private indexar(raiz: string, itens: ItemLido[]): void {
    this.banco.transaction((tx) => {
      tx.delete(itensBiblioteca).where(eq(itensBiblioteca.raiz, raiz)).run();
      for (const i of itens) {
        const m = i.metadados;
        tx.insert(itensBiblioteca)
          .values({
            raiz,
            tipo: m.tipo,
            itemId: m.id,
            perfil: i.perfil ?? '',
            versao: m.versao,
            papel: m.papel ?? null,
            descricao: m.descricao,
            linguagens: JSON.stringify(m.linguagens),
            frameworks: JSON.stringify(m.frameworks),
            tags: JSON.stringify(m.tags),
            autor: m.autor ?? null,
            noPerfil: m.noPerfil,
            hash: i.hash,
            atualizadoEm: i.atualizadoEm,
          })
          .run();
      }
    });
  }
}
