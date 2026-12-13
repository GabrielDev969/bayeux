import { describe, expect, it } from 'vitest';
import { ambienteDaConta, aplicarAmbiente, lerStatusLogin } from '../src/contas.js';

describe('ambienteDaConta', () => {
  it('login padrão não muda nada no ambiente', () => {
    expect(ambienteDaConta({ tipo: 'claude-padrao' })).toEqual({});
  });

  it('assinatura usa o perfil e tira credenciais herdadas', () => {
    const amb = ambienteDaConta({ tipo: 'claude-assinatura', perfil: '/b/contas/pessoal/claude' });
    const final = aplicarAmbiente({ PATH: '/bin', ANTHROPIC_API_KEY: 'sk-herdada', CLAUDE_CONFIG_DIR: '/outro' }, amb);
    expect(final).toEqual({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/b/contas/pessoal/claude' });
  });

  it('conta de API leva a chave só para a sessão, com perfil próprio', () => {
    const amb = ambienteDaConta({ tipo: 'anthropic-api', perfil: '/b/contas/api/claude', chave: 'sk-ant-xyz' });
    expect(aplicarAmbiente({ PATH: '/bin' }, amb)).toEqual({
      PATH: '/bin',
      CLAUDE_CONFIG_DIR: '/b/contas/api/claude',
      ANTHROPIC_API_KEY: 'sk-ant-xyz',
    });
  });

  it('recusa conta sem perfil ou API sem chave', () => {
    expect(() => ambienteDaConta({ tipo: 'claude-assinatura' })).toThrow(/perfil/);
    expect(() => ambienteDaConta({ tipo: 'anthropic-api', perfil: '/p' })).toThrow(/cofre/);
  });
});

describe('lerStatusLogin', () => {
  it('lê só os campos mostrados', () => {
    const saida = JSON.stringify({
      loggedIn: true,
      authMethod: 'claude.ai',
      email: 'pessoa@exemplo.com',
      subscriptionType: 'pro',
      orgName: 'Org',
      storedClaudeAiLogin: 'segredo-que-nao-sai',
    });
    expect(lerStatusLogin(saida)).toEqual({ logado: true, email: 'pessoa@exemplo.com', plano: 'pro', organizacao: 'Org' });
  });

  it('sem login', () => {
    expect(lerStatusLogin('{"loggedIn":false}')).toEqual({ logado: false, email: null, plano: null, organizacao: null });
  });
});
