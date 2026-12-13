import {
  BibliotecaDoProjeto,
  Conta,
  DiffBiblioteca,
  ItemBibliotecaDetalhe,
  ListaBiblioteca,
  ManifestoBayeux,
  VersoesItem,
  type CriarItem,
} from '@bayeux/core';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { criarAmbiente, type Ambiente } from './ajudantes';

const AGENTE = `---
papel: Revisa código JS/TS quanto a bugs, segurança e padrões do projeto.
nivel_modelo: medio
esforco: medio
ferramentas: [leitura]
---
Você é o revisor. Leia o diff e aponte bugs.
`;

const SKILL = `---
name: commits-convencionais
description: Escreve mensagens de commit no padrão convencional.
---
Use feat:, fix:, chore:...
`;

const PADRAO = `---
descricao: Arquitetura em camadas
caminhos: ["src/**"]
---
Controllers não acessam o banco direto.
`;

function revisorJs(parcial: Partial<CriarItem> = {}): CriarItem {
  return {
    metadados: {
      id: 'revisor-js',
      tipo: 'agente',
      versao: '1.0.0',
      papel: 'revisor',
      linguagens: ['js', 'ts'],
      frameworks: ['node', 'nestjs', 'next'],
      tags: ['revisao'],
      descricao: 'Revisão de bugs, segurança e padrões em JS/TS',
      noPerfil: false,
    },
    arquivos: [{ caminho: 'agente.md', conteudo: AGENTE }],
    ...parcial,
  };
}

let amb: Ambiente;
let http: ReturnType<typeof request>;

async function abrir(nome: string, arquivos: Record<string, string>): Promise<{ id: string; caminho: string }> {
  const pasta = join(amb.dirProjetos, nome);
  await mkdir(pasta, { recursive: true });
  for (const [caminho, conteudo] of Object.entries(arquivos)) {
    await mkdir(join(pasta, caminho, '..'), { recursive: true });
    await writeFile(join(pasta, caminho), conteudo);
  }
  const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: pasta }).expect(200);
  return { id: body.projeto.id, caminho: body.projeto.caminho };
}

const estado = async (id: string) => BibliotecaDoProjeto.parse((await http.get(`/projetos/${id}/biblioteca`).set(amb.auth).expect(200)).body);
const ids = (e: BibliotecaDoProjeto) => e.sugestoes.map((s) => s.id);

beforeEach(async () => {
  amb = await criarAmbiente();
  http = request(amb.app.getHttpServer());
});
afterEach(async () => {
  await amb.fechar();
});

