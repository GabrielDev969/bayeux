import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ARQUIVO_WORKSPACE,
  ARQUIVOS_RESERVADOS,
  ManifestoWorkspace,
  PASTA_BAYEUX,
  PASTA_PROVAS,
  PapelRepositorio,
  Stack,
  type CriarWorkspace,
  type MudarRepositorio,
  type ProjetoDetalhe,
  type RepositorioDoWorkspace,
  type RepositorioWorkspace,
} from '@bayeux/core';
import { and, eq, ne } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { BANCO, type Banco } from '../banco/banco';
import { projetos } from '../banco/schema';
import { dadosDe, pastaExistente, paraProjeto, UUID, type LinhaProjeto } from '../comum/projeto';
import { EventosService } from '../eventos/eventos.service';
import { enderecosGithub } from '../git/github/cliente';
import { GithubService } from '../git/github.service';
import {
  ambienteDeAutenticacao,
  clonar,
  definirRepositorio,
  ErroGit,
  nomeDoRepositorio,
  raizDoRepositorio,
  repoInformado,
  semCredenciais,
  urlDeCloneValida,
  urlDoOrigin,
} from '../git/repositorio';
import { GrafoService } from '../grafo/grafo.service';
import { ManifestoService } from '../projetos/manifesto.service';
import { papelSugerido } from './papel';

export const AVISO_BAYEUX_ANTIGO =
  'Este repositório tem uma pasta .bayeux de quando foi aberto sozinho; ela fica como está.';

const ORDEM_PAPEL = PapelRepositorio.options;

/**
 * Nomes da raiz do workspace que são do Bayeux (pasta das tarefas e dados, D-023), em minúsculas: nenhum
 * repositório usa como id nem como pasta (sistemas de arquivos sem diferença de maiúsculas incluídos).
 */
function reservadosDo(dados: { relativa: string; tarefas: string }): string[] {
  return [dados.tarefas, dados.relativa].map((n) => n.toLowerCase());
}

/**
 * Nomes que a pasta de uma tarefa já usa (`provas/`, `pedido.md`...; `prova/` do desenho): o worktree de cada
 * repositório fica em `<pasta da tarefa>/<id>`, então nenhum repositório usa um deles como id.
 */
const NOMES_DA_PASTA_DA_TAREFA = [PASTA_PROVAS, 'prova', ...ARQUIVOS_RESERVADOS].map((n) => n.toLowerCase());

/** Ids que nenhum repositório pode ter: os nomes reservados da raiz e os da pasta de uma tarefa. */
function idsReservadosDo(dados: { relativa: string; tarefas: string }): string[] {
  return [...reservadosDo(dados), ...NOMES_DA_PASTA_DA_TAREFA];
}

/** Nome da pasta como `id` do repositório (`Wave Front` → `wave-front`). */
function idDaPasta(nome: string): string {
  const id = nome
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+$/, '');
  return id || 'repositorio';
}

/** Caminho como vai no arquivo: `./pasta` dentro da raiz do workspace, absoluto fora dela. */
function caminhoNoArquivo(raiz: string, caminho: string): string {
  const rel = relative(raiz, caminho);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return caminho;
  return `./${rel.split(sep).join('/')}`;
}

/** `true` se `pasta` é `alvo` ou uma pasta acima dele. */
function contemOuIgual(pasta: string, alvo: string): boolean {
  const rel = relative(pasta, alvo);
  return !rel.startsWith('..') && !isAbsolute(rel);
}

type Conferencia = { caminho: string; motivo: 'ok' | 'fora' | 'invalido' };

const avisoDoRepositorio = (id: string, motivo: Conferencia['motivo']): string =>
  motivo === 'fora'
    ? `O repositório ${id} aponta para fora da pasta do workspace; confirme ao adicioná-lo de novo.`
    : `O repositório ${id} do ${ARQUIVO_WORKSPACE} não existe ou não é a pasta de um repositório git; ele ficou de fora.`;

/**
 * Workspaces (v0.12, D-022): a raiz guarda `bayeux-workspace.json` e `.bayeux-workspace/`; cada repositório vira um
 * projeto filho (`tipo = 'repositorio'`) com os dados dentro do workspace. Nada é gravado nos repositórios.
 */
