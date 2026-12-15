import { Evento } from '@bayeux/core';
import { mkdir } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { criarAmbiente, type Ambiente } from './ajudantes';

let amb: Ambiente;
let porta: number;

beforeEach(async () => {
  amb = await criarAmbiente({ escutar: true });
  porta = (amb.app.getHttpServer().address() as AddressInfo).port;
});
afterEach(async () => {
  await amb.fechar();
});

/** Conecta e coleta eventos; resolve quando a conexão abre. */
function conectar(protocolos: string[]): Promise<{ ws: WebSocket; eventos: Evento[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${porta}/eventos`, protocolos);
    const eventos: Evento[] = [];
    ws.on('message', (dados) => eventos.push(Evento.parse(JSON.parse(String(dados)))));
    ws.on('open', () => resolve({ ws, eventos }));
    ws.on('error', reject);
  });
}

async function esperar(condicao: () => boolean, ms = 3000): Promise<void> {
  const inicio = Date.now();
  while (!condicao()) {
    if (Date.now() - inicio > ms) throw new Error('tempo esgotado esperando evento');
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('WebSocket /eventos', () => {
  it('recusa conexão sem token ou com token errado', async () => {
    await expect(conectar([])).rejects.toThrow(/401/);
    await expect(conectar(['bayeux.errado'])).rejects.toThrow(/401/);
  });

  it('envia daemon.status ao conectar e eventos de projeto', async () => {
    const { ws, eventos } = await conectar([`bayeux.${amb.token}`]);
    await esperar(() => eventos.length >= 1);
    expect(eventos[0]).toEqual({ tipo: 'daemon.status', status: 'pronto', versao: '0.12.0' });

    const pasta = join(amb.dirProjetos, 'ao-vivo');
    await mkdir(pasta);
    const http = request(amb.app.getHttpServer());
    const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: pasta });
    await esperar(() => eventos.some((e) => e.tipo === 'projeto.aberto'));
    expect(eventos.find((e) => e.tipo === 'projeto.aberto')).toMatchObject({ projeto: { id: body.projeto.id } });

    await http.delete(`/projetos/${body.projeto.id}`).set(amb.auth);
    await esperar(() => eventos.some((e) => e.tipo === 'projeto.removido'));
    expect(eventos.at(-1)).toEqual({ tipo: 'projeto.removido', id: body.projeto.id });
    ws.close();
  });
});