describe('biblioteca global', () => {
  it('exige token', async () => {
    await http.get('/biblioteca').expect(401);
  });

  it('cria o item na pasta da biblioteca, lista e guarda as versões', async () => {
    const criado = ItemBibliotecaDetalhe.parse((await http.post('/biblioteca/itens').set(amb.auth).send(revisorJs()).expect(201)).body);
    expect(criado).toMatchObject({ id: 'revisor-js', versao: '1.0.0', perfil: null });
    const meta = JSON.parse(await readFile(join(amb.dirBase, 'biblioteca', 'agentes', 'revisor-js', 'bayeux.item.json'), 'utf8'));
    expect(meta).toMatchObject({ id: 'revisor-js', tipo: 'agente', versao: '1.0.0', linguagens: ['js', 'ts'] });

    const lista = ListaBiblioteca.parse((await http.get('/biblioteca').set(amb.auth).expect(200)).body);
    expect(lista.itens.map((i) => i.id)).toEqual(['revisor-js']);
    expect(lista.compartilhada).toBe(false);
    expect(ListaBiblioteca.parse((await http.get('/biblioteca?busca=seguran').set(amb.auth).expect(200)).body).itens).toHaveLength(1);
    expect(ListaBiblioteca.parse((await http.get('/biblioteca?tipo=skill').set(amb.auth).expect(200)).body).itens).toHaveLength(0);

    await http.post('/biblioteca/itens').set(amb.auth).send(revisorJs()).expect(409);
    const { metadados } = revisorJs();
    const nova = await http
      .put('/biblioteca/itens/agente/revisor-js')
      .set(amb.auth)
      .send({ subir: 'minor', metadados: { ...metadados, id: undefined, tipo: undefined, versao: undefined }, arquivos: [{ caminho: 'agente.md', conteudo: `${AGENTE}Olhe também os testes.\n` }] })
      .expect(200);
    expect(nova.body.versao).toBe('1.1.0');
    const versoes = VersoesItem.parse((await http.get('/biblioteca/itens/agente/revisor-js/versoes').set(amb.auth).expect(200)).body);
    expect(versoes.versoes.map((v) => v.versao)).toEqual(['1.1.0', '1.0.0']);
  });

  it('recusa conteúdo que não geraria', async () => {
    const ruim = revisorJs({ arquivos: [{ caminho: 'agente.md', conteudo: '---\nfoo: 1\n---\n' }] });
    const res = await http.post('/biblioteca/itens').set(amb.auth).send(ruim).expect(400);
    expect(res.body.mensagem).toContain('agente.md');
    const skillNomeErrado = { metadados: { ...revisorJs().metadados, id: 'outra', tipo: 'skill' }, arquivos: [{ caminho: 'SKILL.md', conteudo: SKILL }] };
    await http.post('/biblioteca/itens').set(amb.auth).send(skillNomeErrado).expect(400);
    const equipe = { metadados: { ...revisorJs().metadados, id: 'web-js', tipo: 'equipe' }, arquivos: [{ caminho: 'equipe.yaml', conteudo: 'nome: web-js\netapas: []\n' }] };
    await http.post('/biblioteca/itens').set(amb.auth).send(equipe).expect(400);
  });
});

describe('Pronto quando da v0.7', () => {
  it('revisor-js criado uma vez aparece num projeto JS e não aparece num projeto Java', async () => {
    await http.post('/biblioteca/itens').set(amb.auth).send(revisorJs()).expect(201);
    const js = await abrir('loja-js', { 'package.json': JSON.stringify({ dependencies: { next: '^16.0.0' } }) });
    const java = await abrir('api-java', { 'pom.xml': '<project/>' });

    const doJs = await estado(js.id);
    expect(doJs.linguagens).toEqual(['js']);
    expect(ids(doJs)).toEqual(['revisor-js']);
    expect(doJs.sugestoes[0]!.frameworksEmComum).toEqual(['next']);

    const doJava = await estado(java.id);
    expect(doJava.linguagens).toEqual(['java']);
    expect(ids(doJava)).not.toContain('revisor-js');
    await http.post(`/projetos/${java.id}/biblioteca`).set(amb.auth).send({ tipo: 'agente', id: 'revisor-js' }).expect(404);
  });
});

