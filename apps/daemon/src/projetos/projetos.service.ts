import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Stack, criarManifestoInicial, type Projeto, type ProjetoDetalhe } from '@bayeux/core';
import { desc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { mkdir, realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { BANCO, type Banco } from '../banco/banco';
import { projetos } from '../banco/schema';
import { ContasService } from '../contas/contas.service';
import { EventosService } from '../eventos/eventos.service';
import { ManifestoService } from './manifesto.service';

type LinhaProjeto = typeof projetos.$inferSelect;

function paraProjeto(linha: LinhaProjeto): Projeto {
  const stack = Stack.safeParse(JSON.parse(linha.stack));
  return {
    id: linha.id,
    caminho: linha.caminho,
    nome: linha.nome,
    stack: stack.success ? stack.data : {},
    criadoEm: linha.criadoEm,
    ultimaAbertura: linha.ultimaAbertura,
    contaId: linha.contaId ?? null,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class ProjetosService {
  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly manifestos: ManifestoService,
    private readonly eventos: EventosService,
    private readonly contas: ContasService,
  ) {}

  /** Recentes; com `contaId`, só os projetos que rodam nessa conta (a do projeto ou a padrão geral). */
  listar(contaId?: string): Projeto[] {
    const lista = this.banco.select().from(projetos).orderBy(desc(projetos.ultimaAbertura)).all().map(paraProjeto);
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
    const projeto = this.buscar(id);
    return { projeto, manifesto: await this.manifestos.lerSeValido(projeto.caminho) };
  }

  /** Abre uma pasta existente: cria `.bayeux/bayeux.json` se faltar e registra nos recentes. */
  async abrir(caminho: string): Promise<ProjetoDetalhe> {
    const pasta = await this.pastaExistente(caminho);
    const stack = await this.manifestos.detectarStack(pasta);
    const manifesto = await this.manifestos.garantir(pasta, stack);
    const agora = new Date().toISOString();

    const anterior = this.banco.select().from(projetos).where(eq(projetos.caminho, pasta)).get();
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
    return { projeto, manifesto };
  }

  /** Cria `<caminho>/<nome>` com a estrutura inicial e registra nos recentes. */
  async criar(caminho: string, nome: string): Promise<ProjetoDetalhe> {
    const pai = await this.pastaExistente(caminho);
    const pasta = join(pai, nome);
    try {
      await mkdir(pasta);
    } catch (erro) {
      if ((erro as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new ConflictException({ mensagem: `Já existe um item chamado "${nome}" em ${pai}.` });
      }
      throw erro;
    }
    await this.manifestos.gravar(pasta, criarManifestoInicial(nome, {}));
    return this.abrir(pasta);
  }

  /** Remove da lista de recentes. A pasta do projeto não é apagada. */
  remover(id: string): void {
    const projeto = this.buscar(id);
    this.banco.delete(projetos).where(eq(projetos.id, projeto.id)).run();
    this.eventos.emitir({ tipo: 'projeto.removido', id: projeto.id });
  }

  private buscar(id: string): Projeto {
    const linha = UUID.test(id) ? this.banco.select().from(projetos).where(eq(projetos.id, id)).get() : undefined;
    if (!linha) throw new NotFoundException({ mensagem: 'Projeto não encontrado.' });
    return paraProjeto(linha);
  }

  /** Resolve o caminho real da pasta; 404 se não existe, 400 se não é pasta. */
  private async pastaExistente(caminho: string): Promise<string> {
    let real: string;
    try {
      real = await realpath(resolve(caminho));
    } catch (erro) {
      if ((erro as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundException({ mensagem: `A pasta ${caminho} não existe.` });
      }
      throw erro;
    }
    if (!(await stat(real)).isDirectory()) {
      throw new BadRequestException({ mensagem: `${caminho} não é uma pasta.` });
    }
    return real;
  }
}
