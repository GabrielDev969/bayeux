import { Inject, Injectable } from '@nestjs/common';
import type { McpsProjeto } from '@bayeux/core';
import { NOME_SERVIDOR } from '@bayeux/mcp-server';
import { eq } from 'drizzle-orm';
import { BANCO, type Banco } from '../banco/banco';
import { projetos } from '../banco/schema';
import { buscarProjeto } from '../comum/projeto';
import { EventosService } from '../eventos/eventos.service';

const lista = (json: string | null): string[] | null => (json === null ? null : (JSON.parse(json) as string[]));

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
    return { vistos: lista(p.mcpsVistos) ?? [], padrao: lista(p.mcpsPadrao) };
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
    this.banco.update(projetos).set({ mcpsVistos: JSON.stringify(vistos) }).where(eq(projetos.id, projetoId)).run();
  }

  /** Ligados na tarefa: a escolha dela, senão o padrão do projeto, senão todos. */
  ligados(projetoId: string, daTarefa: string[] | null): string[] | null {
    return daTarefa ?? this.mcps(projetoId).padrao;
  }

  /** Os vistos no projeto que a tarefa não liga (vão desligados na sessão). Servidor novo fica ligado. */
  desligados(projetoId: string, daTarefa: string[] | null): string[] {
    const ligados = this.ligados(projetoId, daTarefa);
    if (ligados === null) return [];
    return this.mcps(projetoId).vistos.filter((s) => !ligados.includes(s));
  }
}