describe('biblioteca no projeto', () => {
  it('adiciona: cópia na fonte, adaptador do Claude Code e id@versao no bayeux.json', async () => {
    await http.post('/biblioteca/itens').set(amb.auth).send(revisorJs()).expect(201);
    const js = await abrir('loja-js', { 'package.json': '{}' });
    await http.post(`/projetos/${js.id}/instrucoes/gerar`).set(amb.auth).send({}).expect(200);

    const depois = BibliotecaDoProjeto.parse((await http.post(`/projetos/${js.id}/biblioteca`).set(amb.auth).send({ tipo: 'agente', id: 'revisor-js' }).expect(200)).body);
    expect(ids(depois)).toEqual([]);
    expect(depois.instalados).toEqual([
      expect.objectContaining({ tipo: 'agente', id: 'revisor-js', versaoInstalada: '1.0.0', versaoDisponivel: '1.0.0', atualizacao: false, editadoNoProjeto: false, ausente: false }),
    ]);
    expect(await readFile(join(js.caminho, '.bayeux', 'agentes', 'revisor-js.md'), 'utf8')).toBe(AGENTE);
    const claude = await readFile(join(js.caminho, '.claude', 'agents', 'revisor-js.md'), 'utf8');
    expect(claude).toContain('name: revisor-js');
    expect(claude).toContain('model: sonnet');
    const manifesto = ManifestoBayeux.parse(JSON.parse(await readFile(join(js.caminho, '.bayeux', 'bayeux.json'), 'utf8')));
    expect(manifesto.biblioteca.agentes).toEqual(['revisor-js@1.0.0']);

    await http.post(`/projetos/${js.id}/biblioteca`).set(amb.auth).send({ tipo: 'agente', id: 'revisor-js' }).expect(409);
  });

  it('projeto nunca gerado: só a fonte é copiada, sem criar o .claude/', async () => {
    await http.post('/biblioteca/itens').set(amb.auth).send(revisorJs()).expect(201);
    const js = await abrir('loja-js', { 'package.json': '{}' });
    await http.post(`/projetos/${js.id}/biblioteca`).set(amb.auth).send({ tipo: 'agente', id: 'revisor-js' }).expect(200);
    expect(existsSync(join(js.caminho, '.bayeux', 'agentes', 'revisor-js.md'))).toBe(true);
    expect(existsSync(join(js.caminho, '.claude'))).toBe(false);
  });

  it('padrão vira regra, skill vai com os arquivos e equipe vai para .bayeux/equipes', async () => {
    const base = revisorJs().metadados;
    await http.post('/biblioteca/itens').set(amb.auth).send({ metadados: { ...base, id: 'camadas', tipo: 'padrao', linguagens: [] }, arquivos: [{ caminho: 'padrao.md', conteudo: PADRAO }] }).expect(201);
    await http
      .post('/biblioteca/itens')
      .set(amb.auth)
      .send({ metadados: { ...base, id: 'commits-convencionais', tipo: 'skill', linguagens: [] }, arquivos: [{ caminho: 'SKILL.md', conteudo: SKILL }, { caminho: 'exemplos/bom.txt', conteudo: 'feat: x\n' }] })
      .expect(201);
    await http
      .post('/biblioteca/itens')
      .set(amb.auth)
      .send({ metadados: { ...base, id: 'web-js', tipo: 'equipe' }, arquivos: [{ caminho: 'equipe.yaml', conteudo: 'nome: web-js\nlinguagens: [js, ts]\netapas:\n  - estudo: { agente: analista }\n' }] })
      .expect(201);
    const js = await abrir('loja-js', { 'package.json': '{}' });
    await http.post(`/projetos/${js.id}/instrucoes/gerar`).set(amb.auth).send({}).expect(200);
    for (const [tipo, id] of [['padrao', 'camadas'], ['skill', 'commits-convencionais'], ['equipe', 'web-js']]) {
      await http.post(`/projetos/${js.id}/biblioteca`).set(amb.auth).send({ tipo, id }).expect(200);
    }
    expect(await readFile(join(js.caminho, '.claude', 'rules', 'camadas.md'), 'utf8')).toContain('paths:');
    expect(existsSync(join(js.caminho, '.claude', 'skills', 'commits-convencionais', 'exemplos', 'bom.txt'))).toBe(true);
    expect(existsSync(join(js.caminho, '.bayeux', 'equipes', 'web-js.yaml'))).toBe(true);
    const manifesto = ManifestoBayeux.parse(JSON.parse(await readFile(join(js.caminho, '.bayeux', 'bayeux.json'), 'utf8')));
    expect(manifesto.biblioteca).toMatchObject({ padroes: ['camadas@1.0.0'], skills: ['commits-convencionais@1.0.0'], equipes: ['web-js@1.0.0'] });

    const removido = BibliotecaDoProjeto.parse((await http.delete(`/projetos/${js.id}/biblioteca/skill/commits-convencionais`).set(amb.auth).expect(200)).body);
    expect(removido.instalados.map((i) => i.id)).toEqual(['camadas', 'web-js']);
    expect(existsSync(join(js.caminho, '.bayeux', 'skills', 'commits-convencionais'))).toBe(false);
    expect(existsSync(join(js.caminho, '.claude', 'skills', 'commits-convencionais'))).toBe(false);
  });

  it('nova versão global: aviso, diff e aplicação opcional', async () => {
    await http.post('/biblioteca/itens').set(amb.auth).send(revisorJs()).expect(201);
    const js = await abrir('loja-js', { 'package.json': '{}' });
    await http.post(`/projetos/${js.id}/instrucoes/gerar`).set(amb.auth).send({}).expect(200);
    await http.post(`/projetos/${js.id}/biblioteca`).set(amb.auth).send({ tipo: 'agente', id: 'revisor-js' }).expect(200);

    const { metadados } = revisorJs();
    const { id: _i, tipo: _t, versao: _v, ...resto } = metadados;
    await http
      .put('/biblioteca/itens/agente/revisor-js')
      .set(amb.auth)
      .send({ subir: 'major', metadados: resto, arquivos: [{ caminho: 'agente.md', conteudo: `${AGENTE}Olhe também os testes.\n` }] })
      .expect(200);

    const aviso = (await estado(js.id)).instalados[0]!;
    expect(aviso).toMatchObject({ versaoInstalada: '1.0.0', versaoDisponivel: '2.0.0', atualizacao: true, editadoNoProjeto: false });

    const diff = DiffBiblioteca.parse((await http.get(`/projetos/${js.id}/biblioteca/agente/revisor-js/diff`).set(amb.auth).expect(200)).body);
    expect(diff).toMatchObject({ de: '1.0.0', para: '2.0.0', editadoNoProjeto: false });
    expect(diff.arquivos[0]!.linhas.filter((l) => l.tipo === 'adicionada').map((l) => l.texto)).toEqual(['Olhe também os testes.']);

    // A cópia do projeto foi editada: o aviso diz que aplicar sobrescreve.
    await writeFile(join(js.caminho, '.bayeux', 'agentes', 'revisor-js.md'), `${AGENTE}Minha regra local.\n`);
    expect((await estado(js.id)).instalados[0]!.editadoNoProjeto).toBe(true);

    const aplicado = BibliotecaDoProjeto.parse((await http.post(`/projetos/${js.id}/biblioteca/agente/revisor-js/atualizar`).set(amb.auth).expect(200)).body);
    expect(aplicado.instalados[0]).toMatchObject({ versaoInstalada: '2.0.0', atualizacao: false, editadoNoProjeto: false });
    expect(await readFile(join(js.caminho, '.claude', 'agents', 'revisor-js.md'), 'utf8')).toContain('Olhe também os testes.');
    const manifesto = ManifestoBayeux.parse(JSON.parse(await readFile(join(js.caminho, '.bayeux', 'bayeux.json'), 'utf8')));
    expect(manifesto.biblioteca.agentes).toEqual(['revisor-js@2.0.0']);
  });

  it('herança: o perfil de stack sobrescreve o global e o item próprio do projeto vence', async () => {
    await http.post('/biblioteca/itens').set(amb.auth).send(revisorJs()).expect(201);
    await http.post('/biblioteca/perfis').set(amb.auth).send({ nome: 'web', linguagens: ['js'] }).expect(201);
    await http
      .post('/biblioteca/itens')
      .set(amb.auth)
      .send({ ...revisorJs(), perfil: 'web', metadados: { ...revisorJs().metadados, versao: '5.0.0', descricao: 'do perfil web' } })
      .expect(201);

    const js = await abrir('loja-js', { 'package.json': '{}' });
    expect((await estado(js.id)).sugestoes[0]).toMatchObject({ id: 'revisor-js', versao: '5.0.0', origem: { nivel: 'perfil', perfil: 'web' } });

    const proprio = await abrir('com-revisor', { 'package.json': '{}', '.bayeux/agentes/revisor-js.md': AGENTE });
    const e = await estado(proprio.id);
    expect(ids(e)).toEqual([]);
    expect(e.proprios).toEqual([{ tipo: 'agente', id: 'revisor-js', caminho: '.bayeux/agentes/revisor-js.md' }]);
    await http.post(`/projetos/${proprio.id}/biblioteca`).set(amb.auth).send({ tipo: 'agente', id: 'revisor-js' }).expect(409);
  });
});

