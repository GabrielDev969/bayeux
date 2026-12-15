import { Inject, Injectable } from '@nestjs/common';
import { codigoDaTarefa, MudancaStatus, ROTULO_STATUS_TAREFA, type Orquestracao, type StatusTarefa } from '@bayeux/core';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { OrquestradorService } from '../agentes/orquestrador.service';
import { SessoesService } from '../agentes/sessoes.service';
import { BANCO, type Banco } from '../banco/banco';
import { projetos, tarefas } from '../banco/schema';
import { UsoService } from '../uso/uso.service';
import { perguntaPorExtenso } from './avisos';

/** Teto do resumo (caracteres): cabe com folga numa chamada e mantém o custo baixo. */
export const MAX_RESUMO = 14_000;
/** Teto do detalhe das tarefas citadas, que vai além do resumo. */
const MAX_DETALHE = 6_000;
const MAX_DETALHES = 3;
/** Tarefas por grupo; o resto vira "e mais N". */
const MAX_POR_GRUPO = 12;
const JANELA_HISTORICO_MS = 24 * 60 * 60_000;

/** Ordem dos grupos: o que espera o usuário primeiro. */
const GRUPOS: { titulo: string; status: StatusTarefa[] }[] = [
  { titulo: 'Esperando você', status: ['aguardando', 'para-revisar'] },
  { titulo: 'Falhou', status: ['falhou'] },
  { titulo: 'Em andamento', status: ['estudando', 'trabalhando', 'revisando', 'testando'] },
  { titulo: 'Bloqueado', status: ['bloqueado'] },
  { titulo: 'A fazer (na fila, ainda não iniciada ou parada)', status: ['na-fila'] },
];

type LinhaTarefa = typeof tarefas.$inferSelect;

/**
 * Resumo de todos os projetos que vai em cada mensagem do Bay (D-019): tarefas por situação, equipes em
 * andamento, o que mudou nas últimas 24 h e os limites das contas. Cada item leva o id do projeto e o
 * código da tarefa, que o Bay usa nas ações.
 */
