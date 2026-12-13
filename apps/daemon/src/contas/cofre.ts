import { Logger } from '@nestjs/common';

export const COFRE = Symbol('COFRE');

/**
 * Cofre do sistema operacional para as chaves de API (Keychain no macOS, Credential Manager no
 * Windows, Secret Service no Linux). Só o daemon lê, e só para passar a chave à sessão da conta.
 */
export interface Cofre {
  guardar(contaId: string, segredo: string): Promise<void>;
  ler(contaId: string): Promise<string | null>;
  apagar(contaId: string): Promise<void>;
}

const SERVICO = 'Bayeux';

export class CofreDoSistema implements Cofre {
  private readonly logger = new Logger('Cofre');

  private async entrada(contaId: string) {
    const { AsyncEntry } = await import('@napi-rs/keyring');
    return new AsyncEntry(SERVICO, `conta:${contaId}`);
  }

  async guardar(contaId: string, segredo: string): Promise<void> {
    await (await this.entrada(contaId)).setPassword(segredo);
  }

  async ler(contaId: string): Promise<string | null> {
    try {
      return (await (await this.entrada(contaId)).getPassword()) ?? null;
    } catch (erro) {
      this.logger.warn(`Não foi possível ler a chave da conta no cofre: ${(erro as Error).message}`);
      return null;
    }
  }

  async apagar(contaId: string): Promise<void> {
    try {
      await (await this.entrada(contaId)).deleteCredential();
    } catch {
      // já não estava no cofre
    }
  }
}

/** Cofre em memória: testes e e2e (`BAYEUX_COFRE=memoria`), sem tocar no cofre real. */
export class CofreEmMemoria implements Cofre {
  readonly itens = new Map<string, string>();
  guardar(contaId: string, segredo: string): Promise<void> {
    this.itens.set(contaId, segredo);
    return Promise.resolve();
  }
  ler(contaId: string): Promise<string | null> {
    return Promise.resolve(this.itens.get(contaId) ?? null);
  }
  apagar(contaId: string): Promise<void> {
    this.itens.delete(contaId);
    return Promise.resolve();
  }
}

export function criarCofre(env: NodeJS.ProcessEnv = process.env): Cofre {
  return env.BAYEUX_COFRE === 'memoria' ? new CofreEmMemoria() : new CofreDoSistema();
}
