import { CabecalhoAgenteClaude, CabecalhoSkill, RegistroGerados } from '@bayeux/core';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { deAgenteClaude, paraAgenteClaude } from '../src/instrucoes/claude-code';
import { GeradorInstrucoes } from '../src/instrucoes/gerador';
import { AGENTES_INICIAIS, type DadosModelos } from '../src/instrucoes/modelos';
import { separarFrontmatter } from '../src/instrucoes/texto';

let raiz: string;
let dados: DadosModelos;
let gerador: GeradorInstrucoes;

const lerArq = (c: string) => readFile(join(raiz, c), 'utf8');
async function escrever(c: string, conteudo: string): Promise<void> {
  await mkdir(join(raiz, c, '..'), { recursive: true });
  await writeFile(join(raiz, c), conteudo);
}
const estadoDe = async (c: string) => (await gerador.listar()).arquivos.find((a) => a.caminho === c)?.estado;

beforeEach(async () => {
  raiz = await mkdtemp(join(tmpdir(), 'bayeux-instrucoes-'));
  dados = {
    nome: 'loja',
    stack: { next: '16', nestjs: '11' },
    comandos: [{ pasta: 'backend', script: 'test', linha: 'cd backend && pnpm test' }],
    nosPorTipo: { tela: 3, 'rota-api': 2 },
  };
  gerador = new GeradorInstrucoes(raiz, async () => dados);
});
afterEach(async () => {
  await rm(raiz, { recursive: true, force: true });
});

describe('primeira geração', () => {
  it('cria a fonte única e o adaptador do Claude Code', async () => {
    const relatorio = await gerador.gerar();
    expect(relatorio.erros).toEqual([]);
    expect(relatorio.criados).toEqual(
      expect.arrayContaining([
        'AGENTS.md',
        '.bayeux/projeto.md',
        '.bayeux/memoria/decisoes.md',
        '.bayeux/memoria/convencoes.md',
        '.bayeux/memoria/bugs-conhecidos.md',
        '.bayeux/memoria/glossario.md',
        '.bayeux/agentes/explore.md',
        '.bayeux/agentes/revisor.md',
        '.bayeux/agentes/testador.md',
        '.bayeux/skills/memoria-do-projeto/SKILL.md',
        '.bayeux/skills/mapa-do-projeto/SKILL.md',
        'CLAUDE.md',
        '.claudeignore',
        '.claude/settings.json',
        '.claude/hooks/bayeux-arquivo-alterado.mjs',
        '.claude/agents/explore.md',
        '.claude/agents/revisor.md',
        '.claude/agents/testador.md',
        '.claude/skills/memoria-do-projeto/SKILL.md',
        '.claude/skills/mapa-do-projeto/SKILL.md',
      ]),
    );

    const claudeMd = await lerArq('CLAUDE.md');
    expect(claudeMd.split('\n').length).toBeLessThan(200);
    expect(claudeMd).toMatch(/^@AGENTS\.md$/m);
    expect(claudeMd).toContain('Gerado pelo Bayeux');

    const agents = await lerArq('AGENTS.md');
    expect(agents).toContain('cd backend && pnpm test');
    expect(agents).toContain('- next 16');
    expect(agents).toContain('Tela: 3 em `telas/`');
    expect(agents).toContain('`Explore` (exploração barata, use para buscas), `revisor`, `testador`');

    const registro = RegistroGerados.parse(JSON.parse(await lerArq('.bayeux/gerados.json')));
    expect(Object.keys(registro.arquivos)).toContain('.claude/agents/revisor.md');
  });

  it('agentes e skills gerados seguem o formato do Claude Code', async () => {
    await gerador.gerar();
    const explore = separarFrontmatter(await lerArq('.claude/agents/explore.md'));
    expect(explore.dados).toEqual({
      name: 'Explore',
      description: expect.any(String),
      tools: 'Read, Grep, Glob',
      model: 'haiku',
      effort: 'low',
    });
    for (const nome of ['explore', 'revisor', 'testador']) {
      const { dados: cab, corpo } = separarFrontmatter(await lerArq(`.claude/agents/${nome}.md`));
      expect(CabecalhoAgenteClaude.safeParse(cab).success, nome).toBe(true);
      expect(corpo).toContain(`.bayeux/agentes/${nome}.md`);
    }
    expect(separarFrontmatter(await lerArq('.claude/agents/testador.md')).dados).toMatchObject({ tools: 'Read, Grep, Glob, Bash', model: 'sonnet' });
    for (const nome of ['memoria-do-projeto', 'mapa-do-projeto']) {
      const texto = await lerArq(`.claude/skills/${nome}/SKILL.md`);
      expect(texto.startsWith('---\n')).toBe(true);
      expect(CabecalhoSkill.parse(separarFrontmatter(texto).dados).name).toBe(nome);
    }
  });

  it('settings.json com permissions.deny e o hook PostToolUse', async () => {
    await gerador.gerar();
    const settings = JSON.parse(await lerArq('.claude/settings.json'));
    expect(settings.permissions.deny).toEqual(expect.arrayContaining(['Read(node_modules/**)', 'Read(.env)', 'Read(.env.*)', 'Read(.next/**)']));
    expect(settings.hooks.PostToolUse[0]).toEqual({
      matcher: 'Edit|Write|MultiEdit|NotebookEdit',
      hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/bayeux-arquivo-alterado.mjs"', timeout: 10 }],
    });
  });

  it('gerar de novo sem mudanças não grava nada', async () => {
    await gerador.gerar();
    const relatorio = await gerador.gerar();
    expect(relatorio).toMatchObject({ criados: [], atualizados: [], removidos: [], pulados: [], erros: [] });
    expect((await gerador.listar()).arquivos.every((a) => a.estado === 'ok')).toBe(true);
  });
});

