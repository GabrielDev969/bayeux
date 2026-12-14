import { ESTADOS_VIVOS, type Evento, type Mensagem, type Pergunta, type SessaoDetalhe } from '@bayeux/core';

/** Conversa mostrada no painel: o que veio da API mais o texto parcial do agente (streaming). */
export interface Conversa {
  detalhe: SessaoDetalhe;
  /** Texto que o agente está escrevendo agora; some quando a mensagem completa chega. */
  parcial: string;
}

/** Mensagem nova entra na ordem; a mesma regravada (ferramenta que terminou) troca a anterior. */
function juntarMensagem(lista: Mensagem[], m: Mensagem): Mensagem[] {
  const i = lista.findIndex((x) => x.id === m.id);
  if (i >= 0) {
    const velha = lista[i]!;
    // A versão com o resultado da ferramenta vale mais que a sem (o retrato pode chegar atrasado).
    if (velha.conteudo.papel === 'ferramenta' && velha.conteudo.fim && !(m.conteudo.papel === 'ferramenta' && m.conteudo.fim)) return lista;
    return lista.map((x, j) => (j === i ? m : x));
  }
  return [...lista, m].sort((a, b) => a.ordem - b.ordem);
}

function juntarPergunta(lista: Pergunta[], p: Pergunta): Pergunta[] {
  return lista.some((x) => x.id === p.id) ? lista.map((x) => (x.id === p.id ? p : x)) : [...lista, p];
}

const AVANCO_PERGUNTA = { pendente: 0, expirada: 1, respondida: 2 } as const;

/**
 * Junta a resposta de uma ação (retrato do daemon) com o que já chegou pelos eventos ao vivo. O retrato
 * pode ser anterior a um evento já aplicado; trocar um pelo outro faria mensagens sumirem da tela.
 */
export function juntarDetalhe(c: Conversa | null, novo: SessaoDetalhe): Conversa {
  if (!c || c.detalhe.sessao.id !== novo.sessao.id) return { detalhe: novo, parcial: c?.parcial ?? '' };
  const atual = c.detalhe;
  let mensagens = atual.mensagens;
  for (const m of novo.mensagens) mensagens = juntarMensagem(mensagens, m);
  let perguntas = atual.perguntas;
  for (const p of novo.perguntas) {
    const velha = perguntas.find((x) => x.id === p.id);
    if (!velha || AVANCO_PERGUNTA[p.estado] >= AVANCO_PERGUNTA[velha.estado]) perguntas = juntarPergunta(perguntas, p);
  }
  const sessao = atual.sessao.atualizadaEm > novo.sessao.atualizadaEm ? atual.sessao : novo.sessao;
  // A atividade dos eventos ao vivo é mais nova que a do retrato.
  const atividade = atual.atividade ?? novo.atividade;
  return { detalhe: { ...novo, sessao, mensagens, perguntas, ...(atividade ? { atividade } : {}) }, parcial: c.parcial };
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
    case 'sessao.atividade':
      if (e.atividade.sessaoId !== sessaoId) return c;
      return { ...c, detalhe: { ...detalhe, atividade: e.atividade } };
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
    case 'sessao.atividade':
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
