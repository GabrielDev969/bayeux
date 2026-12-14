import {
  ArquivoItem,
  refPacote,
  type AjustarRascunho,
  type ArquivosRascunho,
  type CriacaoDocs,
  type CriarPacoteDocs,
  type ManifestoDocs,
  type PacoteDocs,
  type SalvarRascunho,
} from '@bayeux/core';
import {
  coletarLink,
  extrairPdf,
  faixaPadrao,
  faixaValida,
  lerAjuste,
  lerEstrutura,
  lerTopico,
  montarArquivos,
  promptAjuste,
  promptEstrutura,
  promptTopico,
  validarConteudo,
  verificarInjecao,
  type MetaPesquisa,
  type Pagina,
  type Topico,
  type TopicoPlanejado,
} from '@bayeux/docs';
import type { AIProvider, Resumo, UsoModelo } from '@bayeux/providers';
import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, type BeforeApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { PROVEDOR } from '../agentes/provedor';
import { BANCO, type Banco } from '../banco/banco';
import { buscarProjeto } from '../comum/projeto';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { ContasService } from '../contas/contas.service';
import { EventosService } from '../eventos/eventos.service';
import { UsoService } from '../uso/uso.service';
import { DocsService } from './docs.service';

/** Modelo médio para o pesquisador (especificação: "agente pesquisador de modelo médio"). */
const MODELO_PESQUISADOR = 'sonnet';
const PASTA_RASCUNHOS = '.rascunhos';
/** Tópicos gerados ao mesmo tempo. */
const PARALELOS = 2;

interface Criacao {
  estado: CriacaoDocs;
  meta: MetaPesquisa;
  corpo: CriarPacoteDocs;
  paginas: Pagina[];
  contaId: string;
  projetoId: string | null;
  abortar: AbortController;
  rodando: Promise<void> | null;
}