describe('fonte e gerados', () => {
  it('AGENTS.md: atualiza só os trechos do Bayeux', async () => {
    await gerador.gerar();
    const agents = await lerArq('AGENTS.md');
    await writeFile(join(raiz, 'AGENTS.md'), agents.replace('- Escreva aqui o que o código não mostra (nomes, padrões, onde cada coisa fica).', '- Datas sempre em UTC.'));
    dados.comandos = [{ pasta: '', script: 'lint', linha: 'pnpm lint' }];
    await gerador.gerar();
    const depois = await lerArq('AGENTS.md');
    expect(depois).toContain('- Datas sempre em UTC.');
    expect(depois).toContain('pnpm lint');
    expect(depois).not.toContain('cd backend && pnpm test');
  });

  it('fonte mudou no disco → regenera o gerado', async () => {
    await gerador.gerar();
    const fonte = await lerArq('.bayeux/agentes/revisor.md');
    await writeFile(join(raiz, '.bayeux/agentes/revisor.md'), fonte.replace('nivel_modelo: medio', 'nivel_modelo: grande'));
    expect(await estadoDe('.claude/agents/revisor.md')).toBe('fonte-mudou');
    const relatorio = await gerador.gerar();
    expect(relatorio.atualizados).toEqual(['.claude/agents/revisor.md']);
    expect(separarFrontmatter(await lerArq('.claude/agents/revisor.md')).dados?.model).toBe('opus');
  });

  it('gerado editado à mão: não sobrescreve, compara e traz para a fonte', async () => {
    await gerador.gerar();
    await writeFile(join(raiz, 'CLAUDE.md'), `${await lerArq('CLAUDE.md')}\nSempre responda em português.\n`);
    expect(await estadoDe('CLAUDE.md')).toBe('editado-a-mao');

    expect((await gerador.gerar()).pulados).toEqual(['CLAUDE.md']);
    const comparacao = await gerador.comparar('CLAUDE.md');
    expect(comparacao.atual).toContain('Sempre responda em português.');
    expect(comparacao.esperado).not.toContain('Sempre responda em português.');

    await gerador.trazerParaFonte('CLAUDE.md');
    expect(await lerArq('.bayeux/adaptadores/claude-code/CLAUDE.md')).toContain('Sempre responda em português.');
    const claudeMd = await lerArq('CLAUDE.md');
    expect(claudeMd).toContain('Sempre responda em português.');
    expect(claudeMd.match(/@AGENTS\.md/g)).toHaveLength(1);
    expect(await estadoDe('CLAUDE.md')).toBe('ok');
  });

  it('agente editado à mão volta para o formato neutro, com o que não tem tradução nos extras', async () => {
    await gerador.gerar();
    const gerado = await lerArq('.claude/agents/revisor.md');
    await writeFile(join(raiz, '.claude/agents/revisor.md'), gerado.replace('model: sonnet', 'model: opus\ncolor: blue').replace('Sem elogios', 'Seja breve. Sem elogios'));
    await gerador.trazerParaFonte('.claude/agents/revisor.md');

    const fonte = separarFrontmatter(await lerArq('.bayeux/agentes/revisor.md'));
    expect(fonte.dados).toMatchObject({ nivel_modelo: 'grande', esforco: 'medio', ferramentas: ['leitura'] });
    expect(fonte.corpo).toContain('Seja breve.');
    expect(fonte.corpo).not.toContain('Gerado pelo Bayeux');
    expect(parse(await lerArq('.bayeux/adaptadores/claude-code/agentes/revisor.yaml'))).toEqual({ color: 'blue' });
    expect(await estadoDe('.claude/agents/revisor.md')).toBe('ok');
  });

  it('descartar a edição regenera o arquivo', async () => {
    await gerador.gerar();
    const original = await lerArq('.claudeignore');
    await writeFile(join(raiz, '.claudeignore'), 'lixo\n');
    await gerador.gerar({ sobrescrever: ['.claudeignore'] });
    expect(await lerArq('.claudeignore')).toBe(original);
  });

  it('fonte apagada remove o gerado; fonte inválida mantém o gerado e acusa o erro', async () => {
    await gerador.gerar();
    await rm(join(raiz, '.bayeux/agentes/testador.md'));
    await writeFile(join(raiz, '.bayeux/agentes/revisor.md'), '---\npapel: x\nmodelo: gpt-4\n---\n');
    const relatorio = await gerador.gerar();
    expect(relatorio.removidos).toEqual(['.claude/agents/testador.md']);
    expect(relatorio.erros).toEqual([{ caminho: '.bayeux/agentes/revisor.md', mensagem: expect.stringContaining('modelo') }]);
    expect(await lerArq('.claude/agents/revisor.md')).toContain('name: revisor');
    expect((await gerador.listar()).arquivos.find((a) => a.caminho === '.bayeux/agentes/revisor.md')?.erro).toBeDefined();
  });

  it('agente apagado não volta na geração seguinte', async () => {
    await gerador.gerar();
    await rm(join(raiz, '.bayeux/agentes/explore.md'));
    await gerador.gerar();
    await expect(lerArq('.bayeux/agentes/explore.md')).rejects.toThrow();
  });

  it('extras do claudeignore viram regras deny', async () => {
    await gerador.gerar();
    await writeFile(join(raiz, '.bayeux/adaptadores/claude-code/claudeignore'), '# meus\nbackups/\n*.sql\n');
    await gerador.gerar();
    expect(await lerArq('.claudeignore')).toContain('backups/');
    expect(JSON.parse(await lerArq('.claude/settings.json')).permissions.deny).toEqual(expect.arrayContaining(['Read(backups/**)', 'Read(*.sql)']));
  });
});

