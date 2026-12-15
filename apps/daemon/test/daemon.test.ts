import { ConexaoDaemon } from '@bayeux/core';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { iniciarDaemon, type DaemonEmExecucao } from '../src/main';

let daemon: DaemonEmExecucao | undefined;
let raiz: string | undefined;

afterEach(async () => {
  await daemon?.parar();
  if (raiz) await rm(raiz, { recursive: true, force: true });
  daemon = undefined;
  raiz = undefined;
});

describe('iniciarDaemon', () => {
  it('escuta só em 127.0.0.1 e grava daemon.json com permissão só do usuário', async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-daemon-'));
    daemon = await iniciarDaemon({ BAYEUX_HOME: raiz });

    const endereco = daemon.app.getHttpServer().address();
    expect(endereco.address).toBe('127.0.0.1');

    const arquivo = join(raiz, 'daemon.json');
    expect((await stat(arquivo)).mode & 0o777).toBe(0o600);
    expect((await stat(raiz)).mode & 0o777).toBe(0o700);

    const conexao = ConexaoDaemon.parse(JSON.parse(await readFile(arquivo, 'utf8')));
    expect(conexao.porta).toBe(endereco.port);
    expect(conexao.pid).toBe(process.pid);

    const res = await fetch(`http://127.0.0.1:${conexao.porta}/saude`, {
      headers: { Authorization: `Bearer ${conexao.token}` },
    });
    expect(await res.json()).toEqual({ versao: '0.11.0', status: 'pronto' });
  });

  it('gera um token diferente a cada inicialização e apaga daemon.json ao parar', async () => {
    raiz = await mkdtemp(join(tmpdir(), 'bayeux-daemon-'));
    const primeiro = await iniciarDaemon({ BAYEUX_HOME: raiz });
    const token1 = primeiro.conexao.token;
    await primeiro.parar();
    await expect(stat(join(raiz, 'daemon.json'))).rejects.toThrow();

    daemon = await iniciarDaemon({ BAYEUX_HOME: raiz });
    expect(daemon.conexao.token).not.toBe(token1);
  });
});