@Injectable()
export class BayContextoService {
  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly orquestrador: OrquestradorService,
    private readonly uso: UsoService,
    private readonly sessoes: SessoesService,
  ) {}

  /**
   * Detalhe das tarefas citadas na conversa (T-xxx), sob demanda: o pedido, o histórico, as últimas falas do
   * agente e o que ele pergunta. Com o mesmo código em vários projetos, vem de todos (até 3 tarefas).
   */
  detalhar(codigos: string[]): string {
    const numeros = [...new Set(codigos)].map((c) => Number(c.slice(2))).filter((n) => Number.isInteger(n) && n > 0);
    if (!numeros.length) return '';
    const nomes = new Map(this.banco.select().from(projetos).all().map((p) => [p.id, p.nome]));
    const achadas = numeros.flatMap((n) => this.banco.select().from(tarefas).where(eq(tarefas.numero, n)).all()).slice(0, MAX_DETALHES);
    const blocos = achadas.map((t) => this.detalheDe(t, nomes.get(t.projetoId) ?? t.projetoId));
    const texto = blocos.join('\n\n');
    return texto.length > MAX_DETALHE ? `${texto.slice(0, MAX_DETALHE)}\n[detalhe cortado]` : texto;
  }

  private detalheDe(t: LinhaTarefa, nomeProjeto: string): string {
    const codigo = codigoDaTarefa(t.numero);
    const linhas = [
      `### ${codigo} "${t.titulo}" do projeto ${nomeProjeto} (projeto: ${t.projetoId})`,
      `Status: ${ROTULO_STATUS_TAREFA[t.status as StatusTarefa] ?? t.status} · tipo ${t.tipo} · complexidade ${t.complexidade}`,
      `Pedido (trecho):\n${t.prompt.slice(0, 1500)}${t.prompt.length > 1500 ? '\n[...]' : ''}`,
    ];
    const hist = z.array(MudancaStatus).safeParse(JSON.parse(t.historico ?? '[]'));
    if (hist.success && hist.data.length) {
      linhas.push(`Histórico: ${hist.data.slice(-8).map((h) => `${dataHora(new Date(h.em))} ${ROTULO_STATUS_TAREFA[h.para] ?? h.para}${h.motivo ? ` (${h.motivo.slice(0, 120)})` : ''}`).join('; ')}`);
    }
    try {
      const d = this.sessoes.obter(t.projetoId, t.id);
      const falas = d.mensagens
        .map((m) => m.conteudo)
        .filter((c): c is Extract<typeof c, { papel: 'agente' }> => c.papel === 'agente' && !!c.texto.trim())
        .slice(-3)
        .map((c) => `- ${c.texto.replace(/\s+/g, ' ').slice(0, 400)}`);
      if (falas.length) linhas.push(`Últimas falas do agente:\n${falas.join('\n')}`);
      const pendentes = d.perguntas.filter((p) => p.estado === 'pendente').map((p) => `- ${perguntaPorExtenso(p.conteudo)}`);
      if (pendentes.length) linhas.push(`O agente está esperando o usuário (pergunta pendente, responda com responder_pergunta):\n${pendentes.join('\n')}`);
    } catch {
      linhas.push('Ainda sem conversa com agente.');
    }
    return linhas.join('\n');
  }

  montar(agora = new Date()): string {
    const partes: string[] = [`Agora: ${dataHora(agora)} (${agora.toLocaleDateString('pt-BR', { weekday: 'long' })})`];
    const todos = this.banco.select().from(projetos).orderBy(asc(projetos.nome)).all();
    // Repositórios de um workspace entram dentro dele: as tarefas são do workspace.
    const lista = todos.filter((p) => p.tipo !== 'repositorio');
    if (!lista.length) partes.push('', 'Nenhum projeto aberto no Bayeux ainda.');
    for (const p of lista) {
      const filhos = todos
        .filter((f) => f.tipo === 'repositorio' && f.workspaceId === p.id)
        .sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0))
        .map((f) => `${f.repoId ?? f.nome}${f.papel ? ` (${f.papel})` : ''}`);
      partes.push('', this.projeto(p.id, p.nome, agora, p.tipo === 'workspace' ? filhos : null));
    }
    partes.push('', this.contas());
    const texto = partes.join('\n');
    return texto.length > MAX_RESUMO ? `${texto.slice(0, MAX_RESUMO)}\n[resumo cortado: projetos demais]` : texto;
  }

  private projeto(id: string, nome: string, agora: Date, repositorios: string[] | null = null): string {
    const linhas = [
      repositorios
        ? `## Workspace ${nome} (projeto: ${id}) · repositórios: ${repositorios.join(', ') || 'nenhum ainda'}`
        : `## Projeto ${nome} (projeto: ${id})`,
    ];
    const doProjeto = this.banco.select().from(tarefas).where(eq(tarefas.projetoId, id)).orderBy(asc(tarefas.numero)).all();
    if (!doProjeto.length) {
      linhas.push('Sem tarefas.');
      return linhas.join('\n');
    }
    const orqs = new Map(this.orquestrador.listar(id).map((o) => [o.tarefaId, o]));
    for (const g of GRUPOS) {
      const doGrupo = doProjeto.filter((t) => g.status.includes(t.status as StatusTarefa));
      if (!doGrupo.length) continue;
      linhas.push(`${g.titulo}:`);
      for (const t of doGrupo.slice(0, MAX_POR_GRUPO)) linhas.push(`- ${this.linhaTarefa(t, orqs.has(t.id) ? this.orquestracao(id, t.id) : null)}`);
      if (doGrupo.length > MAX_POR_GRUPO) linhas.push(`- e mais ${doGrupo.length - MAX_POR_GRUPO}`);
    }
    const prontas = doProjeto.filter((t) => t.status === 'pronto').length;
    if (prontas) linhas.push(`Prontas: ${prontas}`);

    const recentes = this.historico(doProjeto, agora);
    if (recentes.length) linhas.push('Últimas 24 h:', ...recentes.slice(-15).map((r) => `- ${r}`));
    return linhas.join('\n');
  }

  private orquestracao(projetoId: string, tarefaId: string): Orquestracao | null {
    try {
      return this.orquestrador.obter(projetoId, tarefaId);
    } catch {
      return null;
    }
  }

  private linhaTarefa(t: LinhaTarefa, o: Orquestracao | null): string {
    const partes = [`${codigoDaTarefa(t.numero)} "${t.titulo}"`, ROTULO_STATUS_TAREFA[t.status as StatusTarefa] ?? t.status, t.tipo, t.complexidade];
    if (t.urgente) partes.push('urgente');
    if (o && !['concluida', 'assumida'].includes(o.estado)) {
      partes.push(`equipe ${o.equipe.nome}: ${o.estado}${o.nomeEtapa ? `, etapa ${o.nomeEtapa}` : ''}${o.agente ? ` (${o.agente})` : ''}`);
      if (o.retornos) partes.push(`${o.retornos} retorno(s)`);
      partes.push(`US$ ${o.custoUsd.toFixed(2)}${o.equipe.orcamentoPorTarefaUsd ? ` de ${o.equipe.orcamentoPorTarefaUsd.toFixed(2)}` : ''}`);
      if (o.aviso) partes.push(`aviso: ${o.aviso.slice(0, 200)}`);
    } else if (t.equipe) partes.push(`equipe ${t.equipe}`);
    return partes.join(' · ');
  }

  private historico(lista: LinhaTarefa[], agora: Date): string[] {
    const desde = agora.getTime() - JANELA_HISTORICO_MS;
    const eventos: { em: string; texto: string }[] = [];
    for (const t of lista) {
      const historico = z.array(MudancaStatus).safeParse(JSON.parse(t.historico));
      if (!historico.success) continue;
      for (const m of historico.data) {
        if (Date.parse(m.em) < desde) continue;
        const de = m.de ? ROTULO_STATUS_TAREFA[m.de] : 'criada';
        const motivo = m.motivo ? ` (${m.motivo.slice(0, 120)})` : '';
        eventos.push({ em: m.em, texto: `${hora(m.em)} ${codigoDaTarefa(t.numero)}: ${de} → ${ROTULO_STATUS_TAREFA[m.para]}${motivo}` });
      }
    }
    return eventos.sort((a, b) => a.em.localeCompare(b.em)).map((e) => e.texto);
  }

  private contas(): string {
    const { contas } = this.uso.limites();
    if (!contas.length) return '## Contas\nNenhuma conta cadastrada.';
    const linhas = ['## Contas'];
    for (const c of contas) {
      const janelas = c.janelas.map((j) => `${j.janela} ${Math.round(j.utilizacao * 100)}%${j.renovaEm ? ` (renova ${dataHora(new Date(j.renovaEm))})` : ''}`);
      const limites = c.temLimites ? (janelas.length ? janelas.join(', ') : 'limites ainda não lidos') : 'chave de API, sem limites';
      linhas.push(`- ${c.nome}: ${limites} · gasto 5 h US$ ${c.custo5h.toFixed(2)}, 7 dias US$ ${c.custo7d.toFixed(2)}`);
    }
    return linhas.join('\n');
  }
}

function hora(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function dataHora(d: Date): string {
  return `${d.toLocaleDateString('pt-BR')} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}