describe('biblioteca por conta', () => {
  async function contaApi(nome: string): Promise<Conta> {
    return Conta.parse((await http.post('/contas').set(amb.auth).send({ tipo: 'anthropic-api', nome, chave: `sk-ant-teste-${nome}-0123456789abcdef` }).expect(201)).body);
  }

  it('separada (padrão): cada conta tem a sua; compartilhada: todas veem a mesma', async () => {
    const trabalho = await contaApi('trabalho');
    await http.post('/biblioteca/itens').set(amb.auth).send({ ...revisorJs(), contaId: trabalho.id }).expect(201);
    expect(existsSync(join(amb.dirBase, 'contas', trabalho.id, 'biblioteca', 'agentes', 'revisor-js', 'bayeux.item.json'))).toBe(true);

    expect(ListaBiblioteca.parse((await http.get(`/biblioteca?contaId=${trabalho.id}`).set(amb.auth).expect(200)).body).itens).toHaveLength(1);
    expect(ListaBiblioteca.parse((await http.get('/biblioteca').set(amb.auth).expect(200)).body).itens).toHaveLength(0);

    // O projeto usa a biblioteca da conta dele.
    const js = await abrir('loja-js', { 'package.json': '{}' });
    expect(ids(await estado(js.id))).toEqual([]);
    await http.patch(`/projetos/${js.id}/conta`).set(amb.auth).send({ contaId: trabalho.id }).expect(200);
    expect(ids(await estado(js.id))).toEqual(['revisor-js']);

    // Copiar para a biblioteca do login padrão.
    await http.post('/biblioteca/itens/agente/revisor-js/copiar').set(amb.auth).send({ contaId: trabalho.id, paraContaId: (await http.get('/contas').set(amb.auth)).body.padrao }).expect(200);
    expect(ListaBiblioteca.parse((await http.get('/biblioteca').set(amb.auth).expect(200)).body).itens).toHaveLength(1);

    await http.patch('/configuracoes').set(amb.auth).send({ bibliotecaPorConta: false }).expect(200);
    const compartilhada = ListaBiblioteca.parse((await http.get(`/biblioteca?contaId=${trabalho.id}`).set(amb.auth).expect(200)).body);
    expect(compartilhada.compartilhada).toBe(true);
    expect(compartilhada.itens.map((i) => i.id)).toEqual(['revisor-js']);
  });

  it('itens marcados "no perfil" são copiados para o perfil do Claude Code de cada conta', async () => {
    const trabalho = await contaApi('trabalho');
    const perfil = join(amb.dirBase, 'contas', trabalho.id, 'claude');
    const item = revisorJs({ contaId: trabalho.id });
    item.metadados.noPerfil = true;
    await http.post('/biblioteca/itens').set(amb.auth).send(item).expect(201);
    const agente = await readFile(join(perfil, 'agents', 'revisor-js.md'), 'utf8');
    expect(agente).toContain('name: revisor-js');

    // Desmarcar tira do perfil.
    const { id: _i, tipo: _t, versao: _v, ...resto } = item.metadados;
    await http
      .put('/biblioteca/itens/agente/revisor-js')
      .set(amb.auth)
      .send({ contaId: trabalho.id, metadados: { ...resto, noPerfil: false }, arquivos: item.arquivos })
      .expect(200);
    expect(existsSync(join(perfil, 'agents', 'revisor-js.md'))).toBe(false);
  });
});
