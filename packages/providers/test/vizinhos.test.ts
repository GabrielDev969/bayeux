import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  citaComLimite,
  citaVizinho,
  configuracoesComVizinhos,
  decisaoDoGancho,
  ganchoDosVizinhos,
  negarNoVizinho,
  palavrasDoComando,
  regraLembradaLibera,
  type Vizinhos,
} from '../src/index.js';

let tmp: string;
let v: Vizinhos;
let eu: string;
let vizinho: string;

beforeEach(async () => {
  // Caminho com espaço, como `/Volumes/Volume 1TB/...`.
  tmp = await realpath(await mkdtemp(join(tmpdir(), 'bayeux viz ')));
  eu = join(tmp, 'Wave Front');
  vizinho = join(tmp, 'Painel Wave', 'wave-backend-next');
  await mkdir(join(eu, 'src'), { recursive: true });
  await mkdir(join(vizinho, 'src'), { recursive: true });
  v = { pastas: [vizinho], cwd: eu };
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('vizinhos só para leitura', () => {
  it('nega comando que escreve no vizinho, com aspas, barra invertida, caminho relativo ou link', async () => {
    expect(negarNoVizinho('Bash', { command: `touch "${vizinho}/x"` }, v)).toContain('só para leitura');
    expect(negarNoVizinho('Bash', { command: `touch ${vizinho.replace(/ /g, '\\ ')}/x` }, v)).not.toBeNull();
    expect(negarNoVizinho('Bash', { command: "cd '../Painel Wave/wave-backend-next' && rm -rf src" }, v)).not.toBeNull();
    await symlink(vizinho, join(eu, 'atalho'));
    expect(negarNoVizinho('Bash', { command: 'echo oi > atalho/a.txt' }, v)).not.toBeNull();
    expect(negarNoVizinho('Bash', { command: 'pnpm test' }, v)).toBeNull();
  });

  it('git -C no vizinho é negado mesmo com Bash(git:*) lembrado', () => {
    const entrada = { command: `git -C "${vizinho}" commit -am x` };
    const lembradas = [{ ferramenta: 'Bash', conteudo: 'git:*' }];
    expect(negarNoVizinho('Bash', entrada, v)).not.toBeNull();
    expect(regraLembradaLibera(lembradas, 'Bash', { command: 'git commit -am x' }, v)).toBe(true);
    expect(regraLembradaLibera(lembradas, 'Bash', entrada, v)).toBe(false);
    expect(citaVizinho('Bash', { command: 'git status' }, v)).toBe(false);
  });

  it('Edit e Write no vizinho são negados (também pelo blockedPath); na própria pasta, não', () => {
    expect(negarNoVizinho('Edit', { file_path: join(vizinho, 'src', 'a.ts') }, v)).not.toBeNull();
    expect(negarNoVizinho('Write', { file_path: join(vizinho, 'novo', 'b.ts') }, v)).not.toBeNull();
    expect(negarNoVizinho('NotebookEdit', { notebook_path: join(vizinho, 'n.ipynb') }, v)).not.toBeNull();
    expect(negarNoVizinho('Edit', { file_path: 'x' }, v, join(vizinho, 'src'))).not.toBeNull();
    expect(negarNoVizinho('Edit', { file_path: join(eu, 'src', 'a.ts') }, v)).toBeNull();
    expect(negarNoVizinho('Write', { file_path: 'src/novo.ts' }, v)).toBeNull();
  });

  it('ler o vizinho pode; sem vizinhos, nada muda', () => {
    expect(negarNoVizinho('Read', { file_path: join(vizinho, 'src', 'a.ts') }, v)).toBeNull();
    expect(negarNoVizinho('Grep', { pattern: 'x', path: vizinho }, v)).toBeNull();
    expect(negarNoVizinho('Bash', { command: `touch "${vizinho}/x"` }, undefined)).toBeNull();
  });

  it('regras: leitura liberada e escrita negada no vizinho, caminho absoluto com espaço', () => {
    const c = configuracoesComVizinhos({ permissions: { deny: ['Bash(rm:*)'] } }, [vizinho]) as { permissions: { allow: string[]; deny: string[] } };
    expect(c.permissions.allow).toEqual([`Read(/${vizinho}/**)`]);
    expect(c.permissions.deny).toEqual(['Bash(rm:*)', `Edit(/${vizinho}/**)`, `Write(/${vizinho}/**)`, `NotebookEdit(/${vizinho}/**)`]);
  });

  it('comando com alcance indireto pergunta (gancho em todo modo) e regra lembrada não o libera', async () => {
    const bash = (command: string) => decisaoDoGancho('Bash', { command }, v);
    for (const c of ['cd .. && touch x', 'pushd /tmp', 'echo $HOME', 'echo ${X}', 'touch `pwd`/x', 'cat $(ls)', 'ls *.ts', 'rm src/?.ts', 'touch ../x', 'eval "touch x"', 'sh -c "touch x"', 'bash -lc "touch x"', 'find . | xargs rm', 'python3 -c "open(1)"', 'node -e "1"', 'find src -exec rm {} ;']) {
      expect(bash(c)?.decisao, c).toBe('ask');
      expect(regraLembradaLibera([{ ferramenta: 'Bash', conteudo: c }], 'Bash', { command: c }, v), c).toBe(false);
    }
    expect(bash(`touch "${vizinho}/x"`)?.decisao).toBe('deny');
    expect(bash('pnpm test')).toBeNull();
    expect(bash('git status')).toBeNull();
    expect(regraLembradaLibera([{ ferramenta: 'Bash', conteudo: 'pnpm test:*' }], 'Bash', { command: 'pnpm test --run' }, v)).toBe(true);

    const gancho = ganchoDosVizinhos(v)!;
    expect(await gancho({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'cd .. && touch x' } })).toMatchObject({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask' },
    });
    expect(await gancho({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'pnpm test' } })).toEqual({});
    // Projeto de um repositório só (sem vizinhos): nenhum gancho, nada muda.
    expect(ganchoDosVizinhos(undefined)).toBeUndefined();
    expect(ganchoDosVizinhos({ pastas: [], cwd: eu })).toBeUndefined();
    expect(regraLembradaLibera([{ ferramenta: 'Bash', conteudo: 'ls *.ts' }], 'Bash', { command: 'ls *.ts' }, undefined)).toBe(true);
  });

  it('o caminho do vizinho só casa inteiro', () => {
    expect(citaComLimite('ls /ws/api-gateway/src', '/ws/api')).toBe(false);
    expect(citaComLimite('ls /outro/ws/api', '/ws/api')).toBe(false);
    expect(citaComLimite('ls /ws/api', '/ws/api')).toBe(true);
    expect(citaComLimite('ls "/ws/api/x"', '/ws/api')).toBe(true);
    expect(citaComLimite('git -C=/ws/api status', '/ws/api')).toBe(true);
    for (const c of ['tar -C/ws/api x', 'make -C/ws/api', 'cp a -t/ws/api', 'ls --dir=/ws/api', 'gcc -o/ws/api/x a.c']) expect(citaComLimite(c, '/ws/api'), c).toBe(true);
    expect(citaComLimite('ls x/ws/api', '/ws/api')).toBe(false);
    expect(negarNoVizinho('Bash', { command: `tar -C${vizinho} -xf a.tar` }, v)).not.toBeNull();
    expect(negarNoVizinho('Bash', { command: `make --directory=${vizinho}` }, v)).not.toBeNull();
    const gateway = `${vizinho}-gateway`;
    expect(negarNoVizinho('Bash', { command: `touch ${gateway}/x` }, v)).toBeNull();
  });

  it('separa as palavras do shell como o shell', () => {
    expect(palavrasDoComando(`git -C "a b" commit --file='c d'&&ls x\\ y`)).toEqual(['git', '-C', 'a b', 'commit', '--file', 'c d', 'ls', 'x y']);
  });
});
