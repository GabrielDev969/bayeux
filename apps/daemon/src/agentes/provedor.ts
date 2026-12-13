import { ClaudeCodeProvider, FakeProvider, ROTEIRO_PADRAO, type AIProvider } from '@bayeux/providers';

export const PROVEDOR = Symbol('PROVEDOR');

/**
 * Provedor do daemon. `BAYEUX_PROVEDOR=fake` usa o agente simulado (testes e2e, sem gastar tokens);
 * `BAYEUX_FAKE_ATRASO_MS` desacelera o roteiro para a interface mostrar cada passo.
 */
export function criarProvedor(env: NodeJS.ProcessEnv = process.env): AIProvider {
  if (env.BAYEUX_PROVEDOR === 'fake') {
    const atraso = Number(env.BAYEUX_FAKE_ATRASO_MS ?? 0);
    return new FakeProvider(ROTEIRO_PADRAO, Number.isFinite(atraso) && atraso > 0 ? atraso : 0);
  }
  return new ClaudeCodeProvider();
}
