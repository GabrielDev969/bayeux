// Verificação técnica da v0.5: as sessões do Agent SDK expõem os limites de uso (5 horas e semanal)?
// Roda uma sessão mínima com o login padrão do Claude Code (uma chamada pequena com Haiku) e mostra
// os tipos de mensagem recebidos e tudo o que fala de limite. Não lê nem imprime credenciais.
// Uso: node packages/providers/scripts/verificar-limites.mjs
import { query } from '@anthropic-ai/claude-agent-sdk';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const pasta = mkdtempSync(join(tmpdir(), 'bayeux-limites-'));
const tipos = new Map();
const limites = [];

const q = query({
  prompt: 'Responda apenas: ok',
  options: { cwd: pasta, model: 'haiku', maxTurns: 1, settingSources: [], tools: [] },
});

for await (const m of q) {
  const chave = m.subtype ? `${m.type}/${m.subtype}` : m.type;
  tipos.set(chave, (tipos.get(chave) ?? 0) + 1);
  if (m.type === 'system' && m.subtype === 'init') {
    console.log('init:', { versao: m.claude_code_version, modelo: m.model, apiKeySource: m.apiKeySource });
  }
  if (m.type === 'rate_limit_event') limites.push({ fonte: 'rate_limit_event', info: m.rate_limit_info });
  if (m.type === 'result') {
    console.log('result:', { subtype: m.subtype, custo: m.total_cost_usd, uso: m.usage?.output_tokens });
    if ('rate_limits' in m) limites.push({ fonte: 'result.rate_limits', info: m.rate_limits });
    try {
      const uso = await q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
      limites.push({
        fonte: 'usage_EXPERIMENTAL',
        info: { assinatura: uso.subscription_type, disponiveis: uso.rate_limits_available, rate_limits: uso.rate_limits },
      });
    } catch (erro) {
      limites.push({ fonte: 'usage_EXPERIMENTAL', erro: String(erro?.message ?? erro) });
    }
  }
}

console.log('tipos de mensagem:', Object.fromEntries(tipos));
console.log('limites:', JSON.stringify(limites, null, 2));
