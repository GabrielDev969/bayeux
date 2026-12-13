import { Conta, ID_CONTA_PADRAO, ListaContas, MensagemTerminalServidor, SessaoDetalhe, TarefaDetalhe, PREFIXO_SUBPROTOCOLO } from '@bayeux/core';
import { FakeProvider, type Roteiros } from '@bayeux/providers';
import { chmod, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { SCRIPT_HOOK_CONTEUDO } from '../src/instrucoes/claude-code';
import { criarAmbiente, type Ambiente } from './ajudantes';

/** Roteiro curto: o agente só responde (o teste olha a conta de cada conversa). */
const CURTO: Roteiros = {
  inicial: [{ tipo: 'texto', texto: 'Olá.' }],
  seguinte: [{ tipo: 'texto', texto: 'Recebi: {mensagem}' }],
};

const ambientes: Ambiente[] = [];
afterEach(async () => {
  for (const a of ambientes.splice(0).reverse()) await a.fechar();
});

/**
 * Executáveis falsos no lugar do Claude Code (sem conta real): o "login" grava um arquivo no perfil
 * (`CLAUDE_CONFIG_DIR`) e o "auth status" responde conforme esse arquivo.
 */
let pastaFalsos: string;
beforeAll(async () => {
  pastaFalsos = await mkdtemp(join(tmpdir(), 'bayeux-claude-falso-'));
  const claude = join(pastaFalsos, 'claude');
  await writeFile(
    claude,
    `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.CLAUDE_CONFIG_DIR;
const args = process.argv.slice(2).join(' ');
const marca = dir ? path.join(dir, 'logado.json') : null;
if (args === 'auth status --json') {
  if (marca && fs.existsSync(marca)) process.stdout.write(fs.readFileSync(marca, 'utf8'));
  else { process.stdout.write(JSON.stringify({ loggedIn: !dir, email: dir ? null : 'maquina@exemplo.com', subscriptionType: dir ? null : 'team' })); }
  process.exit(dir && !(marca && fs.existsSync(marca)) ? 1 : 0);
}
if (args === 'auth logout') { if (marca) fs.rmSync(marca, { force: true }); process.exit(0); }
process.exit(2);
`,
  );
  const login = join(pastaFalsos, 'login');
  await writeFile(
    login,
    `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
process.stdout.write('Abrindo o navegador... Cole o código: ');
process.stdin.once('data', (d) => {
  const codigo = String(d).trim();
  fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'logado.json'), JSON.stringify({ loggedIn: true, email: 'pessoal@exemplo.com', subscriptionType: 'pro', orgName: 'Org ' + codigo }));
  process.stdout.write('\\r\\nLogin successful.\\r\\n');
  process.exit(0);
});
`,
  );
  await chmod(claude, 0o755);
  await chmod(login, 0o755);
  vi.stubEnv('BAYEUX_CLAUDE_BIN', claude);
  vi.stubEnv('BAYEUX_COMANDO_LOGIN', login);
});
afterAll(() => {
  vi.unstubAllEnvs();
});

async function abrir(fake = new FakeProvider(CURTO), escutar = false) {
  const amb = await criarAmbiente({ provedor: fake, escutar });
  ambientes.push(amb);
  return { amb, http: request(amb.app.getHttpServer()), fake };
}

type Http = ReturnType<typeof request>;

async function projeto(http: Http, amb: Ambiente, nome: string): Promise<string> {
  const dir = join(amb.dirProjetos, nome);
  await mkdir(dir);
  return (await http.post('/projetos/abrir').set(amb.auth).send({ caminho: dir }).expect(200)).body.projeto.id as string;
}

async function tarefa(http: Http, amb: Ambiente, projetoId: string, titulo: string, contaId?: string): Promise<TarefaDetalhe> {
  const form = { titulo, locais: [], detalhes: { tipo: 'bug', atual: 'Quebra', esperado: 'Funciona' }, ...(contaId ? { contaId } : {}) };
  const previa = (await http.post(`/projetos/${projetoId}/tarefas/prompt`).set(amb.auth).send(form).expect(200)).body;
  return TarefaDetalhe.parse((await http.post(`/projetos/${projetoId}/tarefas`).set(amb.auth).send({ ...form, prompt: previa.prompt }).expect(201)).body);
}

async function esperar<T>(achar: () => Promise<T | undefined | false> | T | undefined | false, ms = 5000): Promise<T> {
  const inicio = Date.now();
  for (;;) {
    const r = await achar();
    if (r) return r;
    if (Date.now() - inicio > ms) throw new Error('tempo esgotado');
    await new Promise((ok) => setTimeout(ok, 20));
  }
}

describe('contas', () => {
  it('começa com o login do Claude Code da máquina como conta padrão', async () => {
    const { amb, http } = await abrir();
    const lista = ListaContas.parse((await http.get('/contas').set(amb.auth).expect(200)).body);
    expect(lista.padrao).toBe(ID_CONTA_PADRAO);
    expect(lista.contas).toEqual([expect.objectContaining({ id: ID_CONTA_PADRAO, tipo: 'claude-padrao' })]);
    const verificada = Conta.parse((await http.post(`/contas/${ID_CONTA_PADRAO}/verificar`).set(amb.auth).expect(200)).body);
    expect(verificada).toMatchObject({ estado: 'conectada', email: 'maquina@exemplo.com', plano: 'team' });
    await http.delete(`/contas/${ID_CONTA_PADRAO}`).set(amb.auth).expect(400);
  });

  it('duas contas: projeto numa, tarefa na outra, as duas rodam e cada conversa fica marcada', async () => {
    const { amb, http, fake } = await abrir();
    const trabalho = Conta.parse((await http.post('/contas').set(amb.auth).send({ tipo: 'claude-assinatura', nome: 'Trabalho' }).expect(201)).body);
    const pessoal = Conta.parse((await http.post('/contas').set(amb.auth).send({ tipo: 'claude-assinatura', nome: 'Pessoal' }).expect(201)).body);
    const perfilTrabalho = join(amb.dirBase, 'contas', trabalho.id, 'claude');
    const perfilPessoal = join(amb.dirBase, 'contas', pessoal.id, 'claude');
    expect(((await stat(perfilTrabalho)).mode & 0o777).toString(8)).toBe('700');

    const projetoId = await projeto(http, amb, 'loja');
    await http.patch(`/projetos/${projetoId}/conta`).set(amb.auth).send({ contaId: trabalho.id }).expect(200);
    const doProjeto = await tarefa(http, amb, projetoId, 'Checkout quebra');
    const daTarefa = await tarefa(http, amb, projetoId, 'Site pessoal', pessoal.id);
    expect(daTarefa.tarefa.contaId).toBe(pessoal.id);

    const rota = (t: TarefaDetalhe) => `/projetos/${projetoId}/tarefas/${t.tarefa.id}/sessao`;
    const [a, b] = await Promise.all([
      http.post(rota(doProjeto)).set(amb.auth).send({}).expect(201),
      http.post(rota(daTarefa)).set(amb.auth).send({}).expect(201),
    ]);
    expect(SessaoDetalhe.parse(a.body).sessao.contaId).toBe(trabalho.id);
    expect(SessaoDetalhe.parse(b.body).sessao.contaId).toBe(pessoal.id);

    await esperar(() => fake.chamadas.length === 2);
    const porSessao = new Map(fake.chamadas.map((c) => [c.sessaoId, c.ambiente.CLAUDE_CONFIG_DIR]));
    expect(porSessao.get(SessaoDetalhe.parse(a.body).sessao.sessaoExterna)).toBe(perfilTrabalho);
    expect(porSessao.get(SessaoDetalhe.parse(b.body).sessao.sessaoExterna)).toBe(perfilPessoal);
    // Uma conta de assinatura nunca herda uma chave de API do ambiente.
    expect(fake.chamadas.every((c) => 'ANTHROPIC_API_KEY' in c.ambiente && c.ambiente.ANTHROPIC_API_KEY === undefined)).toBe(true);

    // Filtros por conta ("espaços").
    const sessoesPessoal = (await http.get(`/sessoes?contaId=${pessoal.id}`).set(amb.auth).expect(200)).body as unknown[];
    expect(sessoesPessoal).toHaveLength(1);
    const tarefasTrabalho = (await http.get(`/projetos/${projetoId}/tarefas?contaId=${trabalho.id}`).set(amb.auth).expect(200)).body as { codigo: string }[];
    expect(tarefasTrabalho.map((t) => t.codigo)).toEqual([doProjeto.tarefa.codigo]);
    expect((await http.get(`/projetos?contaId=${trabalho.id}`).set(amb.auth).expect(200)).body).toHaveLength(1);
    expect((await http.get(`/projetos?contaId=${ID_CONTA_PADRAO}`).set(amb.auth).expect(200)).body).toHaveLength(0);

    // Trocar a conta do projeto não muda a conversa que já existe; a remoção espera o projeto sair da conta.
    await esperar(async () => {
      const lista = (await http.get('/sessoes?estado=rodando').set(amb.auth)).body as unknown[];
      return lista.length === 0;
    });
    await http.delete(`/contas/${trabalho.id}`).set(amb.auth).expect(409);
    await http.patch(`/projetos/${projetoId}/conta`).set(amb.auth).send({ contaId: null }).expect(200);
    const continua = SessaoDetalhe.parse((await http.get(rota(doProjeto)).set(amb.auth).expect(200)).body);
    expect(continua.sessao.contaId).toBe(trabalho.id);
    await http.delete(`/contas/${trabalho.id}`).set(amb.auth).expect(204);
    expect(existsSync(join(amb.dirBase, 'contas', trabalho.id))).toBe(false);
    // A conversa antiga não retoma numa conta que saiu.
    await http.post(`${rota(doProjeto)}/mensagens`).set(amb.auth).send({ texto: 'e agora?' }).expect(409);
  });

  it('conta de API: a chave vai ao cofre, nunca volta pela API e só a sessão dela a recebe', async () => {
    const { amb, http, fake } = await abrir();
    const chave = 'sk-ant-api03-chave-de-teste-123456789';
    const res = await http.post('/contas').set(amb.auth).send({ tipo: 'anthropic-api', nome: 'API', chave }).expect(201);
    const conta = Conta.parse(res.body);
    expect(conta).toMatchObject({ estado: 'conectada', finalChave: '6789' });
    expect(JSON.stringify(res.body)).not.toContain(chave);
    expect(JSON.stringify((await http.get('/contas').set(amb.auth)).body)).not.toContain(chave);
    expect(amb.cofre.itens.get(conta.id)).toBe(chave);

    await http.patch(`/contas/${conta.id}`).set(amb.auth).send({ padrao: true }).expect(200);
    const projetoId = await projeto(http, amb, 'api');
    const t = await tarefa(http, amb, projetoId, 'Usa a API');
    await http.post(`/projetos/${projetoId}/tarefas/${t.tarefa.id}/sessao`).set(amb.auth).send({}).expect(201);
    await esperar(() => fake.chamadas.length === 1);
    expect(fake.chamadas[0]?.ambiente).toMatchObject({ ANTHROPIC_API_KEY: chave, CLAUDE_CONFIG_DIR: join(amb.dirBase, 'contas', conta.id, 'claude') });

    await http.put(`/contas/${conta.id}/chave`).set(amb.auth).send({ chave: 'sk-ant-api03-outra-chave-0000000000abcd' }).expect(200);
    expect(amb.cofre.itens.get(conta.id)).toMatch(/abcd$/);
    await http.delete(`/contas/${conta.id}`).set(amb.auth).expect(204);
    expect(amb.cofre.itens.has(conta.id)).toBe(false);
    expect(ListaContas.parse((await http.get('/contas').set(amb.auth)).body).padrao).toBe(ID_CONTA_PADRAO);
  });

  it('login pelo terminal do app: só o comando de login, no perfil da conta, e verifica ao terminar', async () => {
    const { amb, http } = await abrir(undefined, true);
    const conta = Conta.parse((await http.post('/contas').set(amb.auth).send({ tipo: 'claude-assinatura', nome: 'Pessoal' }).expect(201)).body);
    expect(conta.estado).toBe('desconectada');
    await http.post(`/contas/${ID_CONTA_PADRAO}/login`).set(amb.auth).expect(400);
    const { terminalId } = (await http.post(`/contas/${conta.id}/login`).set(amb.auth).expect(200)).body as { terminalId: string };

    const porta = (amb.app.getHttpServer().address() as AddressInfo).port;
    // Sem token, nada feito.
    const semToken = new WebSocket(`ws://127.0.0.1:${porta}/terminal/${terminalId}`);
    await new Promise((ok) => semToken.on('error', ok));

    const ws = new WebSocket(`ws://127.0.0.1:${porta}/terminal/${terminalId}`, [`${PREFIXO_SUBPROTOCOLO}${amb.token}`]);
    let saida = '';
    const fim = new Promise<number | null>((ok) => {
      ws.on('message', (bruto) => {
        const m = MensagemTerminalServidor.parse(JSON.parse(String(bruto)));
        if (m.tipo === 'saida') {
          saida += m.dados;
          if (saida.includes('Cole o código')) ws.send(JSON.stringify({ tipo: 'entrada', dados: 'ABC\r' }));
        } else ok(m.codigo);
      });
    });
    await new Promise((ok) => ws.on('open', ok));
    ws.send(JSON.stringify({ tipo: 'tamanho', colunas: 100, linhas: 30 }));
    expect(await fim).toBe(0);
    expect(saida).toContain('Login successful');

    const verificada = await esperar(async () => {
      const c = Conta.parse((await http.get('/contas').set(amb.auth)).body.contas.find((x: Conta) => x.id === conta.id));
      return c.estado === 'conectada' ? c : undefined;
    });
    expect(verificada).toMatchObject({ email: 'pessoal@exemplo.com', plano: 'pro', organizacao: 'Org ABC' });
    expect(JSON.parse(await readFile(join(amb.dirBase, 'contas', conta.id, 'claude', 'logado.json'), 'utf8'))).toMatchObject({ loggedIn: true });

    // O mesmo terminal não abre duas vezes.
    const denovo = new WebSocket(`ws://127.0.0.1:${porta}/terminal/${terminalId}`, [`${PREFIXO_SUBPROTOCOLO}${amb.token}`]);
    await new Promise((ok) => denovo.on('error', ok));

    // Desconectar sai do login no perfil e apaga a pasta.
    await http.delete(`/contas/${conta.id}`).set(amb.auth).expect(204);
    expect(existsSync(join(amb.dirBase, 'contas', conta.id))).toBe(false);
  });

  it('o hook gerado não depende da pasta do Claude Code (funciona em qualquer perfil)', () => {
    expect(SCRIPT_HOOK_CONTEUDO).not.toMatch(/\.claude\b|CLAUDE_CONFIG_DIR/);
    expect(SCRIPT_HOOK_CONTEUDO).toContain("'.bayeux'");
  });
});
