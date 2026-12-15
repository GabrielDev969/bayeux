import { dadosDoProjeto } from '../src/projetos/dados';
import { CabecalhoAgenteClaude, CabecalhoSkill, RegistroGerados } from '@bayeux/core';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { deAgenteClaude, paraAgenteClaude } from '../src/instrucoes/claude-code';
import { GeradorInstrucoes, mesmoArquivo } from '../src/instrucoes/gerador';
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
  gerador = new GeradorInstrucoes(raiz, dadosDoProjeto({ caminho: raiz }), async () => dados);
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
  const existe = (c: string) => lerArq(c).then(() => true, () => false);
  const REVISOR = '---\nname: code-reviewer\ndescription: Revisa\ntools: Read, Grep\n---\nRevise.\n';

  it('mantém CLAUDE.md de fora e acrescenta só o trecho do Bayeux', async () => {
    await escrever('CLAUDE.md', '# Minhas regras\n\nNunca use any.\n');
    const r = await gerador.gerar();
    const texto = await lerArq('CLAUDE.md');
    expect(texto.startsWith('# Minhas regras\n\nNunca use any.\n')).toBe(true);
    expect(texto).toContain('<!-- bayeux:inicio claude-code -->');
    expect(texto).toContain('@AGENTS.md');
    expect(texto).toContain('<!-- bayeux:fim claude-code -->');
    expect(r.importados).toEqual([]);
    expect(await lerArq('.bayeux/adaptadores/claude-code/CLAUDE.md')).not.toContain('Nunca use any');
    expect(RegistroGerados.parse(JSON.parse(await lerArq('.bayeux/gerados.json'))).arquivos['CLAUDE.md']).toMatchObject({ trecho: true });
    expect(await estadoDe('CLAUDE.md')).toBe('ok');
  });

  it('editar fora do trecho não bloqueia a atualização do trecho', async () => {
    await escrever('CLAUDE.md', '# Minhas regras\n');
    await gerador.gerar();
    await escrever('CLAUDE.md', `# Outro topo\n\n${(await lerArq('CLAUDE.md')).split('\n\n').slice(1).join('\n\n')}`);
    expect(await estadoDe('CLAUDE.md')).toBe('ok');
    await escrever('.bayeux/adaptadores/claude-code/CLAUDE.md', 'Use pnpm sempre.\n');
    const r = await gerador.gerar();
    expect(r.pulados).toEqual([]);
    const texto = await lerArq('CLAUDE.md');
    expect(texto.startsWith('# Outro topo')).toBe(true);
    expect(texto).toContain('Use pnpm sempre.');
  });

  it('editar o trecho à mão é protegido como qualquer gerado', async () => {
    await escrever('CLAUDE.md', '# Minhas regras\n');
    await gerador.gerar();
    await escrever('CLAUDE.md', (await lerArq('CLAUDE.md')).replace('@AGENTS.md', '@AGENTS.md\nmeu extra'));
    expect(await estadoDe('CLAUDE.md')).toBe('editado-a-mao');
    expect((await gerador.gerar()).pulados).toContain('CLAUDE.md');
  });

  it('agentes, regras e skills de fora ficam intocados e vão para preservados', async () => {
    const skill = '---\ndescription: Minha\n---\nPassos.\n';
    await escrever('.claude/agents/Code Reviewer.md', REVISOR);
    await escrever('.claude/rules/estilo.md', '# Estilo\n');
    await escrever('.claude/skills/minha/SKILL.md', skill);
    const r = await gerador.gerar();
    expect(await lerArq('.claude/agents/Code Reviewer.md')).toBe(REVISOR);
    expect(await lerArq('.claude/rules/estilo.md')).toBe('# Estilo\n');
    expect(await lerArq('.claude/skills/minha/SKILL.md')).toBe(skill);
    expect(r.preservados).toEqual(
      expect.arrayContaining(['.claude/agents/Code Reviewer.md', '.claude/rules/estilo.md', '.claude/skills/minha/SKILL.md']),
    );
    expect(r.removidos).toEqual([]);
    expect(r.importados).toEqual([]);
    expect(await existe('.bayeux/agentes/code-reviewer.md')).toBe(false);
  });

  it('.claudeignore e settings.json de fora ficam como estão', async () => {
    await escrever('.claudeignore', 'segredo/\n');
    await escrever('.claude/settings.json', JSON.stringify({ model: 'sonnet' }));
    const r = await gerador.gerar();
    expect(await lerArq('.claudeignore')).toBe('segredo/\n');
    expect(JSON.parse(await lerArq('.claude/settings.json'))).toEqual({ model: 'sonnet' });
    expect(r.preservados).toEqual(expect.arrayContaining(['.claudeignore', '.claude/settings.json']));
    expect(r.importados).toEqual([]);
  });

  it('gerado com o mesmo caminho de um arquivo de fora não sobrescreve', async () => {
    await gerador.gerar();
    await escrever('.bayeux/skills/minha/SKILL.md', '---\nname: minha\ndescription: Do Bayeux\n---\nA.\n');
    await escrever('.claude/skills/minha/SKILL.md', '---\ndescription: De fora\n---\nB.\n');
    const r = await gerador.gerar();
    expect(await lerArq('.claude/skills/minha/SKILL.md')).toContain('De fora');
    expect(r.preservados).toContain('.claude/skills/minha/SKILL.md');
    expect(r.criados).not.toContain('.claude/skills/minha/SKILL.md');
  });

  it('listar mostra os itens de fora com estado de-fora e o AGENTS.md os cita', async () => {
    await escrever('.claude/agents/Code Reviewer.md', REVISOR);
    await escrever('.claude/rules/estilo.md', '# Estilo\n');
    await gerador.gerar();
    expect(await estadoDe('.claude/agents/Code Reviewer.md')).toBe('de-fora');
    expect(await estadoDe('.claude/rules/estilo.md')).toBe('de-fora');
    expect(await estadoDe('.claude/agents/explore.md')).toBe('ok');
    expect(await lerArq('AGENTS.md')).toContain('Code Reviewer');
  });

  it('assumir importa o item para a fonte e passa a gerá-lo', async () => {
    await escrever('.claude/rules/estilo.md', '# Estilo\n');
    await gerador.gerar();
    const r = await gerador.assumir('.claude/rules/estilo.md');
    expect(await existe('.bayeux/regras/estilo.md')).toBe(true);
    expect(r.importados.map((i) => i.de)).toContain('.claude/rules/estilo.md');
    expect(await estadoDe('.claude/rules/estilo.md')).toBe('ok');
    expect(await lerArq('.claude/rules/estilo.md')).toContain('Gerado pelo Bayeux');
  });

  it('assumir o CLAUDE.md leva o texto do usuário para os extras e passa a gerá-lo inteiro', async () => {
    await escrever('CLAUDE.md', '# Minhas regras\n\nNunca use any.\n');
    await gerador.gerar();
    await gerador.assumir('CLAUDE.md');
    expect(await lerArq('.bayeux/adaptadores/claude-code/CLAUDE.md')).toContain('Nunca use any.');
    expect(await lerArq('CLAUDE.md')).toContain('Gerado pelo Bayeux');
    expect(RegistroGerados.parse(JSON.parse(await lerArq('.bayeux/gerados.json'))).arquivos['CLAUDE.md']?.trecho).toBeUndefined();
  });

  it('assumir item renomeado: o original sai, vira o gerado, e assumir de novo é recusado', async () => {
    await escrever('.claude/agents/Code Reviewer.md', REVISOR);
    await gerador.gerar();
    const previa = await gerador.previaAssumir('.claude/agents/Code Reviewer.md');
    expect(previa).toMatchObject({ atual: REVISOR, caminhoGerado: '.claude/agents/code-reviewer.md' });
    expect(previa.gerado).toContain('Gerado pelo Bayeux');
    expect(await existe('.bayeux/agentes/code-reviewer.md')).toBe(false);
    const r = await gerador.assumir('.claude/agents/Code Reviewer.md');
    expect(r.removidos).toContain('.claude/agents/Code Reviewer.md');
    expect(await existe('.claude/agents/Code Reviewer.md')).toBe(false);
    expect(await estadoDe('.claude/agents/code-reviewer.md')).toBe('ok');
    await expect(gerador.assumir('.claude/agents/Code Reviewer.md')).rejects.toMatchObject({ status: 400 });
  });

  // Disco sem diferença de caixa (APFS padrão do macOS): `Wave/` e `wave/` são a mesma pasta.
  it('assumir item que só muda de caixa num disco sem diferença de caixa não apaga o arquivo', async (ctx) => {
    await escrever('.claude/skills/Wave/SKILL.md', '---\ndescription: Onda\n---\nCorpo.\n');
    await escrever('.claude/skills/Wave/x.sh', 'echo oi\n');
    await escrever('.claude/agents/Auditor.md', '---\nname: Auditor\ndescription: Audita\n---\nAudite.\n');
    if (!(await existe('.claude/skills/wave/x.sh'))) {
      ctx.skip('o disco do teste diferencia maiúsculas: o caso só acontece em disco sem diferença de caixa');
      return;
    }
    await gerador.gerar();
    const skill = await gerador.assumir('.claude/skills/Wave/SKILL.md');
    expect(skill.removidos).toEqual([]);
    expect(await lerArq('.claude/skills/wave/x.sh')).toBe('echo oi\n');
    expect(await lerArq('.claude/skills/wave/SKILL.md')).toContain('Gerado pelo Bayeux');
    expect(await readdir(join(raiz, '.claude/skills'))).toContain('wave');
    expect(await estadoDe('.claude/skills/wave/x.sh')).toBe('ok');

    const agente = await gerador.assumir('.claude/agents/Auditor.md');
    expect(agente.removidos).toEqual([]);
    expect(await lerArq('.claude/agents/auditor.md')).toContain('Gerado pelo Bayeux');
    expect(await readdir(join(raiz, '.claude/agents'))).toContain('auditor.md');
    expect(await estadoDe('.claude/agents/auditor.md')).toBe('ok');
    expect((await gerador.listar()).arquivos.filter((a) => a.estado === 'de-fora')).toEqual([]);
    // Gerar de novo não apaga nem pula nada.
    const r = await gerador.gerar();
    expect(r.removidos).toEqual([]);
    expect(await lerArq('.claude/agents/auditor.md')).toContain('Gerado pelo Bayeux');
    expect(await lerArq('.claude/skills/wave/x.sh')).toBe('echo oi\n');
  });

  it('assumir com nome já usado na fonte é recusado sem criar cópia -N', async () => {
    await escrever('.claude/agents/revisor.md', '---\nname: revisor\ndescription: Meu\n---\nMeu.\n');
    await gerador.gerar();
    await expect(gerador.assumir('.claude/agents/revisor.md')).rejects.toMatchObject({ status: 409 });
    await expect(gerador.previaAssumir('.claude/agents/revisor.md')).rejects.toMatchObject({ status: 409 });
    expect(await existe('.bayeux/agentes/revisor-2.md')).toBe(false);
    expect(await estadoDe('.claude/agents/revisor.md')).toBe('de-fora');
  });

  it('CLAUDE.md em modo trecho é sinalizado e a prévia mostra o arquivo inteiro que seria gerado', async () => {
    await escrever('CLAUDE.md', '# Minhas regras\n\nNunca use any.\n');
    await gerador.gerar();
    expect((await gerador.listar()).arquivos.find((a) => a.caminho === 'CLAUDE.md')?.emTrecho).toBe(true);
    expect((await gerador.ler('CLAUDE.md')).emTrecho).toBe(true);
    const previa = await gerador.previaAssumir('CLAUDE.md');
    expect(previa.gerado).toContain('Gerado pelo Bayeux');
    expect(previa.gerado).toContain('Nunca use any.');
    expect(await lerArq('CLAUDE.md')).toBe(previa.atual);
  });

  it('arquivo de fora igual ao que o Bayeux geraria continua de fora (não é registrado)', async () => {
    await gerador.gerar();
    await escrever('.bayeux/skills/x/SKILL.md', '---\nname: x\ndescription: X\n---\nCorpo.\n');
    await escrever('.bayeux/skills/x/script.sh', 'echo oi\n');
    await escrever('.claude/skills/x/script.sh', 'echo oi\n');
    const r = await gerador.gerar();
    expect(r.preservados).toContain('.claude/skills/x/script.sh');
    expect(JSON.parse(await lerArq('.bayeux/gerados.json')).arquivos['.claude/skills/x/script.sh']).toBeUndefined();
    expect(await estadoDe('.claude/skills/x/script.sh')).toBe('de-fora');
  });

  it('trazer para a fonte sem os marcadores no CLAUDE.md não copia o arquivo inteiro para os extras', async () => {
    await escrever('CLAUDE.md', '# Minhas regras\n');
    await gerador.gerar();
    await escrever('CLAUDE.md', 'Só texto meu, sem marcadores.\n');
    await gerador.trazerParaFonte('CLAUDE.md');
    expect(await lerArq('.bayeux/adaptadores/claude-code/CLAUDE.md')).not.toContain('Só texto meu');
    expect(await lerArq('CLAUDE.md')).toContain('Só texto meu');
    expect(await lerArq('CLAUDE.md')).toContain('<!-- bayeux:inicio claude-code -->');
  });

  it('assumir recusa o que não é de fora', async () => {
    await gerador.gerar();
    await expect(gerador.assumir('.claude/agents/explore.md')).rejects.toMatchObject({ status: 400 });
  });

  it('settings.json inválido de fora não é sobrescrito nem assumido', async () => {
    await escrever('.claude/settings.json', '{ quebrado');
    const relatorio = await gerador.gerar();
    expect(relatorio.preservados).toContain('.claude/settings.json');
    expect(await lerArq('.claude/settings.json')).toBe('{ quebrado');
    await expect(gerador.assumir('.claude/settings.json')).rejects.toMatchObject({ status: 422 });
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

    // Regra de fora do Bayeux fica como está; só vai para a fonte quando o usuário a assume.
    await escrever('.claude/rules/api.md', '---\npaths:\n  - apps/daemon/**\n---\n\nRotas em português.\n');
    const fora = await gerador.gerar();
    expect(fora.importados).toEqual([]);
    expect(fora.preservados).toContain('.claude/rules/api.md');
    expect(await lerArq('AGENTS.md')).toContain('`api` (`apps/daemon/**`)');
    const importada = await gerador.assumir('.claude/rules/api.md');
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

describe('mesmoArquivo (assumir em disco sem diferença de caixa)', () => {
  const a = { dev: 1, ino: 10 };
  it('mesmo caminho é o mesmo arquivo', () => {
    expect(mesmoArquivo('.claude/agents/x.md', '.claude/agents/x.md', null, null)).toBe(true);
  });
  it('só a caixa muda e o inode é o mesmo: mesmo arquivo', () => {
    expect(mesmoArquivo('.claude/skills/Wave', '.claude/skills/wave', a, { ...a })).toBe(true);
  });
  it('só a caixa muda mas são arquivos diferentes (disco que diferencia caixa): não é', () => {
    expect(mesmoArquivo('.claude/skills/Wave', '.claude/skills/wave', a, { dev: 1, ino: 11 })).toBe(false);
    expect(mesmoArquivo('.claude/skills/Wave', '.claude/skills/wave', a, null)).toBe(false);
  });
  it('nomes diferentes nunca são o mesmo arquivo, mesmo com o mesmo inode', () => {
    expect(mesmoArquivo('.claude/agents/Code Reviewer.md', '.claude/agents/code-reviewer.md', a, { ...a })).toBe(false);
  });
});
