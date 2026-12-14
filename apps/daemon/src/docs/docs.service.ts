import {
  refPacote,
  type ArquivoItem,
  type ImportarDocs,
  type ListaDocs,
  type ManifestoDocs,
  type PacoteDocs,
  type PacoteDocsDetalhe,
  type PreviaImportacao,
  type TrechoDocs,
  type VerificacaoDocs,
} from '@bayeux/core';
import {
  checksumDocs,
  consultaFts,
  gravarManifesto,
  gravarPacote,
  lerConteudo,
  lerManifesto,
  lerPacoteDaPasta,
  listarPacotes,
  pastaDoPacote,
  removerPasta,
  trechosDoPacote,
  validarConteudo,
  verificarInjecao,
  type PacoteLido,
} from '@bayeux/docs';
import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { lstat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { BANCO, type Banco } from '../banco/banco';
import { pacotesDocs } from '../banco/schema';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { EventosService } from '../eventos/eventos.service';

const paraLista = (texto: string): string[] => {
  try {
    const v = JSON.parse(texto) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

/** Pacote como o índice o guarda: o suficiente para resolver uma lib sem ler a pasta. */
export interface PacoteIndexado {
  ref: string;
  id: string;
  versao: string;
  faixa: string;
  dependencias: string[];
  verificado: boolean;
}

/** Tamanho máximo de cada trecho devolvido ao agente (o resto fica para outra busca mais específica). */
const LIMITE_TEXTO_TRECHO = 1800;

/**
 * Pacotes de documentação versionada (v0.8; especificação "Biblioteca de documentação versionada").
 * Ficam em `<base>/biblioteca/docs/<id>@<versao>/`, compartilhados entre as contas (D-013). A pasta é
 * a fonte da verdade; `pacotes_docs` e a busca FTS5 `docs_trechos` são o índice, conferido a cada
 * leitura da pasta e refeito só para o pacote que mudou.
 */
@Injectable()
export class DocsService implements OnModuleInit {
  private readonly logger = new Logger('Docs');
  readonly raiz: string;
  private fila: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    @Inject(OPCOES_DAEMON) opcoes: OpcoesDaemon,
    private readonly eventos: EventosService,
  ) {
    this.raiz = join(opcoes.dirBase, 'biblioteca', 'docs');
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.sincronizar();
    } catch (erro) {
      this.logger.warn(`Índice dos pacotes de docs não foi refeito: ${(erro as Error).message}`);
    }
  }

  /** Uma escrita por vez na pasta e no índice. */
  private emFila<T>(tarefa: () => Promise<T>): Promise<T> {
    const proxima = this.fila.then(tarefa, tarefa);
    this.fila = proxima.catch(() => undefined);
    return proxima;
  }

  // ── índice ────────────────────────────────────────────────────────────────

  /** Confere a pasta com o índice: reindexa o que mudou e tira o que saiu. Devolve os pacotes lidos. */
  async sincronizar(): Promise<PacoteLido[]> {
    const lidos = await listarPacotes(this.raiz);
    const atuais = new Map(this.banco.select().from(pacotesDocs).all().map((l) => [l.ref, l]));
    const vistos = new Set<string>();
    for (const lido of lidos) {
      const ref = refPacote(lido.manifesto.id, lido.manifesto.versao);
      vistos.add(ref);
      const linha = atuais.get(ref);
      const sha = checksumDocs(lido.arquivos);
      if (!linha || linha.atualizadoEm !== lido.atualizadoEm || linha.sha256 !== sha || linha.verificado !== lido.manifesto.verificado) {
        this.indexar(lido, sha);
      }
    }
    for (const ref of atuais.keys()) if (!vistos.has(ref)) this.tirarDoIndice(ref);
    return lidos;
  }

  private indexar(lido: PacoteLido, sha = checksumDocs(lido.arquivos)): void {
    const m = lido.manifesto;
    const ref = refPacote(m.id, m.versao);
    const linha = {
      ref,
      pacoteId: m.id,
      versao: m.versao,
      faixa: m.faixa_compativel,
      dependencias: JSON.stringify(m.dependencias),
      verificado: m.verificado,
      autor: m.autor ?? null,
      fontes: JSON.stringify(m.fontes),
      // Guarda o checksum do conteúdo lido (para saber se mudou); o do manifesto é conferido em `checksumOk`.
      sha256: sha,
      checksumOk: lido.checksumOk,
      achados: lido.achados.length,
      atualizadoEm: lido.atualizadoEm,
    };
    const trechos = trechosDoPacote(lido.arquivos);
    this.banco.transaction((tx) => {
      tx.insert(pacotesDocs).values(linha).onConflictDoUpdate({ target: pacotesDocs.ref, set: linha }).run();
      tx.run(sql`delete from docs_trechos where pacote = ${ref}`);
      for (const t of trechos) {
        tx.run(sql`insert into docs_trechos (pacote, arquivo, titulo, texto) values (${ref}, ${t.arquivo}, ${t.titulo}, ${t.texto})`);
      }
    });
  }

  private tirarDoIndice(ref: string): void {
    this.banco.transaction((tx) => {
      tx.delete(pacotesDocs).where(eq(pacotesDocs.ref, ref)).run();
      tx.run(sql`delete from docs_trechos where pacote = ${ref}`);
    });
  }

  /** Pacotes do índice (sem ler a pasta), para resolver libs rápido. */
  indexados(): PacoteIndexado[] {
    return this.banco
      .select()
      .from(pacotesDocs)
      .all()
      .map((l) => ({ ref: l.ref, id: l.pacoteId, versao: l.versao, faixa: l.faixa, dependencias: paraLista(l.dependencias), verificado: l.verificado }));
  }

  /** Pacotes de uma lib: pelo id do pacote ou pelo nome nas dependências (sem diferenciar maiúsculas). */
  candidatos(nome: string): PacoteIndexado[] {
    const alvo = nome.trim().toLowerCase();
    const curto = alvo.split(':').pop()!;
    return this.indexados().filter(
      (p) => p.id === alvo || p.dependencias.some((d) => d.toLowerCase() === alvo || d.toLowerCase().split(':').pop() === curto) || p.id === curto,
    );
  }

  /** Busca FTS5/BM25 nos trechos de um pacote; o título pesa mais que o texto. */
  trechos(ref: string, tema: string, limite: number): TrechoDocs[] {
    const consulta = consultaFts(tema);
    if (!consulta) return [];
    const linhas = this.banco.all<{ arquivo: string; titulo: string; texto: string }>(
      sql`select arquivo, titulo, texto from docs_trechos
          where docs_trechos match ${consulta} and pacote = ${ref}
          order by bm25(docs_trechos, 0, 0, 4.0, 1.0)
          limit ${limite}`,
    );
    return linhas.map((l) => ({
      pacote: ref,
      arquivo: l.arquivo,
      titulo: l.titulo,
      texto: l.texto.length > LIMITE_TEXTO_TRECHO ? `${l.texto.slice(0, LIMITE_TEXTO_TRECHO)}\n[…]` : l.texto,
    }));
  }

  // ── leitura ───────────────────────────────────────────────────────────────

  private paraPacote(lido: PacoteLido): PacoteDocs {
    return {
      ...lido.manifesto,
      ref: refPacote(lido.manifesto.id, lido.manifesto.versao),
      arquivos: lido.arquivos.length,
      checksumOk: lido.checksumOk,
      achados: lido.achados,
      atualizadoEm: lido.atualizadoEm,
    };
  }

  async listar(): Promise<ListaDocs> {
    const lidos = await this.sincronizar();
    return { pacotes: lidos.map((l) => this.paraPacote(l)), raiz: this.raiz };
  }

  private async lerOuFalhar(id: string, versao: string): Promise<PacoteLido> {
    const lido = await lerPacoteDaPasta(pastaDoPacote(this.raiz, id, versao));
    if (!lido) throw new NotFoundException({ mensagem: `O pacote ${refPacote(id, versao)} não está instalado.` });
    return lido;
  }

  async detalhe(id: string, versao: string): Promise<PacoteDocsDetalhe> {
    const lido = await this.lerOuFalhar(id, versao);
    return { ...this.paraPacote(lido), conteudo: lido.arquivos };
  }

  /** Um arquivo do pacote (`resumo.md`, `mudancas.md`...); `''` se não existir. */
  async arquivo(id: string, versao: string, caminho: string): Promise<string> {
    const lido = await this.lerOuFalhar(id, versao);
    return lido.arquivos.find((a) => a.caminho === caminho)?.conteudo ?? '';
  }

  async arquivos(id: string, versao: string): Promise<ArquivoItem[]> {
    return (await this.lerOuFalhar(id, versao)).arquivos;
  }

  // ── escrita ───────────────────────────────────────────────────────────────

  /**
   * Instala um pacote (vindo de um rascunho ou de uma pasta importada). Recusa conteúdo fora do
   * formato e, sem confirmação, conteúdo com achados do filtro de injeção.
   */
  instalar(manifesto: ManifestoDocs, arquivos: ArquivoItem[], opcoes: { confirmarAchados: boolean; substituir: boolean }): Promise<PacoteDocs> {
    return this.emFila(async () => {
      const erros = validarConteudo(arquivos);
      if (erros.length) throw new BadRequestException({ mensagem: erros.join(' ') });
      const achados = verificarInjecao(arquivos);
      if (achados.length && !opcoes.confirmarAchados) {
        throw new ConflictException({
          mensagem: `O filtro contra prompt injection apontou ${achados.length} trecho(s). Leia e confirme antes de instalar.`,
          detalhes: { achados },
        });
      }
      const pasta = pastaDoPacote(this.raiz, manifesto.id, manifesto.versao);
      if (!opcoes.substituir && (await lerManifesto(pasta))) {
        throw new ConflictException({ mensagem: `O pacote ${refPacote(manifesto.id, manifesto.versao)} já está instalado.` });
      }
      await gravarPacote(pasta, manifesto, arquivos);
      const lido = await this.lerOuFalhar(manifesto.id, manifesto.versao);
      this.indexar(lido);
      this.eventos.emitir({ tipo: 'docs.atualizada' });
      return this.paraPacote(lido);
    });
  }

  remover(id: string, versao: string): Promise<void> {
    return this.emFila(async () => {
      await this.lerOuFalhar(id, versao);
      await removerPasta(pastaDoPacote(this.raiz, id, versao));
      this.tirarDoIndice(refPacote(id, versao));
      this.eventos.emitir({ tipo: 'docs.atualizada' });
    });
  }

  /** Marca (ou desmarca) como verificado. O checksum do conteúdo não muda: só o manifesto é regravado. */
  marcarVerificado(id: string, versao: string, verificado: boolean, verificacao?: Omit<VerificacaoDocs, 'em'>): Promise<PacoteDocs> {
    return this.emFila(async () => {
      const lido = await this.lerOuFalhar(id, versao);
      const { verificacao: _antiga, verificacao_pendente: pendente, ...semVerificacao } = lido.manifesto;
      // Marcar como revisado resolve a prova pendente; desfazer a mantém para decidir depois.
      const resto = verificado || !pendente ? semVerificacao : { ...semVerificacao, verificacao_pendente: pendente };
      const manifesto: ManifestoDocs = verificado
        ? { ...resto, verificado: true, verificacao: { por: 'usuario', ...verificacao, em: new Date().toISOString() } }
        : { ...resto, verificado: false };
      await gravarManifesto(pastaDoPacote(this.raiz, id, versao), manifesto);
      const novo = await this.lerOuFalhar(id, versao);
      this.indexar(novo);
      this.eventos.emitir({ tipo: 'docs.atualizada' });
      return this.paraPacote(novo);
    });
  }

  /** Guarda a prova relatada pelo agente sem mudar `verificado` (o usuário confirma ou descarta). */
  registrarVerificacaoPendente(id: string, versao: string, verificacao: Omit<VerificacaoDocs, 'em' | 'por'>): Promise<PacoteDocs> {
    return this.emFila(async () => {
      const lido = await this.lerOuFalhar(id, versao);
      const manifesto: ManifestoDocs = {
        ...lido.manifesto,
        verificacao_pendente: { ...verificacao, por: 'exemplo', em: new Date().toISOString() },
      };
      await gravarManifesto(pastaDoPacote(this.raiz, id, versao), manifesto);
      const novo = await this.lerOuFalhar(id, versao);
      this.indexar(novo);
      this.eventos.emitir({ tipo: 'docs.atualizada' });
      return this.paraPacote(novo);
    });
  }

  /** O usuário confirma a prova pendente (vira a verificação do pacote) ou a descarta. */
  decidirVerificacaoPendente(id: string, versao: string, confirmar: boolean): Promise<PacoteDocs> {
    return this.emFila(async () => {
      const lido = await this.lerOuFalhar(id, versao);
      const { verificacao_pendente: pendente, ...resto } = lido.manifesto;
      if (!pendente) throw new BadRequestException({ mensagem: 'Este pacote não tem prova pendente.' });
      const manifesto: ManifestoDocs = confirmar ? { ...resto, verificado: true, verificacao: pendente } : resto;
      await gravarManifesto(pastaDoPacote(this.raiz, id, versao), manifesto);
      const novo = await this.lerOuFalhar(id, versao);
      this.indexar(novo);
      this.eventos.emitir({ tipo: 'docs.atualizada' });
      return this.paraPacote(novo);
    });
  }

  // ── importar de uma pasta ─────────────────────────────────────────────────

  private async lerPastaImportada(caminho: string): Promise<{ manifesto: ManifestoDocs; arquivos: ArquivoItem[] }> {
    if (!isAbsolute(caminho)) throw new BadRequestException({ mensagem: 'Informe o caminho completo da pasta do pacote.' });
    try {
      const info = await lstat(caminho);
      if (info.isSymbolicLink() || !info.isDirectory()) throw new Error();
    } catch {
      throw new BadRequestException({ mensagem: 'A pasta do pacote não existe ou é um link simbólico.' });
    }
    const manifesto = await lerManifesto(caminho);
    if (!manifesto) throw new BadRequestException({ mensagem: 'A pasta não tem um bayeux.doc.json válido.' });
    const arquivos = await lerConteudo(caminho);
    const erros = validarConteudo(arquivos);
    if (erros.length) throw new BadRequestException({ mensagem: erros.join(' ') });
    return { manifesto, arquivos };
  }

  async previaImportacao(caminho: string): Promise<PreviaImportacao> {
    const { manifesto, arquivos } = await this.lerPastaImportada(caminho);
    return {
      manifesto,
      arquivos: arquivos.map((a) => a.caminho),
      checksumOk: manifesto.sha256 === checksumDocs(arquivos),
      semChecksum: !manifesto.sha256,
      achados: verificarInjecao(arquivos),
      jaInstalado: (await lerManifesto(pastaDoPacote(this.raiz, manifesto.id, manifesto.versao))) !== null,
    };
  }

  /** Instala um pacote de terceiros: só com checksum que confere (e confirmação dos achados, se houver). */
  async importar(corpo: ImportarDocs): Promise<PacoteDocs> {
    const { manifesto, arquivos } = await this.lerPastaImportada(corpo.caminho);
    if (!manifesto.sha256) throw new BadRequestException({ mensagem: 'O manifesto não traz o checksum (sha256): o conteúdo não pode ser conferido.' });
    if (manifesto.sha256 !== checksumDocs(arquivos)) {
      throw new BadRequestException({ mensagem: 'O checksum não confere: o conteúdo foi alterado depois de o pacote ser gerado.' });
    }
    // Pacote de terceiro entra como não verificado: a verificação vale para quem a fez.
    const { verificacao: _v, ...resto } = manifesto;
    return this.instalar({ ...resto, verificado: false }, arquivos, { confirmarAchados: corpo.confirmarAchados, substituir: corpo.substituir });
  }
}
