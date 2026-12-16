import { delimiter, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ambienteDaSessao, GH_HOST_SEM_CREDENCIAL, type OpcoesSessao } from '../src/index.js';

/** `gh` só de leitura (v0.15): a sessão do agente não recebe credencial do GitHub e o `gh` do PATH é o do Bayeux. */

const GH = {
  bin: join('/bayeux', 'bin', 'gh'),
  configVazia: join('/bayeux', 'gh-vazio'),
  url: 'http://127.0.0.1:4321',
  token: 'token-da-sessao',
  configDoDaemon: join('/bayeux', 'gh-daemon'),
};

const opcoes = (extra: Partial<OpcoesSessao> = {}): OpcoesSessao => ({
  cwd: '/projeto',
  pastaTarefa: '.',
  modo: 'perguntar',
  promptSistema: '',
  ferramentas: [],
  regrasPermissao: [],
  ...extra,
});

const ENV = {
  PATH: ['/usr/local/bin', '/usr/bin'].join(delimiter),
  HOME: '/home/u',
  GH_TOKEN: 'ghp_do_usuario',
  GITHUB_TOKEN: 'ghp_do_usuario_2',
  GH_ENTERPRISE_TOKEN: 'ghe_do_usuario',
  GITHUB_ENTERPRISE_TOKEN: 'ghe_do_usuario_2',
  GH_CONFIG_DIR: '/home/u/.config/gh',
  GH_REPO: 'outra/coisa',
  GH_HOST: 'github.com',
  OUTRA: 'fica',
};

describe('ambienteDaSessao', () => {
  it('remove GH_TOKEN, GITHUB_TOKEN, GH_ENTERPRISE_TOKEN e todo GH_* herdado', () => {
    const env = ambienteDaSessao(opcoes({ negarGithub: { comProcesso: false }, ghLeitura: GH }), ENV);
    for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GH_REPO']) expect(env, k).not.toHaveProperty(k);
    expect(env.OUTRA).toBe('fica');
    expect(env.HOME).toBe('/home/u');
  });

  it('remove os tokens mesmo sem o gh só de leitura (a sessão nunca recebe a credencial do usuário)', () => {
    const env = ambienteDaSessao(opcoes(), ENV);
    for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GH_CONFIG_DIR']) expect(env, k).not.toHaveProperty(k);
  });

  it('define GH_CONFIG_DIR vazio, GH_PROMPT_DISABLED, o PATH começando pelo gh do Bayeux, a URL e o token da sessão', () => {
    const env = ambienteDaSessao(opcoes({ negarGithub: { comProcesso: false }, ghLeitura: GH }), ENV);
    expect(env.GH_CONFIG_DIR).toBe(GH.configVazia);
    expect(env.GH_PROMPT_DISABLED).toBe('1');
    expect(env.PATH!.split(delimiter)[0]).toBe(dirname(GH.bin));
    expect(env.PATH).toBe([dirname(GH.bin), ENV.PATH].join(delimiter));
    expect(env.BAYEUX_GH_URL).toBe(GH.url);
    expect(env.BAYEUX_GH_SESSAO).toBe(GH.token);
  });

  it('mantém a barreira do push com negarGithub e as variáveis da conta', () => {
    const env = ambienteDaSessao(opcoes({ negarGithub: { comProcesso: true }, ghLeitura: GH, ambiente: { CLAUDE_CONFIG_DIR: '/contas/x' } }), ENV);
    expect(env).toMatchObject({ GIT_CONFIG_KEY_0: expect.stringContaining('pushInsteadOf') });
    expect(env.CLAUDE_CONFIG_DIR).toBe('/contas/x');
  });

  it('a conta não traz token do GitHub de volta', () => {
    const env = ambienteDaSessao(opcoes({ ghLeitura: GH, ambiente: { GH_TOKEN: 'x', GITHUB_TOKEN: 'y' } }), ENV);
    expect(env).not.toHaveProperty('GH_TOKEN');
    expect(env).not.toHaveProperty('GITHUB_TOKEN');
  });

  it('GH_HOST inválido: um gh de verdade alcançado pelo PATH não usa a credencial do github.com do Keychain', () => {
    expect(GH_HOST_SEM_CREDENCIAL).toBe('bayeux-sem-credencial.invalid');
    expect(ambienteDaSessao(opcoes({ ghLeitura: GH }), ENV).GH_HOST).toBe(GH_HOST_SEM_CREDENCIAL);
    // Mesmo sem o gh só de leitura, e mesmo com GH_HOST herdado ou vindo da conta.
    expect(ambienteDaSessao(opcoes({ ambiente: { GH_HOST: 'github.com' } }), ENV).GH_HOST).toBe(GH_HOST_SEM_CREDENCIAL);
  });

  it('PATH do Windows (Path) também começa pelo gh do Bayeux', () => {
    const { PATH, ...semPath } = ENV;
    const env = ambienteDaSessao(opcoes({ ghLeitura: GH }), { ...semPath, Path: PATH });
    expect(env.Path!.split(delimiter)[0]).toBe(dirname(GH.bin));
    expect(env).not.toHaveProperty('PATH');
  });
});
