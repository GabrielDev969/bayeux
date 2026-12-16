import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

/** O que o `gh` de uma sessão pode ler (v0.15). */
export interface PermitidosGh {
  /** Repositórios (`dono/nome`) que a sessão lê: os da tarefa e os das issues dela. */
  repos: string[];
  /** Pastas de onde o `gh` pode ser chamado (o `cwd` do agente precisa estar numa delas). */
  pastas: string[];
  /** Repositório de cada pasta, segundo o banco: o que vale quando o comando não cita repositório. */
  repoPorPasta?: Record<string, string>;
}

export interface SessaoGh {
  sessaoId: string;
  repos: string[];
  pastas: string[];
  repoPorPasta: Record<string, string>;
}

/** Caminho real (links resolvidos), para comparar com o `cwd` que o processo do agente informa. */
export function caminhoReal(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

/**
 * Tokens do `gh` só de leitura, um por sessão do agente (v0.15). Valem só na rota `POST /agente/gh` (o `TokenGuard`
 * não os aceita em outra rota) e só durante uma vez do agente: o fim da vez, a interrupção e o encerramento revogam, e a
 * vez seguinte `renova` (token novo, mesmas permissões).
 */
@Injectable()
export class GhSessoesService {
  private readonly porToken = new Map<string, SessaoGh>();
  private readonly porSessao = new Map<string, string>();
  /** Permissões de cada sessão registrada, guardadas depois da revogação para a `renovar`. */
  private readonly permissoes = new Map<string, Omit<SessaoGh, 'sessaoId'>>();

  /** Registra (ou renova) a sessão e devolve o token novo; o anterior deixa de valer. */
  registrar(sessaoId: string, permitidos: PermitidosGh): string {
    const repoPorPasta: Record<string, string> = {};
    for (const [pasta, repo] of Object.entries(permitidos.repoPorPasta ?? {})) repoPorPasta[caminhoReal(pasta)] = repo;
    this.permissoes.set(sessaoId, {
      repos: [...new Set(permitidos.repos)],
      pastas: [...new Set(permitidos.pastas.map(caminhoReal))],
      repoPorPasta,
    });
    return this.renovar(sessaoId)!;
  }

  /** Token novo para uma sessão já registrada (o anterior deixa de valer); `null` se ela nunca foi registrada. */
  renovar(sessaoId: string): string | null {
    const permissoes = this.permissoes.get(sessaoId);
    if (!permissoes) return null;
    this.revogar(sessaoId);
    const token = randomBytes(32).toString('base64url');
    this.porToken.set(token, { sessaoId, ...permissoes });
    this.porSessao.set(sessaoId, token);
    return token;
  }

  revogar(sessaoId: string): void {
    const token = this.porSessao.get(sessaoId);
    if (token) this.porToken.delete(token);
    this.porSessao.delete(sessaoId);
  }

  /** A sessão tem um token valendo? */
  ativo(sessaoId: string): boolean {
    return this.porSessao.has(sessaoId);
  }

  conferir(token: string | undefined | null): SessaoGh | null {
    if (!token) return null;
    return this.porToken.get(token) ?? null;
  }
}
