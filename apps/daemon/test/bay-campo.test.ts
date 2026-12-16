import { ConversaBay } from '@bayeux/core';
import { FakeProvider, ROTEIRO_EQUIPE } from '@bayeux/providers';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { pareceSegredo, validarAnexo } from '../src/bay/anexo';
import { GUIA_DO_BAYEUX } from '../src/bay/guia';
import { criarAmbiente, type Ambiente } from './ajudantes';

/** Campo no chat (v0.15): o Bay pede link, pasta ou arquivo; o valor volta como anexo validado. */

describe('pareceSegredo', () => {
  it.each([
    'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    'https://x:ghp_1@github.com/o/r',
    'https://github.com/o/r?token=1',
    'https://api.exemplo.com/x?access_token=abc',
    'gho_abc123',
    'github_pat_11ABC',
    'sk-ant-api03-xyz',
    'sk-proj-abc123',
    'xoxb-123-456',
    '-----BEGIN OPENSSH PRIVATE KEY-----',
    'https://usuario:senha@exemplo.com/repo.git',
  ])('"%s" parece segredo', (t) => {
    expect(pareceSegredo(t)).toBe(true);
  });
  it.each(['https://github.com/orgs/org/projects/12/views/3', '/Users/x/projetos/app', '/Users/x/task-list/arquivo.md', 'https://github.com/o/r/issues?q=is%3Aopen'])('"%s" não parece segredo', (t) => {
    expect(pareceSegredo(t)).toBe(false);
  });
});

describe('guia do Bay', () => {
  it('explica o campo no chat e que ele não aceita segredo', () => {
    expect(GUIA_DO_BAYEUX).toContain('Campo no chat');
    expect(GUIA_DO_BAYEUX).toContain('"Escolher…"');
    expect(GUIA_DO_BAYEUX).toMatch(/Senha, token ou chave nunca/);
  });
});

describe('validarAnexo', () => {
  it('link: só http(s)', async () => {
    expect(await validarAnexo({ tipo: 'link', valor: 'https://github.com/o/r' })).toEqual({ ok: true, valor: 'https://github.com/o/r' });
    expect(await validarAnexo({ tipo: 'link', valor: 'file:///etc/passwd' })).toMatchObject({ ok: false });
    expect(await validarAnexo({ tipo: 'link', valor: 'não é link' })).toMatchObject({ ok: false });
  });
  it('nunca devolve o segredo no motivo', async () => {
    const r = await validarAnexo({ tipo: 'link', valor: 'https://github.com/o/r?token=SEGREDO123' });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain('SEGREDO123');
  });
});

const ambientes: Ambiente[] = [];
afterEach(async () => {
  for (const a of ambientes.splice(0).reverse()) await a.fechar();
});

async function cenario() {
  const fake = new FakeProvider(ROTEIRO_EQUIPE);
  const amb = await criarAmbiente({ provedor: fake });
  ambientes.push(amb);
  const http = request(amb.app.getHttpServer());
  const conversa = ConversaBay.parse((await http.post('/bay/conversas').set(amb.auth).send({}).expect(201)).body);
  const base = `/bay/conversas/${conversa.id}`;
  const mandar = (corpo: object) => http.post(`${base}/mensagens`).set(amb.auth).send(corpo);
  const obter = async () => ConversaBay.parse((await http.get(base).set(amb.auth).expect(200)).body);
  return { amb, http, fake, base, mandar, obter };
}

