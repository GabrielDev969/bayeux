import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  Conta,
  EstadoConta,
  ID_CONTA_PADRAO,
  resolverConta,
  TipoConta,
  type AtualizarConta,
  type CriarConta,
  type ListaContas,
} from '@bayeux/core';
import { ambienteDaConta, sairDoLogin, verificarLogin, type AmbienteConta, type StatusLogin } from '@bayeux/providers';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { BANCO, type Banco } from '../banco/banco';
import { configuracoes, contas, projetos, sessoes, tarefas } from '../banco/schema';
import { UUID } from '../comum/projeto';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { EventosService } from '../eventos/eventos.service';
import { COFRE, type Cofre } from './cofre';

type LinhaConta = typeof contas.$inferSelect;

/** Chave da conta padrão geral na tabela de configurações (fora do schema `Configuracoes`). */
const CHAVE_PADRAO = 'contaPadrao';

function paraConta(l: LinhaConta): Conta {
  return Conta.parse({
    id: l.id,
    nome: l.nome,
    tipo: TipoConta.parse(l.tipo),
    estado: EstadoConta.catch('nao-verificada').parse(l.estado),
    email: l.email,
    plano: l.plano,
    organizacao: l.organizacao,
    finalChave: l.finalChave,
    verificadaEm: l.verificadaEm,
    criadaEm: l.criadaEm,
  });
}

/** Conta resolvida para uma sessão: o id gravado na conversa e as variáveis do processo. */
export interface ContaDaSessao {
  contaId: string;
  ambiente: AmbienteConta;
}

/**
 * Contas de IA (especificação, "Contas conectadas"; D-010). Cada conta de assinatura é um perfil do
 * Claude Code em `<base>/contas/<id>/claude`; o login padrão da máquina é uma conta sem perfil.
 * O Bayeux nunca lê a credencial do Claude Code; a chave de API vive no cofre do sistema.
 */
