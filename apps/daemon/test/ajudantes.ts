import type { INestApplication } from '@nestjs/common';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarApp } from '../src/app';
import { gerarToken } from '../src/auth/token';

export interface Ambiente {
  app: INestApplication;
  token: string;
  dirBase: string;
  /** Pasta temporária para criar projetos de teste. */
  dirProjetos: string;
  auth: { Authorization: string };
  fechar: () => Promise<void>;
}

/** App do daemon com `BAYEUX_HOME` e pastas temporárias (nunca toca o `~/.bayeux` real). */
export async function criarAmbiente(opcoes: { escutar?: boolean } = {}): Promise<Ambiente> {
  const raiz = await mkdtemp(join(tmpdir(), 'bayeux-teste-'));
  const dirBase = join(raiz, 'home');
  const dirProjetos = join(raiz, 'projetos');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(dirBase, { recursive: true });
  await mkdir(dirProjetos, { recursive: true });

  const token = gerarToken();
  const app = await criarApp({ dirBase, token, origens: ['app://bayeux'], logger: false });
  if (opcoes.escutar) await app.listen(0, '127.0.0.1');

  return {
    app,
    token,
    dirBase,
    dirProjetos,
    auth: { Authorization: `Bearer ${token}` },
    fechar: async () => {
      await app.close();
      await rm(raiz, { recursive: true, force: true });
    },
  };
}