describe('salvar', () => {
  it('recusa gerados e fontes inválidas; salva e regenera', async () => {
    await gerador.gerar();
    await expect(gerador.salvar('CLAUDE.md', 'x')).rejects.toMatchObject({ status: 400 });
    await expect(gerador.salvar('package.json', '{}')).rejects.toMatchObject({ status: 400 });
    await expect(gerador.salvar('.bayeux/agentes/novo.md', '---\nnivel_modelo: medio\n---\n')).rejects.toMatchObject({ status: 422 });
    await expect(gerador.salvar('.bayeux/skills/nova/SKILL.md', '---\nname: outra\ndescription: x\n---\n')).rejects.toMatchObject({ status: 422 });
    await expect(gerador.salvar('.bayeux/adaptadores/claude-code/settings.json', '{')).rejects.toMatchObject({ status: 422 });

    const relatorio = await gerador.salvar('.bayeux/agentes/novo.md', '---\npapel: Faz algo\n---\nOi.\n');
    expect(relatorio?.criados).toEqual(['.claude/agents/novo.md']);
  });

  it('formulário do projeto.md', async () => {
    await gerador.gerar();
    expect(await gerador.lerFormulario()).toEqual({ oQueE: '', objetivo: '', publico: '' });
    const form = { oQueE: 'Uma loja.', objetivo: 'Vender.\n\nCom dois parágrafos.', publico: 'Pequenos lojistas.' };
    expect(await gerador.gravarFormulario(form)).toEqual(form);
    const md = await lerArq('.bayeux/projeto.md');
    expect(md).toContain('## Stack');
    expect(md).toContain('- nestjs 11');
  });
});

