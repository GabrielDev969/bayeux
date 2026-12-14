import { Inject, Injectable } from '@nestjs/common';
import { ConjuntosMcp, type McpsProjeto } from '@bayeux/core';
import { NOME_SERVIDOR } from '@bayeux/mcp-server';
import { eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../banco/banco';
import { configuracoes, projetos } from '../banco/schema';
import { buscarProjeto } from '../comum/projeto';
import { EventosService } from '../eventos/eventos.service';

const lista = (json: string | null): string[] | null =>
  json === null ? null : (JSON.parse(json) as string[]);
const CHAVE_CONJUNTOS = 'mcps.conjuntos';

/**
 * Servidores MCP por tarefa (v0.6): o projeto guarda os servidores vistos nas conversas e a lista
 * padrão; cada tarefa liga a sua. O servidor do Bayeux sempre fica ligado e não entra nas listas.
 */
@Injectable()
export class EconomiaService {
  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly eventos: EventosService,
  ) {}

  mcps(projetoId: string): McpsProjeto {
    const p = buscarProjeto(this.banco, projetoId);
    const conjuntos = this.conjuntos();
    const conjuntoPadrao = conjuntos.conjuntos.find((c) => c.id === conjuntos.padrao) ?? null;
    return { vistos: lista(p.mcpsVistos) ?? [], padrao: lista(p.mcpsPadrao), conjuntoPadrao };
  }

  /** Conjuntos salvos de servidores MCP, comuns a todos os projetos. */
  conjuntos(): ConjuntosMcp {
    const linha = this.banco
      .select()
      .from(configuracoes)
      .where(eq(configuracoes.chave, CHAVE_CONJUNTOS))
      .get();
    try {
      return ConjuntosMcp.parse(linha ? JSON.parse(linha.valor) : { conjuntos: [], padrao: null });
    } catch {
      return { conjuntos: [], padrao: null };
    }
  }

  salvarConjuntos(conjuntos: ConjuntosMcp): ConjuntosMcp {
    const limpo: ConjuntosMcp = {
      padrao: conjuntos.padrao,
      conjuntos: conjuntos.conjuntos.map((c) => ({
        ...c,
        mcps: [...new Set(c.mcps.filter((n) => n !== NOME_SERVIDOR))],
      })),
    };
    const valor = JSON.stringify(limpo);
    this.banco
      .insert(configuracoes)
      .values({ chave: CHAVE_CONJUNTOS, valor })
      .onConflictDoUpdate({ target: configuracoes.chave, set: { valor } })
      .run();
    return this.conjuntos();
  }

  mudarPadrao(projetoId: string, padrao: string[] | null): McpsProjeto {
    buscarProjeto(this.banco, projetoId);
    const limpo = padrao === null ? null : [...new Set(padrao.filter((n) => n !== NOME_SERVIDOR))];
    this.banco
      .update(projetos)
      .set({ mcpsPadrao: limpo === null ? null : JSON.stringify(limpo) })
      .where(eq(projetos.id, projetoId))
      .run();
    return this.mcps(projetoId);
  }

  /** Servidores que a sessão carregou: entram na lista do projeto (para os seletores). */
  registrarVistos(projetoId: string, servidores: string[]): void {
    const atual = this.mcps(projetoId).vistos;
    const novos = servidores.filter((s) => s !== NOME_SERVIDOR && !atual.includes(s));
    if (!novos.length) return;
    const vistos = [...atual, ...novos].sort((a, b) => a.localeCompare(b));
    this.banco
      .update(projetos)
      .set({ mcpsVistos: JSON.stringify(vistos) })
      .where(eq(projetos.id, projetoId))
      .run();
  }

  /** Ligados na tarefa: a escolha dela, senão o padrão do projeto, senão o conjunto padrão, senão todos. */
  ligados(projetoId: string, daTarefa: string[] | null): string[] | null {
    const m = this.mcps(projetoId);
    return daTarefa ?? m.padrao ?? m.conjuntoPadrao?.mcps ?? null;
  }

  /** Os vistos no projeto que a tarefa não liga (vão desligados na sessão). Servidor novo fica ligado. */
  desligados(projetoId: string, daTarefa: string[] | null): string[] {
    const ligados = this.ligados(projetoId, daTarefa);
    if (ligados === null) return [];
    return this.mcps(projetoId).vistos.filter((s) => !ligados.includes(s));
  }
}
