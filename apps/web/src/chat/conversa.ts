import { ESTADOS_VIVOS, type Evento, type Mensagem, type Pergunta, type SessaoDetalhe } from '@bayeux/core';

/** Conversa mostrada no painel: o que veio da API mais o texto parcial do agente (streaming). */
export interface Conversa {
  detalhe: SessaoDetalhe;
  /** Texto que o agente está escrevendo agora; some quando a mensagem completa chega. */
  parcial: string;
}

function juntarMensagem(lista: Mensagem[], m: Mensagem): Mensagem[] {
  if (lista.some((x) => x.id === m.id)) return lista;
  return [...lista, m].sort((a, b) => a.ordem - b.ordem);
}

function juntarPergunta(lista: Pergunta[], p: Pergunta): Pergunta[] {
  return lista.some((x) => x.id === p.id) ? lista.map((x) => (x.id === p.id ? p : x)) : [...lista, p];
}

/** Aplica um evento ao vivo à conversa da tarefa; eventos de outras tarefas não mudam nada. */
export function aplicarEvento(c: Conversa, tarefaId: string, e: Evento): Conversa {
  const { detalhe } = c;
  const sessaoId = detalhe.sessao.id;
  switch (e.tipo) {
    case 'sessao.atualizada':
      if (e.sessao.id !== sessaoId) return c;
      // Agente parado: o texto parcial que sobrou não vai mais virar mensagem.
      return {
        detalhe: { ...detalhe, sessao: e.sessao },
        parcial: ESTADOS_VIVOS.includes(e.sessao.estado) ? c.parcial : '',
      };
    case 'sessao.mensagem':
      if (e.tarefaId !== tarefaId || e.mensagem.sessaoId !== sessaoId) return c;
      return {
        detalhe: { ...detalhe, mensagens: juntarMensagem(detalhe.mensagens, e.mensagem) },
        parcial: e.mensagem.conteudo.papel === 'agente' ? '' : c.parcial,
      };
    case 'sessao.delta':
      if (e.sessaoId !== sessaoId) return c;
      return { ...c, parcial: c.parcial + e.texto };
    case 'sessao.pergunta':
    case 'sessao.pergunta.atualizada':
      if (e.pergunta.sessaoId !== sessaoId) return c;
      return {
        ...c,
        detalhe: { ...detalhe, perguntas: juntarPergunta(detalhe.perguntas, e.pergunta) },
      };
    default:
      return c;
  }
}

/** O evento é da conversa desta tarefa? */
export function eventoDaTarefa(e: Evento, tarefaId: string): boolean {
  switch (e.tipo) {
    case 'sessao.atualizada':
      return e.sessao.tarefaId === tarefaId;
    case 'sessao.mensagem':
    case 'sessao.delta':
      return e.tarefaId === tarefaId;
    case 'sessao.pergunta':
    case 'sessao.pergunta.atualizada':
      return e.pergunta.tarefaId === tarefaId;
    default:
      return false;
  }
}

/** Mensagens longas do usuário (o prompt da tarefa) começam recolhidas. */
export const LIMITE_RECOLHER = 600;

/** Custo em dólar para o cabeçalho: `US$ 0,01`; abaixo de um centavo, `< US$ 0,01`. */
export function formatarCusto(usd: number): string {
  if (usd <= 0) return 'US$ 0,00';
  if (usd < 0.01) return '< US$ 0,01';
  return `US$ ${usd.toFixed(2).replace('.', ',')}`;
}