describe('arquivos de fora do Bayeux', () => {
  it('importa CLAUDE.md, agentes, skills e settings existentes', async () => {
    await escrever('CLAUDE.md', '# Regras\n\n@AGENTS.md\n\nUse pnpm.\n');
    await escrever('.claude/agents/Code Reviewer.md', '---\nname: code-reviewer\ndescription: Revisa\ntools: Read, Grep, Glob, mcp__github\nmodel: claude-opus-5-5\npermissionMode: plan\n---\nRevise.\n');
    await escrever('.claude/agents/revisor.md', '---\nname: revisor\ndescription: Meu revisor\nmodel: haiku\n---\nMeu.\n');
    await escrever('.claude/skills/deploy/SKILL.md', '---\ndescription: Faz deploy\n---\nPassos.\n');
    await escrever('.claude/skills/deploy/script.sh', 'echo oi\n');
    await escrever('.claude/settings.json', JSON.stringify({ permissions: { allow: ['Bash(pnpm test)'] }, model: 'sonnet' }));

    const relatorio = await gerador.gerar();
    expect(relatorio.erros).toEqual([]);
    expect(relatorio.importados.map((i) => i.de).sort()).toEqual(
      ['.claude/agents/Code Reviewer.md', '.claude/agents/revisor.md', '.claude/settings.json', '.claude/skills/deploy/', 'CLAUDE.md'].sort(),
    );

    expect(await lerArq('.bayeux/adaptadores/claude-code/CLAUDE.md')).toContain('Use pnpm.');
    expect(await lerArq('CLAUDE.md')).toContain('Use pnpm.');

    // O revisor do usuário vale; o inicial não o sobrescreve.
    expect(separarFrontmatter(await lerArq('.bayeux/agentes/revisor.md')).dados).toMatchObject({ papel: 'Meu revisor', nivel_modelo: 'pequeno' });
    expect(separarFrontmatter(await lerArq('.claude/agents/revisor.md')).dados).toMatchObject({ model: 'haiku', description: 'Meu revisor' });

    const reviewer = separarFrontmatter(await lerArq('.claude/agents/code-reviewer.md')).dados;
    expect(reviewer).toMatchObject({ name: 'code-reviewer', tools: 'Read, Grep, Glob, mcp__github', model: 'claude-opus-5-5', permissionMode: 'plan' });
    await expect(lerArq('.claude/agents/Code Reviewer.md')).rejects.toThrow();

    expect(await lerArq('.bayeux/skills/deploy/script.sh')).toBe('echo oi\n');
    expect(separarFrontmatter(await lerArq('.claude/skills/deploy/SKILL.md')).dados).toEqual({ description: 'Faz deploy', name: 'deploy' });

    const settings = JSON.parse(await lerArq('.claude/settings.json'));
    expect(settings).toMatchObject({ model: 'sonnet', permissions: { allow: ['Bash(pnpm test)'] } });
    expect(settings.permissions.deny).toContain('Read(node_modules/**)');

    expect((await gerador.listar()).arquivos.filter((a) => a.papel === 'gerado' && a.estado !== 'ok')).toEqual([]);
  });

  it('settings.json inválido não é importado nem sobrescrito', async () => {
    await escrever('.claude/settings.json', '{ quebrado');
    const relatorio = await gerador.gerar();
    expect(relatorio.erros[0]?.caminho).toBe('.claude/settings.json');
    expect(await lerArq('.claude/settings.json')).toBe('{ quebrado');
  });

  it('recusa caminhos que passam por link simbólico', async () => {
    const fora = await mkdtemp(join(tmpdir(), 'bayeux-fora-'));
    try {
      await symlink(fora, join(raiz, '.claude'));
      await expect(gerador.gerar()).rejects.toMatchObject({ status: 400 });
    } finally {
      await rm(fora, { recursive: true, force: true });
    }
  });
});

describe('tradução do formato neutro', () => {
  it('ida e volta sem perda para os agentes iniciais', () => {
    for (const [nome, neutro] of Object.entries(AGENTES_INICIAIS)) {
      const volta = deAgenteClaude(nome, paraAgenteClaude(nome, neutro));
      expect(volta.extras, nome).toEqual({});
      expect(separarFrontmatter(volta.neutro).dados).toEqual(separarFrontmatter(neutro).dados);
      expect(volta.neutro.trim()).toBe(neutro.trim());
    }
  });

  it('agente do Claude sem tools volta a herdar todas', () => {
    const { neutro, extras } = deAgenteClaude('livre', '---\nname: livre\ndescription: Faz tudo\n---\nOi.\n');
    expect(extras).toEqual({ tools: null });
    expect(separarFrontmatter(paraAgenteClaude('livre', neutro, extras)).dados).toEqual({
      name: 'livre',
      description: 'Faz tudo',
      model: 'sonnet',
      effort: 'medium',
    });
  });
});