@Injectable()
export class WorkspacesService {
  /** Gravações do `bayeux-workspace.json` em fila, uma por workspace. */
  private readonly filas = new Map<string, Promise<unknown>>();
  /** Ids de repositórios que estão sendo clonados, por workspace: o id do 202 é o id final. */
  private readonly clonando = new Map<string, Set<string>>();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly manifestos: ManifestoService,
    private readonly eventos: EventosService,
    private readonly grafo: GrafoService,
    private readonly github: GithubService,
  ) {}

  /**
   * Confere a pasta de um workspace novo sem gravar nada: recusa tudo o que `criar` recusaria antes de criar a
   * pasta (o Bay usa no cartão, antes do sim). Devolve o caminho absoluto e se a pasta já existe.
   */
  async conferirPastaNova(pasta: string): Promise<{ absoluta: string; existe: boolean }> {
    if (!pasta.trim())
      throw new BadRequestException({ mensagem: 'Informe a pasta do workspace.' });
    const absoluta = resolve(pasta);
    let existente = absoluta;
    while (!existsSync(existente) && dirname(existente) !== existente)
      existente = dirname(existente);
    const real = await realpath(existente);
    if (existente !== absoluta && !(await stat(real)).isDirectory())
      throw new BadRequestException({
        mensagem: `Não dá para criar ${pasta}: ${existente} é um arquivo, não uma pasta.`,
      });
    if (existente === absoluta) {
      if (!(await stat(real)).isDirectory())
        throw new BadRequestException({ mensagem: `${pasta} não é uma pasta.` });
      if (existsSync(join(real, ARQUIVO_WORKSPACE)))
        throw new ConflictException({
          mensagem: 'Esta pasta já é um workspace. Abra-a pela lista de projetos.',
        });
    }
    // Nem a raiz nem uma pasta dentro de um repositório: o bayeux-workspace.json apareceria no git status dele.
    if ((await raizDoRepositorio(real)) !== null) {
      throw new BadRequestException({
        mensagem:
          'A raiz do workspace não pode ficar dentro de um repositório git. Escolha uma pasta vazia ou nova fora dele.',
      });
    }
    if (existente === absoluta && this.registrado(real))
      throw new ConflictException({ mensagem: 'Esta pasta já está aberta como projeto.' });
    return { absoluta, existe: existente === absoluta };
  }

  /** O clone de `repoId` ainda está rodando neste workspace (o Bay espera o fim dele). */
  emClone(wsId: string, repoId: string): boolean {
    return this.clonando.get(wsId)?.has(repoId) ?? false;
  }

  /** Cria o workspace na pasta (vazia ou nova) e o abre. */
  async criar(c: CriarWorkspace): Promise<ProjetoDetalhe> {
    // Tudo é conferido antes de criar a pasta: uma raiz recusada não deixa pasta para trás.
    const { absoluta } = await this.conferirPastaNova(c.pasta);
    const criada = await mkdir(absoluta, { recursive: true }).catch(
      (erro: NodeJS.ErrnoException) => {
        throw new BadRequestException({
          mensagem: `Não foi possível criar a pasta ${c.pasta} (${erro.code ?? erro.message}).`,
        });
      },
    );
    try {
      const raiz = await pastaExistente(absoluta);
      if (this.registrado(raiz))
        throw new ConflictException({ mensagem: 'Esta pasta já está aberta como projeto.' });
      await this.gravarArquivo(raiz, { nome: c.nome.trim(), repositorios: [] });
      return await this.abrir(raiz);
    } catch (erro) {
      // Só apaga o que esta chamada criou, e só se ainda não virou workspace.
      if (criada && !existsSync(join(absoluta, ARQUIVO_WORKSPACE)))
        await rm(criada, { recursive: true, force: true });
      throw erro;
    }
  }

  /** Abre a pasta de um workspace e sincroniza os repositórios filhos com o `bayeux-workspace.json`. */
  async abrir(pasta: string): Promise<ProjetoDetalhe> {
    const raiz = await pastaExistente(pasta);
    const arquivo = await this.lerArquivo(raiz);
    if (!arquivo)
      throw new BadRequestException({ mensagem: `A pasta ${raiz} não tem ${ARQUIVO_WORKSPACE}.` });
    await this.conferirDuplicados(raiz, arquivo);
    const anterior = this.registrado(raiz);
    if (anterior && anterior.tipo !== 'workspace')
      throw new ConflictException({ mensagem: 'Esta pasta já está aberta como projeto.' });

    const agora = new Date().toISOString();
    const valores = { nome: arquivo.nome, stack: '{}', ultimaAbertura: agora };
    const linha = anterior
      ? this.banco
          .update(projetos)
          .set(valores)
          .where(eq(projetos.id, anterior.id))
          .returning()
          .get()
      : this.banco
          .insert(projetos)
          .values({
            id: randomUUID(),
            caminho: raiz,
            tipo: 'workspace',
            // As issues são dos repositórios do time: nada de label ou comentário do Bayeux por padrão.
            statusNaIssue: 'nenhum',
            criadoEm: agora,
            ...valores,
          })
          .returning()
          .get();
    await this.manifestos.garantir(dadosDe(this.banco, linha), arquivo.nome, {});

    await this.emFila(linha.id, () => this.sincronizar(linha, arquivo));
    const mudou = anterior && anterior.nome !== linha.nome;
    this.eventos.emitir({
      tipo: mudou ? 'projeto.atualizado' : 'projeto.aberto',
      projeto: paraProjeto(linha),
    });
    return this.detalhe(linha);
  }

  /**
   * Confere um repositório local para o workspace sem gravar nada (o Bay usa no cartão, antes do sim): a pasta
   * de um repositório git, fora das pastas do Bayeux, sem conter o workspace e ainda fora dele. Devolve a pasta real.
   */
  async conferirLocal(id: string, caminho: string): Promise<string> {
    const ws = this.workspace(id);
    const pasta = await pastaExistente(caminho);
    if ((await raizDoRepositorio(pasta)) !== pasta)
      throw new BadRequestException({ mensagem: 'Escolha a pasta de um repositório git.' });
    if (contemOuIgual(pasta, ws.caminho))
      throw new BadRequestException({
        mensagem: 'O repositório não pode conter a pasta do workspace.',
      });
    const reservados = reservadosDo(dadosDe(this.banco, ws));
    const relativa = relative(ws.caminho, pasta);
    const primeira = relativa.split(sep)[0]!.toLowerCase();
    if (relativa && !relativa.startsWith('..') && !isAbsolute(relativa) && reservados.includes(primeira))
      throw new BadRequestException({
        mensagem: `A pasta ${relativa.split(sep)[0]} do workspace é do Bayeux (tarefas e dados): ela não pode ser um repositório. Mova o repositório para outra pasta.`,
      });
    if (this.filhos(ws.id).some((f) => f.caminho === pasta))
      throw new ConflictException({ mensagem: 'Este repositório já está no workspace.' });
    return pasta;
  }

  /** Adiciona um repositório git local ao workspace (a pasta fica onde está e não recebe nada). */
  async adicionarLocal(
    id: string,
    caminho: string,
    repoIdReservado?: string,
  ): Promise<RepositorioDoWorkspace> {
    const ws = this.workspace(id);
    const pasta = await this.conferirLocal(ws.id, caminho);
    return this.emFila(ws.id, async () => {
      const filhos = this.filhos(ws.id);
      if (filhos.some((f) => f.caminho === pasta))
        throw new ConflictException({ mensagem: 'Este repositório já está no workspace.' });
      // Uma entrada do arquivo que esperava confirmação (fora da raiz) é confirmada aqui, com o mesmo id.
      const pendentes = await this.pendentes(ws);
      const confirmada = pendentes.find((p) => p.conferencia.caminho === pasta);
      const usados = new Set([
        ...idsReservadosDo(dadosDe(this.banco, ws)),
        ...filhos.map((f) => f.repoId),
        ...pendentes.map((p) => p.repo.id),
        // Id reservado por outro clone em andamento não é de quem chega agora (o próprio clone traz o dele).
        ...[...(this.clonando.get(ws.id) ?? [])].filter((r) => r !== repoIdReservado),
      ]);
      let repoId = confirmada?.repo.id ?? repoIdReservado ?? idDaPasta(basename(pasta));
      if (!confirmada) {
        const base = repoId;
        for (let n = 2; usados.has(repoId); n++) repoId = `${base}-${n}`;
      }
      const stack = await this.manifestos.detectarStack(pasta);
      const papel = papelSugerido(stack, pasta);
      const ordem = filhos
        .filter((f) => f.papel === papel)
        .reduce((max, f) => Math.max(max, (f.ordem ?? 0) + 1), 0);
      const agora = new Date().toISOString();
      const linha = this.banco
        .insert(projetos)
        .values({
          id: randomUUID(),
          caminho: pasta,
          nome: repoId,
          stack: JSON.stringify(stack),
          criadoEm: agora,
          ultimaAbertura: agora,
          tipo: 'repositorio',
          workspaceId: ws.id,
          repoId,
          papel,
          ordem,
        })
        .returning()
        .get();
      const origin = await urlDoOrigin(pasta);
      await this.regravarArquivo(ws, {
        remotos: origin ? { [repoId]: semCredenciais(origin) } : {},
        incluir: repoId,
      });
      this.eventos.emitir({ tipo: 'projeto.atualizado', projeto: paraProjeto(ws) });
      this.grafo.indexar(linha.id);
      return this.paraRepositorio(ws, linha, await this.remotos(ws.caminho));
    });
  }

  /**
   * Clona o link para `<raiz>/<nome-do-repo>` em segundo plano (evento `workspace.clone`) e, no fim, registra a
   * pasta pelo mesmo caminho de `adicionarLocal`. A pasta de destino é criada aqui e só ela é apagada se o clone
   * falhar; pasta que já existe nunca é tocada. `repo` (dono/nome) grava `bayeux.github` quando a URL não o diz.
   */
  async adicionarPorUrl(id: string, url: string, repo?: string): Promise<{ repoId: string }> {
    const ws = this.workspace(id);
    const link = url.trim();
    if (!urlDeCloneValida(link))
      throw new BadRequestException({
        mensagem:
          'Link não aceito: use https, ssh (git@github.com:dono/repo.git) ou uma pasta local.',
      });
    let dono: string | null = null;
    if (repo !== undefined && repo !== '') {
      dono = repoInformado(repo);
      if (!dono)
        throw new BadRequestException({ mensagem: 'Informe o repositório como dono/nome.' });
    }
    const reservados = reservadosDo(dadosDe(this.banco, ws));
    const doLink = nomeDoRepositorio(link);
    // A pasta do clone nunca é uma das reservadas na raiz (`tarefas` → `tarefas-2`).
    const nome = reservados.includes(doLink.toLowerCase()) ? `${doLink}-2` : doLink;
    const destino = join(ws.caminho, nome);
    const repoId = await this.emFila(ws.id, async () => {
      const usados = new Set([
        ...idsReservadosDo(dadosDe(this.banco, ws)),
        ...this.filhos(ws.id).map((f) => f.repoId),
        ...(await this.pendentes(ws)).map((p) => p.repo.id),
        ...(this.clonando.get(ws.id) ?? []),
      ]);
      const base = idDaPasta(nome);
      let livre = base;
      for (let n = 2; usados.has(livre); n++) livre = `${base}-${n}`;
      // Cria a pasta (sem `recursive`): se já existe, falha sem tocar nela.
      await mkdir(destino).catch((erro: NodeJS.ErrnoException) => {
        throw erro.code === 'EEXIST'
          ? new ConflictException({
              mensagem: `A pasta ${nome} já existe no workspace (${destino}); nada foi clonado e ela não foi tocada. Pode ser um clone incompleto de uma tentativa anterior: apague a pasta e tente de novo, ou escolha outro link ou renomeie a pasta.`,
            })
          : new BadRequestException({
              mensagem: `Não foi possível criar a pasta ${nome} (${erro.code ?? erro.message}).`,
            });
      });
      const set = this.clonando.get(ws.id) ?? new Set<string>();
      set.add(livre);
      this.clonando.set(ws.id, set);
      return livre;
    });
    const emitir = (e: {
      estado: 'clonando' | 'concluido' | 'erro';
      repoId?: string;
      fase?: string;
      percentual?: number | null;
      mensagem?: string;
    }): void =>
      this.eventos.emitir({
        tipo: 'workspace.clone',
        workspaceId: ws.id,
        ...e,
        repoId: e.repoId ?? repoId,
      });
    emitir({ estado: 'clonando', percentual: null });
    const liberar = (): void => {
      this.clonando.get(ws.id)?.delete(repoId);
    };
    const mensagemDe = (erro: unknown): string =>
      erro instanceof ErroGit
        ? erro.message
        : erro instanceof BadRequestException || erro instanceof ConflictException
          ? String((erro.getResponse() as { mensagem?: string }).mensagem ?? erro.message)
          : 'Não foi possível clonar o repositório.';
    void (async () => {
      let pasta: string;
      try {
        const env = ambienteDeAutenticacao(
          link,
          await this.github.token(),
          new URL(enderecosGithub().web).host,
        );
        let ultimo = '';
        await clonar(link, destino, env, ({ fase, percentual }) => {
          const marca = `${fase}:${percentual}`;
          if (marca === ultimo) return;
          ultimo = marca;
          emitir({ estado: 'clonando', fase, percentual });
        });
        if (dono) await definirRepositorio(destino, dono, enderecosGithub().web);
        pasta = await realpath(destino);
      } catch (erro) {
        // Antes do registro: a pasta é do clone (criada acima, sem nada do usuário) e sai por inteiro.
        await rm(destino, { recursive: true, force: true }).catch(() => undefined);
        liberar();
        emitir({ estado: 'erro', mensagem: mensagemDe(erro) });
        return;
      }
      try {
        const registrado = await this.adicionarLocal(ws.id, pasta, repoId);
        liberar();
        emitir({ estado: 'concluido', repoId: registrado.id, percentual: 100 });
      } catch (erro) {
        // Com o repositório já registrado, a pasta nunca é apagada. Só a de um registro recusado (sem linha) sai.
        if (!this.filhos(ws.id).some((f) => f.caminho === pasta))
          await rm(destino, { recursive: true, force: true }).catch(() => undefined);
        liberar();
        emitir({ estado: 'erro', mensagem: mensagemDe(erro) });
      }
    })();
    return { repoId };
  }

  async mudarRepositorio(
    id: string,
    repoId: string,
    mudanca: MudarRepositorio,
  ): Promise<RepositorioDoWorkspace> {
    const ws = this.workspace(id);
    return this.emFila(ws.id, async () => {
      const filho = this.filho(ws.id, repoId);
      const set: Partial<LinhaProjeto> = {};
      if (mudanca.papel !== undefined) set.papel = mudanca.papel;
      if (mudanca.ordem !== undefined) set.ordem = mudanca.ordem;
      const linha = Object.keys(set).length
        ? this.banco.update(projetos).set(set).where(eq(projetos.id, filho.id)).returning().get()
        : filho;
      await this.regravarArquivo(ws);
      this.eventos.emitir({ tipo: 'projeto.atualizado', projeto: paraProjeto(ws) });
      return this.paraRepositorio(ws, linha, await this.remotos(ws.caminho));
    });
  }

  /** Tira o repositório do workspace. A pasta dele não é apagada. */
  async removerRepositorio(id: string, repoId: string): Promise<void> {
    const ws = this.workspace(id);
    await this.emFila(ws.id, async () => {
      const filho = this.filho(ws.id, repoId);
      this.banco.delete(projetos).where(eq(projetos.id, filho.id)).run();
      await this.regravarArquivo(ws, { tirar: repoId });
      this.eventos.emitir({ tipo: 'projeto.removido', id: filho.id });
      this.eventos.emitir({ tipo: 'projeto.atualizado', projeto: paraProjeto(ws) });
    });
  }

  /** Repositórios do workspace, por papel (infra → backend → frontend → outro) e depois `ordem`. */
  async repositorios(id: string): Promise<RepositorioDoWorkspace[]> {
    const ws = this.workspace(id);
    const remotos = await this.remotos(ws.caminho);
    return this.filhos(ws.id).map((f) => this.paraRepositorio(ws, f, remotos));
  }

  /** Detalhe de um workspace ou de um repositório de workspace. */
  async detalhe(linha: LinhaProjeto): Promise<ProjetoDetalhe> {
    const dados = dadosDe(this.banco, linha);
    const base = {
      projeto: paraProjeto(linha),
      manifesto: await this.manifestos.lerSeValido(dados),
      pastaDados: dados.relativa,
      tipo: linha.tipo,
    };
    if (linha.tipo === 'workspace') {
      const avisos = [
        ...(await this.avisosDosFilhos(linha)),
        ...(await this.avisosDosPendentes(linha)),
      ];
      return {
        ...base,
        repositorios: await this.repositorios(linha.id),
        ...(avisos.length ? { avisos } : {}),
      };
    }
    const ws = linha.workspaceId
      ? this.banco.select().from(projetos).where(eq(projetos.id, linha.workspaceId)).get()
      : undefined;
    const avisos = existsSync(join(linha.caminho, PASTA_BAYEUX)) ? [AVISO_BAYEUX_ANTIGO] : [];
    return {
      ...base,
      ...(ws ? { workspace: { id: ws.id, nome: ws.nome } } : {}),
      ...(avisos.length ? { avisos } : {}),
    };
  }

  /** Entradas do arquivo que não viraram repositório: fora da raiz, inválidas ou repetindo a pasta de outro. */
  private async avisosDosPendentes(ws: LinhaProjeto): Promise<string[]> {
    const filhos = this.filhos(ws.id);
    const avisos: string[] = [];
    for (const { repo, conferencia } of await this.pendentes(ws)) {
      const dono = filhos.find((f) => f.caminho === conferencia.caminho);
      if (dono)
        avisos.push(
          `O repositório em ${conferencia.caminho} já está no workspace como ${dono.repoId}; para trocar o id, remova e adicione de novo.`,
        );
      else if (conferencia.motivo !== 'ok')
        avisos.push(avisoDoRepositorio(repo.id, conferencia.motivo));
    }
    return avisos;
  }

  /** Repositórios registrados fora do ar (pasta sumida) ou com o arquivo divergente. */
  private async avisosDosFilhos(ws: LinhaProjeto): Promise<string[]> {
    const arquivo = await this.lerArquivo(ws.caminho).catch(() => null);
    const avisos: string[] = [];
    for (const f of this.filhos(ws.id)) {
      const id = f.repoId ?? '';
      if (!existsSync(f.caminho))
        avisos.push(
          `O repositório ${id} não foi encontrado em ${f.caminho}; ligue o disco ou ajuste o caminho.`,
        );
      const entrada = arquivo?.repositorios.find((r) => r.id === id);
      if (!entrada)
        avisos.push(
          `O repositório ${id} saiu do ${ARQUIVO_WORKSPACE}; os dados dele ficam até você tirá-lo do workspace.`,
        );
      else if ((await this.conferir(ws.caminho, entrada)).caminho !== f.caminho)
        avisos.push(
          `O caminho do repositório ${id} no ${ARQUIVO_WORKSPACE} não pôde ser usado; o Bayeux continua com ${f.caminho}.`,
        );
    }
    return avisos;
  }

  /** Cria e atualiza os filhos pelo arquivo (nunca apaga um) e indexa cada repositório válido e presente. */
  private async sincronizar(ws: LinhaProjeto, arquivo: ManifestoWorkspace): Promise<void> {
    const antes = new Map(this.filhos(ws.id).map((f) => [f.repoId, f]));
    const agora = new Date().toISOString();
    const indexar: string[] = [];
    let stackMudou = false;
    for (const [ordem, repo] of arquivo.repositorios.entries()) {
      const { caminho, motivo } = await this.conferir(ws.caminho, repo);
      const anterior = antes.get(repo.id);
      // Só entram repositórios git de verdade dentro da raiz, ou de fora já confirmados pelo usuário (já
      // registrados com o mesmo caminho). O resto fica no arquivo, sem índice, e aparece nos avisos. Um
      // repositório já registrado nunca perde os dados por causa do arquivo ou de um disco desligado: fica
      // como estava, sem índice nem observador, e volta quando a pasta voltar.
      if (!(motivo === 'ok' || (motivo === 'fora' && anterior?.caminho === caminho))) {
        antes.delete(repo.id);
        continue;
      }
      // Id novo numa pasta que já é de outro filho (ex.: id trocado no arquivo): não cria um segundo
      // repositório na mesma pasta; o aviso explica como trocar o id.
      if (!anterior && this.filhos(ws.id).some((f) => f.caminho === caminho)) continue;
      const stack = await this.manifestos.detectarStack(caminho);
      if (JSON.stringify(stack) !== JSON.stringify(repo.stack)) stackMudou = true;
      const valores = {
        caminho,
        nome: repo.id,
        stack: JSON.stringify(stack),
        ultimaAbertura: agora,
        papel: repo.papel,
        ordem,
      };
      antes.delete(repo.id);
      const linha = anterior
        ? this.banco
            .update(projetos)
            .set(valores)
            .where(eq(projetos.id, anterior.id))
            .returning()
            .get()
        : this.banco
            .insert(projetos)
            .values({
              id: randomUUID(),
              criadoEm: agora,
              tipo: 'repositorio',
              workspaceId: ws.id,
              repoId: repo.id,
              ...valores,
            })
            .returning()
            .get();
      indexar.push(linha.id);
    }
    // Filhos que saíram do arquivo também ficam (só o DELETE do repositório os tira); os avisos contam.
    // Já roda na fila do workspace (abrir).
    if (stackMudou) await this.regravarArquivo(ws);
    for (const id of indexar) this.grafo.indexar(id);
  }

  /** Uma entrada do arquivo: precisa existir, ser a raiz de um repositório git e não conter o workspace. */
  private async conferir(raiz: string, repo: RepositorioWorkspace): Promise<Conferencia> {
    const absoluto = resolve(raiz, repo.caminho);
    const caminho = await realpath(absoluto).catch(() => null);
    if (!caminho) return { caminho: absoluto, motivo: 'invalido' };
    if (contemOuIgual(caminho, raiz)) return { caminho, motivo: 'invalido' };
    const pasta = await stat(caminho).then(
      (i) => i.isDirectory(),
      () => false,
    );
    if (!pasta || (await raizDoRepositorio(caminho)) !== caminho)
      return { caminho, motivo: 'invalido' };
    return { caminho, motivo: contemOuIgual(raiz, caminho) ? 'ok' : 'fora' };
  }

  /** `id` ou caminho repetido no arquivo: 422 antes de mexer no banco. */
  private async conferirDuplicados(raiz: string, arquivo: ManifestoWorkspace): Promise<void> {
    const ids = new Set<string>();
    const caminhos = new Map<string, string>();
    for (const repo of arquivo.repositorios) {
      if (ids.has(repo.id))
        throw new UnprocessableEntityException({
          mensagem: `O ${ARQUIVO_WORKSPACE} tem dois repositórios com o id "${repo.id}".`,
        });
      ids.add(repo.id);
      const absoluto = resolve(raiz, repo.caminho);
      const caminho = await realpath(absoluto).catch(() => absoluto);
      const outro = caminhos.get(caminho);
      if (outro)
        throw new UnprocessableEntityException({
          mensagem: `O ${ARQUIVO_WORKSPACE} aponta "${outro}" e "${repo.id}" para a mesma pasta.`,
        });
      caminhos.set(caminho, repo.id);
    }
  }

  /** Entradas do arquivo que não estão registradas (fora da raiz sem confirmação, ou inválidas). */
  private async pendentes(
    ws: LinhaProjeto,
  ): Promise<{ repo: RepositorioWorkspace; conferencia: Conferencia }[]> {
    const arquivo = await this.lerArquivo(ws.caminho).catch(() => null);
    const filhos = this.filhos(ws.id);
    const ids = new Set(filhos.map((f) => f.repoId));
    const lista = [];
    for (const repo of arquivo?.repositorios ?? []) {
      if (ids.has(repo.id)) continue;
      lista.push({ repo, conferencia: await this.conferir(ws.caminho, repo) });
    }
    return lista;
  }

  private paraRepositorio(
    ws: LinhaProjeto,
    f: LinhaProjeto,
    remotos: Map<string, string>,
  ): RepositorioDoWorkspace {
    const stack = Stack.safeParse(JSON.parse(f.stack));
    const remoto = remotos.get(f.repoId ?? '');
    return {
      id: f.repoId ?? '',
      caminho: caminhoNoArquivo(ws.caminho, f.caminho),
      ...(remoto ? { remoto } : {}),
      papel: PapelRepositorio.catch('outro').parse(f.papel),
      stack: stack.success ? stack.data : {},
      projetoId: f.id,
      ordem: f.ordem ?? 0,
      disponivel: existsSync(f.caminho),
    };
  }

  /** Filhos do workspace na ordem da tela. */
  private filhos(wsId: string): LinhaProjeto[] {
    const posicao = (p: string | null) => {
      const i = ORDEM_PAPEL.indexOf((p ?? 'outro') as PapelRepositorio);
      return i < 0 ? ORDEM_PAPEL.length : i;
    };
    return this.banco
      .select()
      .from(projetos)
      .where(and(eq(projetos.workspaceId, wsId), eq(projetos.tipo, 'repositorio')))
      .all()
      .sort(
        (a, b) =>
          posicao(a.papel) - posicao(b.papel) ||
          (a.ordem ?? 0) - (b.ordem ?? 0) ||
          (a.repoId ?? '').localeCompare(b.repoId ?? ''),
      );
  }

  private filho(wsId: string, repoId: string): LinhaProjeto {
    const filho = this.filhos(wsId).find((f) => f.repoId === repoId);
    if (!filho)
      throw new NotFoundException({ mensagem: 'Repositório não encontrado no workspace.' });
    return filho;
  }

  private workspace(id: string): LinhaProjeto {
    const linha = UUID.test(id)
      ? this.banco.select().from(projetos).where(eq(projetos.id, id)).get()
      : undefined;
    if (!linha || linha.tipo !== 'workspace')
      throw new NotFoundException({ mensagem: 'Workspace não encontrado.' });
    return linha;
  }

  /** Projeto ou workspace já registrado nesta pasta (repositórios de workspace não contam). */
  private registrado(caminho: string): LinhaProjeto | undefined {
    return this.banco
      .select()
      .from(projetos)
      .where(and(eq(projetos.caminho, caminho), ne(projetos.tipo, 'repositorio')))
      .get();
  }

  private async lerArquivo(raiz: string): Promise<ManifestoWorkspace | null> {
    let texto: string;
    try {
      texto = await readFile(join(raiz, ARQUIVO_WORKSPACE), 'utf8');
    } catch (erro) {
      if ((erro as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw erro;
    }
    let json: unknown;
    try {
      json = JSON.parse(texto);
    } catch {
      throw new UnprocessableEntityException({
        mensagem: `O arquivo ${ARQUIVO_WORKSPACE} não é um JSON válido.`,
      });
    }
    const r = ManifestoWorkspace.safeParse(json);
    if (!r.success)
      throw new UnprocessableEntityException({
        mensagem: `O arquivo ${ARQUIVO_WORKSPACE} não segue o formato esperado.`,
        detalhes: r.error.issues,
      });
    return r.data;
  }

  private async remotos(raiz: string): Promise<Map<string, string>> {
    return this.remotosDe(await this.lerArquivo(raiz).catch(() => null));
  }

  private remotosDe(arquivo: ManifestoWorkspace | null): Map<string, string> {
    return new Map(
      (arquivo?.repositorios ?? []).flatMap((r) => (r.remoto ? [[r.id, r.remoto] as const] : [])),
    );
  }

  /**
   * Grava o arquivo a partir do banco sem passar por cima do que o usuário escreveu: a entrada de um repositório
   * registrado só é regravada quando aponta para a mesma pasta do banco; se o usuário mudou o caminho (e ele não
   * pôde ser usado) ou tirou a entrada, o arquivo fica como ele deixou e o aviso continua. Entradas que não
   * viraram repositório (pendentes) também ficam. Mantém o resto (fonte de tarefas) e os remotos conhecidos.
   */
  private async regravarArquivo(
    ws: LinhaProjeto,
    opcoes: { remotos?: Record<string, string>; incluir?: string; tirar?: string } = {},
  ): Promise<void> {
    const atual = await this.lerArquivo(ws.caminho).catch(() => null);
    const remotos = this.remotosDe(atual);
    for (const [id, url] of Object.entries(opcoes.remotos ?? {})) remotos.set(id, url);
    const noArquivo = new Map((atual?.repositorios ?? []).map((r) => [r.id, r]));
    const filhos = this.filhos(ws.id);
    const repositorios: RepositorioWorkspace[] = [];
    const escritos = new Set<string>();
    for (const f of filhos) {
      const id = f.repoId ?? '';
      const entrada = noArquivo.get(id);
      let repo: RepositorioWorkspace | undefined;
      if (
        !atual ||
        id === opcoes.incluir ||
        (entrada && (await this.realOuAbsoluto(ws.caminho, entrada.caminho)) === f.caminho)
      ) {
        const {
          projetoId: _p,
          ordem: _o,
          disponivel: _d,
          ...doBanco
        } = this.paraRepositorio(ws, f, remotos);
        repo = doBanco;
      } else {
        repo = entrada; // como o usuário escreveu, ou nada se ele tirou a entrada
      }
      if (!repo) continue;
      repositorios.push(repo);
      escritos.add(await this.realOuAbsoluto(ws.caminho, repo.caminho));
    }
    const ids = new Set(filhos.map((f) => f.repoId));
    for (const r of atual?.repositorios ?? []) {
      if (ids.has(r.id) || r.id === opcoes.tirar) continue;
      // Nunca grava duas entradas na mesma pasta (o próximo abrir daria 422).
      const caminho = await this.realOuAbsoluto(ws.caminho, r.caminho);
      if (escritos.has(caminho)) continue;
      escritos.add(caminho);
      repositorios.push(r);
    }
    await this.gravarArquivo(ws.caminho, {
      ...(atual ?? {}),
      nome: atual?.nome ?? ws.nome,
      repositorios,
    });
  }

  private realOuAbsoluto(raiz: string, caminho: string): Promise<string> {
    const absoluto = resolve(raiz, caminho);
    return realpath(absoluto).catch(() => absoluto);
  }

  private async gravarArquivo(raiz: string, arquivo: ManifestoWorkspace): Promise<void> {
    const destino = join(raiz, ARQUIVO_WORKSPACE);
    const temporario = `${destino}.${process.pid}.tmp`;
    await writeFile(
      temporario,
      `${JSON.stringify(ManifestoWorkspace.parse(arquivo), null, 2)}\n`,
      'utf8',
    );
    await rename(temporario, destino);
  }

  private emFila<T>(wsId: string, fazer: () => Promise<T>): Promise<T> {
    const anterior = this.filas.get(wsId) ?? Promise.resolve();
    const vez = anterior.catch(() => undefined).then(fazer);
    this.filas.set(wsId, vez);
    void vez
      .finally(() => {
        if (this.filas.get(wsId) === vez) this.filas.delete(wsId);
      })
      .catch(() => undefined);
    return vez;
  }
}