@Injectable()
export class ContasService {
  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
    @Inject(COFRE) private readonly cofre: Cofre,
    private readonly eventos: EventosService,
  ) {}

  listar(): ListaContas {
    const lista = this.banco.select().from(contas).orderBy(asc(contas.criadaEm)).all().map(paraConta);
    return { contas: lista, padrao: this.padrao() };
  }

  obter(id: string): Conta {
    return paraConta(this.linha(id));
  }

  existe(id: string): boolean {
    return UUID.test(id) && !!this.banco.select({ id: contas.id }).from(contas).where(eq(contas.id, id)).get();
  }

  /** Conta padrão geral (a do login da máquina até o usuário escolher outra). */
  padrao(): string {
    const linha = this.banco.select().from(configuracoes).where(eq(configuracoes.chave, CHAVE_PADRAO)).get();
    try {
      const id = linha ? (JSON.parse(linha.valor) as unknown) : null;
      if (typeof id === 'string' && this.existe(id)) return id;
    } catch {
      // valor corrompido: volta ao login padrão
    }
    return ID_CONTA_PADRAO;
  }

  async criar(dados: CriarConta): Promise<Conta> {
    const id = randomUUID();
    await mkdir(this.perfil(id), { recursive: true, mode: 0o700 });
    if (dados.tipo === 'anthropic-api') await this.cofre.guardar(id, dados.chave);
    this.banco
      .insert(contas)
      .values({
        id,
        nome: dados.nome,
        tipo: dados.tipo,
        pasta: id,
        estado: dados.tipo === 'anthropic-api' ? 'conectada' : 'desconectada',
        finalChave: dados.tipo === 'anthropic-api' ? dados.chave.slice(-4) : null,
        criadaEm: new Date().toISOString(),
      })
      .run();
    this.avisar();
    return this.obter(id);
  }

  atualizar(id: string, dados: AtualizarConta): Conta {
    this.linha(id);
    if (dados.nome) this.banco.update(contas).set({ nome: dados.nome }).where(eq(contas.id, id)).run();
    if (dados.padrao) {
      const valor = JSON.stringify(id);
      this.banco
        .insert(configuracoes)
        .values({ chave: CHAVE_PADRAO, valor })
        .onConflictDoUpdate({ target: configuracoes.chave, set: { valor } })
        .run();
    }
    this.avisar();
    return this.obter(id);
  }

  async trocarChave(id: string, chave: string): Promise<Conta> {
    const linha = this.linha(id);
    if (linha.tipo !== 'anthropic-api') throw new BadRequestException({ mensagem: 'Só a conta de API tem chave.' });
    await this.cofre.guardar(id, chave);
    this.banco.update(contas).set({ finalChave: chave.slice(-4), estado: 'conectada' }).where(eq(contas.id, id)).run();
    this.avisar();
    return this.obter(id);
  }

  /** Confere o login com o próprio Claude Code (`auth status`), sem chamar o modelo. */
  async verificar(id: string): Promise<Conta> {
    const linha = this.linha(id);
    let estado: EstadoConta;
    let status: StatusLogin | null = null;
    if (linha.tipo === 'anthropic-api') {
      estado = (await this.cofre.ler(id)) ? 'conectada' : 'desconectada';
    } else {
      try {
        status = await verificarLogin(this.ambienteBase(linha));
        estado = status.logado ? 'conectada' : 'desconectada';
      } catch {
        estado = 'nao-verificada';
      }
    }
    this.banco
      .update(contas)
      .set({
        estado,
        verificadaEm: new Date().toISOString(),
        ...(status ? { email: status.email, plano: status.plano, organizacao: status.organizacao } : {}),
      })
      .where(eq(contas.id, id))
      .run();
    this.avisar();
    return this.obter(id);
  }

  /**
   * Desconecta e remove: sai do login no perfil, apaga a pasta e a chave. Recusa a conta do login
   * padrão e a que ainda é de algum projeto (troque a conta do projeto antes).
   */
  async remover(id: string): Promise<void> {
    const linha = this.linha(id);
    if (linha.tipo === 'claude-padrao') {
      throw new BadRequestException({ mensagem: 'O login do Claude Code da máquina não sai do Bayeux; ele é gerenciado pelo próprio Claude Code.' });
    }
    const usados = this.banco.select({ nome: projetos.nome }).from(projetos).where(eq(projetos.contaId, id)).all();
    if (usados.length) {
      throw new ConflictException({
        mensagem: `A conta ainda é usada por: ${usados.map((p) => p.nome).join(', ')}. Troque a conta desses projetos antes.`,
      });
    }
    const trabalhando = this.banco
      .select({ id: sessoes.id })
      .from(sessoes)
      .where(and(eq(sessoes.contaId, id), inArray(sessoes.estado, ['rodando', 'aguardando'])))
      .get();
    if (trabalhando) {
      throw new ConflictException({ mensagem: 'Há um agente trabalhando com esta conta. Interrompa-o antes de remover a conta.' });
    }
    // As conversas antigas continuam no app, marcadas com a conta removida (não dá para retomá-las).
    if (linha.tipo === 'claude-assinatura') {
      try {
        await sairDoLogin(this.ambienteBase(linha));
      } catch {
        // sem login ou Claude Code indisponível: a pasta é apagada de qualquer jeito
      }
    }
    await this.cofre.apagar(id);
    this.banco.transaction((tx) => {
      tx.update(tarefas).set({ contaId: null }).where(eq(tarefas.contaId, id)).run();
      tx.delete(contas).where(eq(contas.id, id)).run();
      if (this.padraoGravado() === id) tx.delete(configuracoes).where(eq(configuracoes.chave, CHAVE_PADRAO)).run();
    });
    await rm(join(this.opcoes.dirBase, 'contas', linha.pasta ?? id), { recursive: true, force: true });
    this.avisar();
  }

  /** Conta de uma sessão nova: a escolhida no painel, senão a da tarefa, do projeto ou a padrão. */
  resolver(escolhida: string | null | undefined, tarefa: string | null, projeto: string | null): string {
    return resolverConta(escolhida ?? tarefa, projeto, this.padrao(), (id) => this.existe(id));
  }

  /** Variáveis do processo da sessão (lê a chave do cofre na hora, na conta de API). */
  async ambiente(contaId: string): Promise<AmbienteConta> {
    const linha = this.banco.select().from(contas).where(eq(contas.id, contaId)).get();
    if (!linha) throw new ConflictException({ mensagem: 'A conta desta conversa foi removida. Inicie outra conversa.' });
    if (linha.tipo !== 'anthropic-api') return this.ambienteBase(linha);
    const chave = await this.cofre.ler(contaId);
    if (!chave) throw new ConflictException({ mensagem: `A chave da conta ${linha.nome} não está no cofre. Informe a chave de novo.` });
    return ambienteDaConta({ tipo: 'anthropic-api', perfil: this.perfil(linha.pasta ?? linha.id), chave });
  }

  /** Ambiente para o login no terminal (só contas de assinatura). */
  ambienteDoLogin(id: string): AmbienteConta {
    const linha = this.linha(id);
    if (linha.tipo !== 'claude-assinatura') {
      throw new BadRequestException({ mensagem: 'O login pelo terminal é só para contas de assinatura do Claude.' });
    }
    return this.ambienteBase(linha);
  }

  /**
   * Pasta da conta em `<base>/contas/` e o perfil do Claude Code dela (v0.7, biblioteca por conta).
   * `null` na conta do login padrão: ela não tem pasta, e o Bayeux não escreve no `~/.claude`.
   */
  pastasDaConta(id: string): { pasta: string; perfil: string } | null {
    const linha = this.linha(id);
    if (linha.tipo === 'claude-padrao') return null;
    const pasta = join(this.opcoes.dirBase, 'contas', linha.pasta ?? linha.id);
    return { pasta, perfil: join(pasta, 'claude') };
  }

  avisar(): void {
    this.eventos.emitir({ tipo: 'contas.atualizadas', lista: this.listar() });
  }

  private ambienteBase(linha: LinhaConta): AmbienteConta {
    if (linha.tipo === 'claude-padrao') return {};
    return ambienteDaConta({ tipo: 'claude-assinatura', perfil: this.perfil(linha.pasta ?? linha.id) });
  }

  private perfil(pasta: string): string {
    return join(this.opcoes.dirBase, 'contas', pasta, 'claude');
  }

  private padraoGravado(): string | null {
    const linha = this.banco.select().from(configuracoes).where(eq(configuracoes.chave, CHAVE_PADRAO)).get();
    try {
      return linha ? (JSON.parse(linha.valor) as string) : null;
    } catch {
      return null;
    }
  }

  private linha(id: string): LinhaConta {
    const linha = UUID.test(id) ? this.banco.select().from(contas).where(eq(contas.id, id)).get() : undefined;
    if (!linha) throw new NotFoundException({ mensagem: 'Conta não encontrada.' });
    return linha;
  }
}