describe('script do hook', () => {
  async function rodarHook(home: string, entrada: unknown): Promise<{ codigo: number | null; saida: string }> {
    const filho = spawn(process.execPath, [join(raiz, '.claude/hooks/bayeux-arquivo-alterado.mjs')], {
      env: { ...process.env, BAYEUX_HOME: home },
    });
    let saida = '';
    filho.stdout.on('data', (d) => (saida += d));
    filho.stderr.on('data', (d) => (saida += d));
    filho.stdin.end(JSON.stringify(entrada));
    const codigo = await new Promise<number | null>((ok) => filho.on('close', ok));
    return { codigo, saida };
  }

  it('sai com 0 e sem saída com o Bayeux fechado ou entrada estranha', async () => {
    await gerador.gerar();
    const home = join(raiz, 'home');
    expect(await rodarHook(home, { tool_input: { file_path: '/x/a.ts' } })).toEqual({ codigo: 0, saida: '' });
    expect(await rodarHook(home, 'nada')).toEqual({ codigo: 0, saida: '' });
  });

  it('avisa o daemon com o caminho absoluto do arquivo editado', async () => {
    await gerador.gerar();
    const recebidos: { auth?: string; corpo: string }[] = [];
    const servidor = createServer((req, res) => {
      let corpo = '';
      req.on('data', (d) => (corpo += d));
      req.on('end', () => {
        recebidos.push({ auth: req.headers.authorization, corpo });
        res.writeHead(202).end();
      });
    });
    await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
    try {
      const porta = (servidor.address() as { port: number }).port;
      const home = join(raiz, 'home');
      await escrever('home/daemon.json', JSON.stringify({ porta, token: 't'.repeat(40), pid: 1, versao: '0.3.0' }));
      const r = await rodarHook(home, { cwd: '/proj', tool_name: 'Edit', tool_input: { file_path: 'src/a.ts' } });
      expect(r).toEqual({ codigo: 0, saida: '' });
      expect(recebidos).toEqual([{ auth: `Bearer ${'t'.repeat(40)}`, corpo: JSON.stringify({ caminhos: ['/proj/src/a.ts'] }) }]);
    } finally {
      servidor.close();
    }
  });
});

describe('registro vindo do repositório', () => {
  it('ignora caminhos fora da lista de gerados (não apaga nada fora)', async () => {
    const fora = await mkdtemp(join(tmpdir(), 'bayeux-vitima-'));
    try {
      await writeFile(join(fora, 'alvo.txt'), 'x');
      await gerador.gerar();
      const registro = JSON.parse(await lerArq('.bayeux/gerados.json'));
      const rel = join('..', fora.split('/').pop()!, 'alvo.txt');
      registro.arquivos[rel] = { hash: 'x' };
      registro.arquivos['package.json'] = { hash: 'x' };
      registro.arquivos[join(fora, 'alvo.txt')] = { hash: 'x' };
      await escrever('package.json', '{}');
      await writeFile(join(raiz, '.bayeux/gerados.json'), JSON.stringify(registro));
      await gerador.gerar();
      expect(await readFile(join(fora, 'alvo.txt'), 'utf8')).toBe('x');
      expect(await lerArq('package.json')).toBe('{}');
    } finally {
      await rm(fora, { recursive: true, force: true });
    }
  });
});