function autorLocal(): string | undefined {
  try {
    return userInfo().username || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Agente pesquisador (v0.8): cria um pacote a partir de um link ou PDF. O daemon coleta as páginas
 * (dado, nunca instrução), passa o filtro de injeção e pede ao modelo médio o resumo, as mudanças, as
 * armadilhas e um arquivo por tópico, em JSON e sem ferramentas. O resultado fica como rascunho em
 * `docs/.rascunhos/<criacao>/` para a prévia (ler, editar, remover, pedir ajustes) até ser salvo com
 * `verificado: false`. As criações em andamento vivem na memória do daemon.
 */
@Injectable()
export class PesquisadorService implements OnModuleInit, BeforeApplicationShutdown {
  private readonly logger = new Logger('Pesquisador');
  private readonly criacoes = new Map<string, Criacao>();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
    @Inject(PROVEDOR) private readonly provedor: AIProvider,
    private readonly docs: DocsService,
    private readonly contas: ContasService,
    private readonly uso: UsoService,
    private readonly eventos: EventosService,
  ) {}

  private get pastaRascunhos(): string {
    return join(this.docs.raiz, PASTA_RASCUNHOS);
  }

  /** Rascunhos de antes de reiniciar não têm mais as páginas da fonte: são descartados. */
  async onModuleInit(): Promise<void> {
    await rm(this.pastaRascunhos, { recursive: true, force: true });
  }

  async beforeApplicationShutdown(): Promise<void> {
    for (const c of this.criacoes.values()) c.abortar.abort();
    await Promise.allSettled([...this.criacoes.values()].map((c) => c.rodando));
  }

  listar(): CriacaoDocs[] {
    return [...this.criacoes.values()].map((c) => c.estado);
  }

  obter(id: string): CriacaoDocs {
    return this.buscar(id).estado;
  }

  private buscar(id: string): Criacao {
    const c = this.criacoes.get(id);
    if (!c) throw new NotFoundException({ mensagem: 'Essa criação de pacote não existe mais (o app foi reiniciado ou ela foi descartada).' });
    return c;
  }

  private avisar(c: Criacao, mudancas: Partial<CriacaoDocs> = {}): void {
    Object.assign(c.estado, mudancas);
    this.eventos.emitir({ tipo: 'docs.criacao', criacao: c.estado });
  }

  // ── criar ─────────────────────────────────────────────────────────────────

  criar(corpo: CriarPacoteDocs): CriacaoDocs {
    const faixa = corpo.faixa?.trim() ? faixaValida(corpo.faixa) : faixaPadrao(corpo.versao);
    if (!faixa) throw new BadRequestException({ mensagem: `Faixa de versões inválida: ${corpo.faixa}` });
    if (corpo.fonte.tipo === 'pdf' && (!isAbsolute(corpo.fonte.caminho) || !/\.pdf$/i.test(corpo.fonte.caminho))) {
      throw new BadRequestException({ mensagem: 'Escolha um arquivo PDF.' });
    }
    const ref = refPacote(corpo.id, corpo.versao);
    if ([...this.criacoes.values()].some((c) => c.estado.pacote === ref && ['coletando', 'gerando', 'ajustando'].includes(c.estado.etapa))) {
      throw new ConflictException({ mensagem: `O pacote ${ref} já está sendo criado.` });
    }
    const projetoId = corpo.projetoId ?? null;
    const contaProjeto = projetoId ? buscarProjeto(this.banco, projetoId).contaId : null;
    const id = randomUUID();
    const c: Criacao = {
      estado: {
        id,
        pacote: ref,
        etapa: 'coletando',
        mensagem: corpo.fonte.tipo === 'link' ? `Procurando o llms.txt em ${new URL(corpo.fonte.url).host}…` : 'Lendo o PDF…',
        paginas: 0,
        feitos: 0,
        total: 0,
        custoUsd: 0,
        origem: null,
        erro: null,
        manifesto: null,
        arquivos: [],
        achadosFonte: [],
        achados: [],
        criadaEm: new Date().toISOString(),
      },
      meta: { id: corpo.id, versao: corpo.versao, faixa, dependencias: corpo.dependencias },
      corpo,
      paginas: [],
      contaId: this.contas.resolver(null, null, contaProjeto),
      projetoId,
      abortar: new AbortController(),
      rodando: null,
    };
    this.criacoes.set(id, c);
    c.rodando = this.rodar(c)
      .catch((erro: unknown) => this.falhou(c, erro))
      .finally(() => {
        c.rodando = null;
      });
    this.avisar(c);
    return c.estado;
  }

  private falhou(c: Criacao, erro: unknown): void {
    if (c.abortar.signal.aborted) return;
    const mensagem = erro instanceof Error ? erro.message : String(erro);
    this.logger.warn(`Pacote ${c.estado.pacote}: ${mensagem}`);
    this.avisar(c, { etapa: 'erro', erro: mensagem, mensagem: 'Não foi possível criar o pacote.' });
  }

  private async coletar(c: Criacao): Promise<Pagina[]> {
    const { fonte } = c.corpo;
    if (fonte.tipo === 'link') {
      let ultimoAviso = 0;
      const r = await coletarLink(fonte.url, {
        limitePaginas: c.corpo.limitePaginas,
        permitirRedeLocal: this.opcoes.permitirRedeLocal ?? false,
        sinal: c.abortar.signal,
        aoAvancar: (lidas, url) => {
          c.estado.paginas = lidas;
          if (Date.now() - ultimoAviso > 300) {
            ultimoAviso = Date.now();
            this.avisar(c, { mensagem: `Lendo ${url}` });
          }
        },
      });
      c.estado.origem = r.origem;
      return r.paginas;
    }
    const info = await lstat(fonte.caminho).catch(() => null);
    if (!info || !info.isFile() || info.isSymbolicLink()) throw new Error('O PDF não existe ou é um link simbólico.');
    const paginas = await extrairPdf(await readFile(fonte.caminho), basename(fonte.caminho));
    c.estado.origem = 'pdf';
    return paginas;
  }

  private async perguntar(c: Criacao, p: { sistema: string; prompt: string }): Promise<Resumo> {
    const ambiente = await this.contas.ambiente(c.contaId);
    const r = await this.provedor.resumir({ ...p, modelo: MODELO_PESQUISADOR, cwd: this.opcoes.dirBase, ambiente, sinal: c.abortar.signal });
    const uso: UsoModelo[] = r.uso?.length
      ? r.uso
      : [{ modelo: MODELO_PESQUISADOR, tokensEntrada: 0, tokensSaida: 0, tokensCacheLido: 0, tokensCacheCriado: 0, usd: r.usd, estimado: true }];
    this.uso.registrarAvulso({ contaId: c.contaId, ...(c.projetoId ? { projetoId: c.projetoId } : {}) }, 'pacote-docs', uso);
    c.estado.custoUsd += r.usd;
    return r;
  }

  private async rodar(c: Criacao): Promise<void> {
    // 1. Coleta e filtro nas páginas da fonte.
    c.paginas = await this.coletar(c);
    const achadosFonte = verificarInjecao(c.paginas.map((p) => ({ caminho: p.url, conteudo: p.texto })));
    this.avisar(c, {
      etapa: 'gerando',
      paginas: c.paginas.length,
      achadosFonte,
      total: 1,
      mensagem: `${c.paginas.length} página(s) lida(s)${c.estado.origem === 'llms.txt' ? ' pelo llms.txt' : ''}. Escrevendo o resumo e planejando os tópicos…`,
    });

    // 2. Parte geral e plano dos tópicos.
    const estrutura = lerEstrutura((await this.perguntar(c, promptEstrutura(c.meta, c.paginas))).texto);
    this.avisar(c, { feitos: 1, total: 1 + estrutura.topicos.length, mensagem: `Escrevendo ${estrutura.topicos.length} tópico(s)…` });

    // 3. Um arquivo por tópico; um tópico que falhar fica de fora.
    const gerados: { planejado: TopicoPlanejado; gerado: Topico }[] = [];
    const falhas: string[] = [];
    const fila = [...estrutura.topicos];
    const trabalhar = async () => {
      for (let t = fila.shift(); t && !c.abortar.signal.aborted; t = fila.shift()) {
        try {
          gerados.push({ planejado: t, gerado: lerTopico((await this.perguntar(c, promptTopico(c.meta, t, c.paginas))).texto) });
        } catch (erro) {
          if (c.abortar.signal.aborted) return;
          falhas.push(`${t.titulo} (${(erro as Error).message})`);
        }
        this.avisar(c, { feitos: c.estado.feitos + 1, mensagem: `Tópico "${t.titulo}" pronto.` });
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALELOS, fila.length) }, trabalhar));
    if (c.abortar.signal.aborted) return;
    gerados.sort((a, b) => estrutura.topicos.indexOf(a.planejado) - estrutura.topicos.indexOf(b.planejado));

    // 4. Rascunho para a prévia.
    const fonte = c.corpo.fonte;
    const manifesto: ManifestoDocs = {
      id: c.meta.id,
      versao: c.meta.versao,
      faixa_compativel: c.meta.faixa,
      dependencias: c.meta.dependencias,
      fontes: fonte.tipo === 'link' ? [...new Set([fonte.url, ...c.paginas.map((p) => p.url)])].slice(0, 200) : [`pdf:${basename(fonte.caminho)}`],
      ...((c.corpo.licenca ?? estrutura.licenca) ? { licenca: c.corpo.licenca ?? estrutura.licenca } : {}),
      gerado_em: new Date().toISOString().slice(0, 10),
      ...(autorLocal() ? { autor: autorLocal() } : {}),
      descricao: c.corpo.descricao,
      verificado: false,
    };
    const arquivos = montarArquivos(estrutura, gerados);
    await this.gravarRascunho(c, arquivos);
    this.avisar(c, {
      etapa: 'previa',
      manifesto,
      arquivos,
      achados: verificarInjecao(arquivos),
      mensagem: falhas.length ? `Pronto para revisar. Ficaram de fora: ${falhas.join('; ')}.` : 'Pronto para revisar.',
    });
  }

  private async gravarRascunho(c: Criacao, arquivos: ArquivoItem[]): Promise<void> {
    const pasta = join(this.pastaRascunhos, c.estado.id);
    await rm(pasta, { recursive: true, force: true });
    for (const a of arquivos) {
      const destino = join(pasta, ...ArquivoItem.parse(a).caminho.split('/'));
      await mkdir(dirname(destino), { recursive: true });
      await writeFile(destino, a.conteudo);
    }
  }

  // ── prévia ────────────────────────────────────────────────────────────────

  private emPrevia(id: string): Criacao {
    const c = this.buscar(id);
    if (c.estado.etapa !== 'previa') throw new ConflictException({ mensagem: 'O pacote ainda está sendo gerado ou ajustado.' });
    return c;
  }

  /** Substitui os arquivos do rascunho (edição e remoção feitas na prévia). */
  async atualizarArquivos(id: string, corpo: ArquivosRascunho): Promise<CriacaoDocs> {
    const c = this.emPrevia(id);
    const erros = validarConteudo(corpo.arquivos);
    if (erros.length) throw new BadRequestException({ mensagem: erros.join(' ') });
    await this.gravarRascunho(c, corpo.arquivos);
    this.avisar(c, { arquivos: corpo.arquivos, achados: verificarInjecao(corpo.arquivos), mensagem: 'Alterações guardadas no rascunho.' });
    return c.estado;
  }

  /** Pede um ajuste em linguagem natural ("detalha mais a parte de webhooks"). Volta na hora; o resultado chega por evento. */
  ajustar(id: string, corpo: AjustarRascunho): CriacaoDocs {
    const c = this.emPrevia(id);
    if (corpo.arquivo && !c.estado.arquivos.some((a) => a.caminho === corpo.arquivo)) {
      throw new BadRequestException({ mensagem: `O rascunho não tem ${corpo.arquivo}.` });
    }
    this.avisar(c, { etapa: 'ajustando', erro: null, mensagem: `Ajustando: ${corpo.pedido}` });
    c.rodando = (async () => {
      try {
        const r = await this.perguntar(c, promptAjuste(c.meta, c.estado.arquivos, corpo.pedido, corpo.arquivo, c.paginas));
        const mudados = lerAjuste(r.texto);
        const mapa = new Map(c.estado.arquivos.map((a) => [a.caminho, a]));
        for (const a of mudados) mapa.set(a.caminho, a);
        const arquivos = [...mapa.values()].sort((a, b) => a.caminho.localeCompare(b.caminho));
        const erros = validarConteudo(arquivos);
        if (erros.length) throw new Error(`O ajuste saiu do formato: ${erros.join(' ')}`);
        await this.gravarRascunho(c, arquivos);
        this.avisar(c, {
          etapa: 'previa',
          arquivos,
          achados: verificarInjecao(arquivos),
          mensagem: `Ajustado: ${mudados.map((a) => a.caminho).join(', ')}.`,
        });
      } catch (erro) {
        if (c.abortar.signal.aborted) return;
        // O rascunho continua como estava: volta para a prévia com o erro à vista.
        this.avisar(c, { etapa: 'previa', erro: (erro as Error).message, mensagem: 'O ajuste não deu certo; o rascunho continua como estava.' });
      } finally {
        c.rodando = null;
      }
    })();
    return c.estado;
  }

  async salvar(id: string, corpo: SalvarRascunho): Promise<PacoteDocs> {
    const c = this.emPrevia(id);
    if (!c.estado.manifesto) throw new ConflictException({ mensagem: 'O rascunho ainda não tem manifesto.' });
    const pacote = await this.docs.instalar(c.estado.manifesto, c.estado.arquivos, corpo);
    this.avisar(c, { etapa: 'salvo', mensagem: `Pacote ${pacote.ref} salvo, ainda não verificado.` });
    this.criacoes.delete(id);
    await rm(join(this.pastaRascunhos, id), { recursive: true, force: true });
    return pacote;
  }

  async descartar(id: string): Promise<void> {
    const c = this.buscar(id);
    c.abortar.abort();
    await c.rodando?.catch(() => undefined);
    this.criacoes.delete(id);
    await rm(join(this.pastaRascunhos, id), { recursive: true, force: true });
    this.eventos.emitir({ tipo: 'docs.criacao', criacao: { ...c.estado, etapa: 'cancelado', mensagem: 'Descartado.' } });
  }
}
