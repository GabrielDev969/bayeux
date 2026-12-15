import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ARQUIVO_WORKSPACE, criarManifestoInicial, PASTA_BAYEUX, type MudarProjeto, type Projeto, type ProjetoDetalhe } from '@bayeux/core';
import { and, desc, eq, ne } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { BANCO, type Banco } from '../banco/banco';
import { projetos } from '../banco/schema';
import { buscarProjeto, dadosDe, pastaExistente, paraProjeto, type LinhaProjeto } from '../comum/projeto';
import { ContasService } from '../contas/contas.service';
import { EventosService } from '../eventos/eventos.service';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { ManifestoService } from './manifesto.service';

@Injectable()
export class ProjetosService {
  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly manifestos: ManifestoService,
    private readonly eventos: EventosService,
    private readonly contas: ContasService,
    private readonly workspaces: WorkspacesService,
  ) {}

  /**
   * Recentes (projetos e workspaces; os repositórios de um workspace ficam dentro dele); com `contaId`, só os
   * que rodam nessa conta (a do projeto ou a padrão geral).
   */
  listar(contaId?: string): Projeto[] {
    const lista = this.banco
      .select()
      .from(projetos)
      .where(ne(projetos.tipo, 'repositorio'))
      .orderBy(desc(projetos.ultimaAbertura))
      .all()
      .map(paraProjeto);
    if (!contaId) return lista;
    const padrao = this.contas.padrao();
    return lista.filter((p) => (p.contaId && this.contas.existe(p.contaId) ? p.contaId : padrao) === contaId);
  }

  /**
   * Troca a conta do projeto (`null` volta à padrão geral). Vale para as conversas novas: as que já
   * existem continuam na conta em que começaram, porque o histórico do Claude Code fica no perfil.
   */
  mudarConta(id: string, contaId: string | null): Projeto {
    const atual = this.buscar(id);
    if (contaId && !this.contas.existe(contaId)) throw new BadRequestException({ mensagem: 'Conta não encontrada.' });
    const linha = this.banco.update(projetos).set({ contaId }).where(eq(projetos.id, atual.id)).returning().get();
    const projeto = paraProjeto(linha);
    this.eventos.emitir({ tipo: 'projeto.atualizado', projeto });
    return projeto;
  }

  async obter(id: string): Promise<ProjetoDetalhe> {
    const linha = buscarProjeto(this.banco, id);
    if (linha.tipo !== 'projeto') return this.workspaces.detalhe(linha);
    const dados = dadosDe(this.banco, linha);
    const base = { projeto: paraProjeto(linha), manifesto: await this.manifestos.lerSeValido(dados), pastaDados: dados.relativa, tipo: 'projeto' as const };
    return { ...base, ...this.doWorkspace(linha) };
  }

  /** Liga ou desliga os vizinhos só para leitura (projeto aberto sozinho que é repositório de um workspace). */
  async mudar(id: string, mudanca: MudarProjeto): Promise<ProjetoDetalhe> {
    const linha = buscarProjeto(this.banco, id);
    if (linha.tipo !== 'projeto' || !this.workspaceDaPasta(linha.caminho)) {
      throw new BadRequestException({ mensagem: 'Só um repositório de workspace aberto sozinho tem vizinhos para carregar.' });
    }
    const nova = this.banco.update(projetos).set({ vizinhosLeitura: mudanca.vizinhosLeitura }).where(eq(projetos.id, id)).returning().get();
    this.eventos.emitir({ tipo: 'projeto.atualizado', projeto: paraProjeto(nova) });
    return this.obter(id);
  }

  /**
   * Abre uma pasta existente: cria `.bayeux/bayeux.json` se faltar e registra nos recentes. A pasta de um
   * workspace (com `bayeux-workspace.json`) abre o workspace. A pasta de um repositório de um workspace conhecido
   * sem `.bayeux/` abre o workspace (com o foco nele), sem gravar nada no repositório; com `.bayeux/` antigo, abre
   * como projeto e o detalhe diz de qual workspace ele faz parte.
   */
  async abrir(caminho: string): Promise<ProjetoDetalhe> {
    const pasta = await pastaExistente(caminho);
    const anterior = this.banco
      .select()
      .from(projetos)
      .where(and(eq(projetos.caminho, pasta), ne(projetos.tipo, 'repositorio')))
      .get();
    if (anterior?.tipo === 'workspace' || (!anterior && existsSync(join(pasta, ARQUIVO_WORKSPACE)))) return this.workspaces.abrir(pasta);
    const dono = this.workspaceDaPasta(pasta);
    if (dono && !existsSync(join(pasta, PASTA_BAYEUX))) {
      // Nunca cai para "abrir como projeto": isso gravaria `.bayeux/` dentro do repositório.
      if (!existsSync(join(dono.workspace.caminho, ARQUIVO_WORKSPACE))) {
        throw new NotFoundException({
          mensagem: `Este repositório faz parte do workspace ${dono.workspace.nome}, cuja pasta não foi encontrada em ${dono.workspace.caminho}.`,
        });
      }
      return { ...(await this.workspaces.abrir(dono.workspace.caminho)), focoRepo: dono.repoId };
    }
    const stack = await this.manifestos.detectarStack(pasta);
    const manifesto = await this.manifestos.garantir(dadosDe(this.banco, anterior ?? { caminho: pasta }), basename(pasta), stack);
    const agora = new Date().toISOString();

    let linha: LinhaProjeto;
    if (anterior) {
      linha = this.banco
        .update(projetos)
        .set({ nome: manifesto.nome, stack: JSON.stringify(stack), ultimaAbertura: agora })
        .where(eq(projetos.id, anterior.id))
        .returning()
        .get();
    } else {
      linha = this.banco
        .insert(projetos)
        .values({
          id: randomUUID(),
          caminho: pasta,
          nome: manifesto.nome,
          stack: JSON.stringify(stack),
          criadoEm: agora,
          ultimaAbertura: agora,
        })
        .returning()
        .get();
    }

    const projeto = paraProjeto(linha);
    const mudou = anterior && (anterior.nome !== linha.nome || anterior.stack !== linha.stack);
    this.eventos.emitir({ tipo: mudou ? 'projeto.atualizado' : 'projeto.aberto', projeto });
    return { projeto, manifesto, pastaDados: dadosDe(this.banco, linha).relativa, tipo: 'projeto', ...this.doWorkspace(linha) };
  }

  /** Workspace e repositório cuja pasta é esta (o workspace aberto mais recentemente, se houver mais de um). */
  private workspaceDaPasta(pasta: string): { workspace: LinhaProjeto; repoId: string } | undefined {
    const filhos = this.banco
      .select()
      .from(projetos)
      .where(and(eq(projetos.caminho, pasta), eq(projetos.tipo, 'repositorio')))
      .all();
    const donos = filhos.flatMap((f) => {
      const ws = f.workspaceId ? this.banco.select().from(projetos).where(eq(projetos.id, f.workspaceId)).get() : undefined;
      return ws ? [{ workspace: ws, repoId: f.repoId ?? '' }] : [];
    });
    return donos.sort((a, b) => b.workspace.ultimaAbertura.localeCompare(a.workspace.ultimaAbertura))[0];
  }

  /** Campos do detalhe de um projeto aberto sozinho que é repositório de um workspace. */
  private doWorkspace(linha: LinhaProjeto): Pick<ProjetoDetalhe, 'workspace' | 'vizinhosLeitura'> {
    const dono = this.workspaceDaPasta(linha.caminho);
    if (!dono) return {};
    return { workspace: { id: dono.workspace.id, nome: dono.workspace.nome }, vizinhosLeitura: linha.vizinhosLeitura };
  }

  /** Cria `<caminho>/<nome>` com a estrutura inicial e registra nos recentes. */
  async criar(caminho: string, nome: string): Promise<ProjetoDetalhe> {
    const pai = await pastaExistente(caminho);
    const pasta = join(pai, nome);
    try {
      await mkdir(pasta);
    } catch (erro) {
      if ((erro as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new ConflictException({ mensagem: `Já existe um item chamado "${nome}" em ${pai}.` });
      }
      throw erro;
    }
    await this.manifestos.gravar(dadosDe(this.banco, { caminho: pasta }), criarManifestoInicial(nome, {}));
    return this.abrir(pasta);
  }

  /** Remove da lista de recentes (um workspace sai com os repositórios dele). A pasta não é apagada. */
  remover(id: string): void {
    const linha = buscarProjeto(this.banco, id);
    if (linha.tipo === 'repositorio') {
      throw new BadRequestException({ mensagem: 'Este repositório faz parte de um workspace: tire-o pelo workspace.' });
    }
    const filhos = this.banco.select({ id: projetos.id }).from(projetos).where(eq(projetos.workspaceId, linha.id)).all();
    // Os repositórios saem pela chave estrangeira (cascade).
    this.banco.delete(projetos).where(eq(projetos.id, linha.id)).run();
    for (const filho of filhos) this.eventos.emitir({ tipo: 'projeto.removido', id: filho.id });
    this.eventos.emitir({ tipo: 'projeto.removido', id: linha.id });
  }

  private buscar(id: string): Projeto {
    return paraProjeto(buscarProjeto(this.banco, id));
  }
}
