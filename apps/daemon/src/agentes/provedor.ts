import type { JanelaLimite } from '@bayeux/core';
import { ClaudeCodeProvider, FakeProvider, ROTEIRO_COM_DOCS, ROTEIRO_EQUIPE, ROTEIRO_PADRAO, ROTEIRO_PROCESSO, ROTEIRO_WORKSPACE, type AIProvider, type Roteiros } from '@bayeux/providers';

export const PROVEDOR = Symbol('PROVEDOR');

const HORA = 3_600_000;

/**
 * `BAYEUX_FAKE_LIMITES=0.42,0.10`: uso simulado da janela de 5 horas e da semanal (testes e2e).
 * As janelas renovam daqui a 2 horas e 3 dias. Valor inválido: sem limites.
 */
export function limitesFalsos(texto: string | undefined, agora = Date.now()): JanelaLimite[] | null {
  if (!texto?.trim()) return null;
  const [cinco, semana] = texto.split(',').map((v) => Number(v.trim()));
  if (cinco === undefined || !Number.isFinite(cinco) || cinco < 0) return null;
  const janelas: JanelaLimite[] = [
    { janela: 'five_hour', utilizacao: cinco, renovaEm: new Date(agora + 2 * HORA).toISOString(), status: 'allowed' },
  ];
  if (semana !== undefined && Number.isFinite(semana) && semana >= 0) {
    janelas.push({ janela: 'seven_day', utilizacao: semana, renovaEm: new Date(agora + 72 * HORA).toISOString(), status: 'allowed' });
  }
  return janelas;
}

/**
 * Provedor do daemon. `BAYEUX_PROVEDOR=fake` usa o agente simulado (testes e2e, sem gastar tokens);
 * `BAYEUX_FAKE_ATRASO_MS` desacelera o roteiro para a interface mostrar cada passo,
 * `BAYEUX_FAKE_LIMITES` simula os limites da conta e `BAYEUX_FAKE_ROTEIRO=docs` (ou `equipe`, o da v0.10, com a revisão reprovando na 1ª rodada) usa o roteiro que
 * consulta a documentação (`buscar_docs`) antes de mexer no código (v0.8). `BAYEUX_FAKE_ROTEIRO=workspace` usa o da v0.12: cada
 * `execucao@<repo>` escreve `src/bayeux-teste.txt` no worktree do repositório. `BAYEUX_FAKE_ROTEIRO=processo` usa o da v0.14:
 * cada passo `agente` do processo de entrega conclui (o `portoes` entrega para revisão com o texto do PR).
 */
export function criarProvedor(env: NodeJS.ProcessEnv = process.env): AIProvider {
  if (env.BAYEUX_PROVEDOR === 'fake') {
    const atraso = Number(env.BAYEUX_FAKE_ATRASO_MS ?? 0);
    const roteiros = new Map<string, Roteiros>([
      ['docs', ROTEIRO_COM_DOCS],
      ['equipe', ROTEIRO_EQUIPE],
      ['workspace', ROTEIRO_WORKSPACE],
      ['processo', ROTEIRO_PROCESSO],
    ]);
    const fake = new FakeProvider(roteiros.get(env.BAYEUX_FAKE_ROTEIRO ?? '') ?? ROTEIRO_PADRAO, Number.isFinite(atraso) && atraso > 0 ? atraso : 0);
    fake.limites = limitesFalsos(env.BAYEUX_FAKE_LIMITES);
    return fake;
  }
  return new ClaudeCodeProvider();
}