describe('economia (v0.6)', () => {
  async function rodarFiltro(entrada: unknown): Promise<{ codigo: number | null; saida: string }> {
    const filho = spawn(process.execPath, [join(raiz, '.claude/hooks/bayeux-filtrar-saida.mjs')]);
    let saida = '';
    filho.stdout.on('data', (d) => (saida += d));
    filho.stderr.on('data', (d) => (saida += d));
    filho.stdin.end(typeof entrada === 'string' ? entrada : JSON.stringify(entrada));
    const codigo = await new Promise<number | null>((ok) => filho.on('close', ok));
    return { codigo, saida };
  }

  it('regra com escopo: .bayeux/regras vira .claude/rules com paths e aparece no AGENTS.md', async () => {
    await gerador.gerar();
    await escrever('.bayeux/regras/frontend.md', '---\ndescricao: Convenções da interface\ncaminhos:\n  - apps/web/**\n---\n\nUse só tokens CSS.\n');
    const relatorio = await gerador.gerar();
    expect(relatorio.criados).toContain('.claude/rules/frontend.md');
    const gerada = await lerArq('.claude/rules/frontend.md');
    const { dados: cab, corpo } = separarFrontmatter(gerada);
    expect(cab).toEqual({ description: 'Convenções da interface', paths: ['apps/web/**'] });
    expect(corpo).toMatch(/Gerado pelo Bayeux a partir de \.bayeux\/regras\/frontend\.md/);
    expect(corpo).toMatch(/Use só tokens CSS\./);
    expect(await lerArq('AGENTS.md')).toMatch(/Regras com escopo em `\.bayeux\/regras\/`: `frontend` \(`apps\/web\/\*\*`\)/);
    expect((await gerador.listar()).arquivos).toContainEqual(expect.objectContaining({ caminho: '.bayeux/regras/frontend.md', grupo: 'regras' }));

    // Sem caminhos: fonte inválida, o gerado fica e o erro aparece.
    await escrever('.bayeux/regras/frontend.md', '---\ndescricao: x\n---\n\ncorpo\n');
    const comErro = await gerador.gerar();
    expect(comErro.erros).toEqual([{ caminho: '.bayeux/regras/frontend.md', mensagem: expect.stringMatching(/caminhos/) }]);
    await expect(gerador.salvar('.bayeux/regras/outra.md', 'sem cabeçalho')).rejects.toMatchObject({
      response: { mensagem: expect.stringMatching(/cabeçalho/) },
    });

    // Regra de fora do Bayeux é importada para a fonte.
    await escrever('.claude/rules/api.md', '---\npaths:\n  - apps/daemon/**\n---\n\nRotas em português.\n');
    const importada = await gerador.gerar();
    expect(importada.importados).toContainEqual({ de: '.claude/rules/api.md', para: '.bayeux/regras/api.md' });
    expect(separarFrontmatter(await lerArq('.bayeux/regras/api.md')).dados).toEqual({ caminhos: ['apps/daemon/**'] });
  });

  it('hook que filtra saída: ligado por padrão no settings.json, desligável no bayeux.json', async () => {
    await gerador.gerar();
    const settings = JSON.parse(await lerArq('.claude/settings.json'));
    expect(settings.hooks.PostToolUse[1]).toEqual({
      matcher: 'Bash',
      hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/bayeux-filtrar-saida.mjs"', timeout: 10 }],
    });
    await escrever('.bayeux/bayeux.json', JSON.stringify({ filtrarSaidas: false }));
    const r = await gerador.gerar();
    expect(r.removidos).toContain('.claude/hooks/bayeux-filtrar-saida.mjs');
    expect(JSON.parse(await lerArq('.claude/settings.json')).hooks.PostToolUse).toHaveLength(1);
  });

  it('saída longa vira erros e as últimas linhas; curta ou estranha fica como está', async () => {
    await gerador.gerar();
    const linhas = Array.from({ length: 200 }, (_, i) => (i === 50 ? 'Error: falhou o teste X' : `linha ${i}`));
    const r = await rodarFiltro({ tool_name: 'Bash', tool_response: { stdout: linhas.join('\n'), stderr: '' } });
    expect(r.codigo).toBe(0);
    const saida = JSON.parse(r.saida).hookSpecificOutput;
    expect(saida.hookEventName).toBe('PostToolUse');
    const texto: string = saida.updatedToolOutput;
    expect(texto).toMatch(/^\[Saída encurtada pelo Bayeux: 200 linhas/);
    expect(texto).toContain('linha 48\nlinha 49\nError: falhou o teste X\nlinha 51\nlinha 52');
    expect(texto).toContain('linha 160\n');
    expect(texto).toContain('linha 199');
    expect(texto).not.toContain('linha 100\n');
    expect(texto).toMatch(/\[… 107 linhas omitidas pelo Bayeux …\]/);

    expect(await rodarFiltro({ tool_name: 'Bash', tool_response: { stdout: 'ok\n', stderr: '' } })).toEqual({ codigo: 0, saida: '' });
    expect(await rodarFiltro({ tool_name: 'Read', tool_response: linhas.join('\n') })).toEqual({ codigo: 0, saida: '' });
    expect(await rodarFiltro('lixo')).toEqual({ codigo: 0, saida: '' });
  });
});