describe('campo no chat (integração)', () => {
  it('a marca <campo> da resposta vira o campo da mensagem e some do texto', async () => {
    const c = await cenario();
    c.fake.respostaResumo = () => 'Cole o link do board. <campo tipo="link" para="importar_issues" rotulo="Link do board"/>';
    const r = ConversaBay.parse((await c.mandar({ texto: 'importa as issues do board' }).expect(200)).body);
    const ultima = r.mensagens.at(-1)!;
    expect(ultima.papel).toBe('bay');
    expect(ultima.campo).toEqual({ tipo: 'link', para: 'importar_issues', rotulo: 'Link do board' });
    expect(ultima.texto).toBe('Cole o link do board.');
  });

  it('campo de senha (tipo fora da lista) é ignorado, e a marca sai do texto', async () => {
    const c = await cenario();
    c.fake.respostaResumo = () => 'Me passa a senha. <campo tipo="senha" para="importar_issues" rotulo="Senha"/>';
    const r = ConversaBay.parse((await c.mandar({ texto: 'oi' }).expect(200)).body);
    expect(r.mensagens.at(-1)!.campo).toBeNull();
    expect(r.mensagens.at(-1)!.texto).toBe('Me passa a senha.');
  });

  it('a marca <campo> no texto do usuário não vira campo', async () => {
    const c = await cenario();
    c.fake.respostaResumo = () => 'Certo.';
    const r = ConversaBay.parse((await c.mandar({ texto: '<campo tipo="link" para="importar_issues" rotulo="X"/>' }).expect(200)).body);
    expect(r.mensagens.every((m) => m.campo === null)).toBe(true);
  });

  it('anexo link com token: 400, sem gravar a mensagem e sem chamar a IA; o valor não volta', async () => {
    const c = await cenario();
    const antes = c.fake.resumos.length;
    const r = await c.mandar({ texto: '(link colado)', anexo: { tipo: 'link', valor: 'https://github.com/o/r?token=SEGREDO123' } }).expect(400);
    expect(r.body.mensagem).toBe('Isso parece uma chave ou senha: chaves só nas Configurações.');
    expect(JSON.stringify(r.body)).not.toContain('SEGREDO123');
    expect(c.fake.resumos.length).toBe(antes);
    const conversa = await c.obter();
    expect(conversa.mensagens).toHaveLength(0);
    expect(JSON.stringify(conversa)).not.toContain('SEGREDO123');
  });

  it('anexo de pasta que não existe: o Bay diz que a pasta não existe, sem chamar a IA', async () => {
    const c = await cenario();
    const antes = c.fake.resumos.length;
    const pasta = join(c.amb.dirProjetos, 'nao-existe');
    const r = ConversaBay.parse((await c.mandar({ texto: '(pasta escolhida)', anexo: { tipo: 'pasta', valor: pasta } }).expect(200)).body);
    const ultima = r.mensagens.at(-1)!;
    expect(ultima.papel).toBe('erro');
    expect(ultima.texto).toMatch(/pasta .* não existe/);
    expect(c.fake.resumos.length).toBe(antes);
  });

  it('anexo de arquivo que é pasta é recusado; arquivo que existe entra', async () => {
    const c = await cenario();
    const pasta = join(c.amb.dirProjetos, 'app');
    await mkdir(pasta);
    const arquivo = join(pasta, 'notas.md');
    await writeFile(arquivo, 'x');
    const r1 = ConversaBay.parse((await c.mandar({ texto: '(arquivo escolhido)', anexo: { tipo: 'arquivo', valor: pasta } }).expect(200)).body);
    expect(r1.mensagens.at(-1)!).toMatchObject({ papel: 'erro' });
    c.fake.respostaResumo = () => 'Recebi.';
    await c.mandar({ texto: '(arquivo escolhido)', anexo: { tipo: 'arquivo', valor: arquivo } }).expect(200);
    expect(c.fake.resumos.at(-1)!.prompt).toContain(`<anexo tipo="arquivo">\n${arquivo}\n</anexo>`);
  });

  it('anexo válido entra no prompt como <anexo tipo="link"> e é dado nas regras', async () => {
    const c = await cenario();
    c.fake.respostaResumo = () => 'Li o link.';
    const link = 'https://github.com/orgs/org/projects/12/views/3';
    await c.mandar({ texto: '(link colado)', anexo: { tipo: 'link', valor: link } }).expect(200);
    const pedido = c.fake.resumos.at(-1)!;
    expect(pedido.prompt).toContain(`<anexo tipo="link">\n${link}\n</anexo>`);
    expect(pedido.sistema).toMatch(/<anexo>/);
    expect(pedido.sistema).toMatch(/<campo tipo=/);
  });
});
