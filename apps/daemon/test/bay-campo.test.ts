import { ConversaBay, MensagemBay } from '@bayeux/core';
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
    'ghr_abc123',
    'AKIAIOSFODNN7EXAMPLE',
    'xoxe-1-abc',
    'xoxs-123',
    'xapp-1-A1',
    'Bearer abc.def',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.assinatura',
    'glpat-abcdef123',
    'npm_abcdefghijklmnopqrstuvwxyz0123',
    'sk_live_abc',
    'rk_live_abc',
    'sk_test_abc',
    'https://gitlab.com/api?private_token=x',
    'https://x.com/cb?refresh_token=x',
    'https://x.com/cb#id_token=x',
    'https://x.com/a?api_key=x',
    'https://maps.googleapis.com/x?key=AIzaSyA-abcdefghijklmnopqrstu',
    'https://x.com/login?password=x',
    'https://conta.blob.core.windows.net/c/a?sv=2020&sig=abc',
    'https://s3.amazonaws.com/b/o?X-Amz-Signature=abc',
    '-----begin private key-----',
    'https://hooks.slack.com/services/T000/B000/XXXX',
    'https://discord.com/api/webhooks/1/abc',
    'https://discordapp.com/api/webhooks/1/abc',
    'https://x.com/cb?client_secret=x',
    'https://x.com/a?api-key=x',
    'https://x.com/a?apikey=x',
    'https://x.com/a?auth=x',
    'https://x.com/a?oauth=x',
    'https://x.com/a?pwd=x',
    'https://x.com/a?b=1&credential=x',
    'https://s3.amazonaws.com/b/o?X-Amz-Credential=abc',
  ])('"%s" parece segredo', (t) => {
    expect(pareceSegredo(t)).toBe(true);
  });
  it.each([
    'https://github.com/orgs/org/projects/12/views/3',
    '/Users/x/projetos/app',
    '/Users/x/task-list/arquivo.md',
    'https://github.com/o/r/issues?q=is%3Aopen',
    'https://github.com/o/r?tab=readme-ov-file',
    'https://github.com/o/r/commits?author=fulano',
    'https://x.com/busca?q=senha&page=2',
    'https://x.com/a#authentication',
  ])('"%s" não parece segredo', (t) => {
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
  it.each(['https:user:senha@exemplo.com/r', 'https:/user:senha@exemplo.com/r', 'https:\\\\user:senha@exemplo.com', 'https://glpat-abc@gitlab.com/o/r', 'https://usuario@exemplo.com/r'])(
    'link com usuário ou senha (%s) é segredo',
    async (valor) => {
      expect(await validarAnexo({ tipo: 'link', valor })).toEqual({ ok: false, motivo: 'Isso parece uma chave ou senha: chaves só nas Configurações.' });
    },
  );
  it('devolve o link normalizado', async () => {
    expect(await validarAnexo({ tipo: 'link', valor: 'HTTPS://GitHub.com/o/r a' })).toEqual({ ok: true, valor: 'https://github.com/o/r%20a' });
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

  it('rótulo longo é cortado em 80; <campo> dentro de <acao> ou <rascunho> não vale', async () => {
    const c = await cenario();
    c.fake.respostaResumo = () => `Cole o link. <campo tipo="link" para="importar_issues" rotulo="${'r'.repeat(120)}"/>`;
    const r = ConversaBay.parse((await c.mandar({ texto: 'oi' }).expect(200)).body);
    expect(r.mensagens.at(-1)!.campo!.rotulo).toBe('r'.repeat(80));
    c.fake.respostaResumo = () => `Anotei. <rascunho>{"titulo": "<campo tipo=\\"link\\" para=\\"importar_issues\\" rotulo=\\"X\\"/>"}</rascunho>`;
    const r2 = ConversaBay.parse((await c.mandar({ texto: 'cria uma tarefa' }).expect(200)).body);
    expect(r2.mensagens.at(-1)!.campo).toBeNull();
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

  it('valor recusado (não segredo): o erro traz o mesmo campo, para corrigir', async () => {
    const c = await cenario();
    c.fake.respostaResumo = () => 'Qual pasta? <campo tipo="pasta" para="importar_issues" rotulo="Pasta do projeto"/>';
    await c.mandar({ texto: 'importa' }).expect(200);
    const r = ConversaBay.parse((await c.mandar({ texto: '(pasta escolhida)', anexo: { tipo: 'pasta', valor: '/nao/existe/mesmo' } }).expect(200)).body);
    expect(r.mensagens.at(-1)).toMatchObject({ papel: 'erro', campo: { tipo: 'pasta', rotulo: 'Pasta do projeto' } });
    // Errar de novo mantém o campo.
    const r2 = ConversaBay.parse((await c.mandar({ texto: '(pasta escolhida)', anexo: { tipo: 'pasta', valor: 'relativa' } }).expect(200)).body);
    expect(r2.mensagens.at(-1)).toMatchObject({ papel: 'erro', campo: { tipo: 'pasta' } });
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

  it('o anexo fica na mensagem do usuário e volta no histórico como dado nos turnos seguintes', async () => {
    const c = await cenario();
    c.fake.respostaResumo = () => 'Li o link.';
    const link = 'https://github.com/orgs/org/projects/12';
    const r = ConversaBay.parse((await c.mandar({ texto: '(link colado)', anexo: { tipo: 'link', valor: link } }).expect(200)).body);
    expect(r.mensagens.find((m) => m.papel === 'usuario')!.anexo).toEqual({ tipo: 'link', valor: link });
    await c.mandar({ texto: 'e agora?' }).expect(200);
    const historico = c.fake.resumos.at(-1)!.prompt.split('<historico>')[1]!.split('</historico>')[0]!;
    expect(historico).toContain(`<usuario>\n(link colado)\n<anexo tipo="link">\n${link}\n</anexo>\n</usuario>`);
  });

  it('mensagens antigas, sem anexo, continuam válidas', () => {
    const m = MensagemBay.parse({ papel: 'usuario', texto: 'oi', em: '2026-12-16T12:00:00.000Z' });
    expect(m.anexo).toBeUndefined();
  });
});
