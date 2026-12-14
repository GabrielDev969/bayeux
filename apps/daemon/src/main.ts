import type { INestApplication } from '@nestjs/common';
import type { ConexaoDaemon } from '@bayeux/core';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { criarApp } from './app';
import { gerarToken } from './auth/token';
import { ORIGENS_PADRAO, VERSAO, resolverBayeuxHome } from './config';

export interface DaemonEmExecucao {
  app: INestApplication;
  conexao: ConexaoDaemon;
  arquivoConexao: string;
  parar: () => Promise<void>;
}

/**
 * Inicia o daemon: escuta só em 127.0.0.1 numa porta livre, gera um token aleatório e grava
 * porta + token em `<BAYEUX_HOME>/daemon.json` com permissão só para o usuário.
 */
export async function iniciarDaemon(env: NodeJS.ProcessEnv = process.env): Promise<DaemonEmExecucao> {
  const dirBase = resolverBayeuxHome(env);
  await mkdir(dirBase, { recursive: true, mode: 0o700 });

  const token = gerarToken();
  const origensExtras = (env.BAYEUX_ORIGENS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
  const app = await criarApp({
    dirBase,
    token,
    origens: [...ORIGENS_PADRAO, ...origensExtras],
    permitirRedeLocal: env.BAYEUX_DOCS_REDE_LOCAL === '1',
  });
  await app.listen(0, '127.0.0.1');

  const endereco = (app.getHttpServer() as { address(): AddressInfo }).address();
  const conexao: ConexaoDaemon = { porta: endereco.port, token, pid: process.pid, versao: VERSAO };
  const arquivoConexao = join(dirBase, 'daemon.json');
  const temporario = `${arquivoConexao}.${process.pid}.tmp`;
  await writeFile(temporario, JSON.stringify(conexao, null, 2), { mode: 0o600 });
  await chmod(temporario, 0o600);
  await rename(temporario, arquivoConexao);

  let parado = false;
  const parar = async (): Promise<void> => {
    if (parado) return;
    parado = true;
    try {
      const atual = JSON.parse(await readFile(arquivoConexao, 'utf8')) as ConexaoDaemon;
      if (atual.pid === process.pid) await rm(arquivoConexao, { force: true });
    } catch {
      // arquivo já removido
    }
    await app.close();
  };

  return { app, conexao, arquivoConexao, parar };
}

/** Encerra o daemon se o processo pai (o app desktop) deixar de existir. */
function vigiarProcessoPai(pidPai: number, aoSumir: () => void): void {
  const timer = setInterval(() => {
    try {
      process.kill(pidPai, 0);
    } catch {
      clearInterval(timer);
      aoSumir();
    }
  }, 2000);
  timer.unref();
}

async function principal(): Promise<void> {
  const daemon = await iniciarDaemon();
  console.log(`[bayeux-daemon] pronto em http://127.0.0.1:${daemon.conexao.porta} (v${VERSAO})`);

  const encerrar = (): void => {
    daemon.parar().finally(() => process.exit(0));
  };
  process.on('SIGTERM', encerrar);
  process.on('SIGINT', encerrar);

  const pidPai = Number(process.env.BAYEUX_PID_PAI);
  if (Number.isInteger(pidPai) && pidPai > 0) vigiarProcessoPai(pidPai, encerrar);
}

// `require` não existe quando o arquivo é importado como ESM (testes).
if (typeof require !== 'undefined' && require.main === module) {
  principal().catch((erro: unknown) => {
    console.error('[bayeux-daemon] falha ao iniciar', erro);
    process.exit(1);
  });
}
