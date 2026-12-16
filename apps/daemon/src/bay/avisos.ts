import type { CategoriaAvisoBay, ConteudoPergunta, Evento, RespostaPeloBay, SilencioBay } from '@bayeux/core';

export interface AvisoBay {
  categoria: CategoriaAvisoBay;
  /** Texto falado e mostrado: termina perguntando, para a conversa seguir. */
  texto: string;
  projetoId: string | null;
  tarefaId: string | null;
  /** Para não repetir o mesmo aviso (mesmo evento, mesma tarefa). */
  chave: string;
}

const NOTIFICACOES: Record<string, CategoriaAvisoBay> = {
  falhou: 'falhou',
  'ci-falhou': 'falhou',
  'equipe-pausada': 'falhou',
  'pr-aberto': 'pr',
  'ci-passou': 'pr',
  'pr-aprovado': 'pr',
  'pr-mudancas': 'pr',
  'pr-comentario': 'pr',
};

const curto = (t: string, max = 160) => {
  const limpo = t.replace(/\s+/g, ' ').trim();
  return limpo.length > max ? `${limpo.slice(0, max - 1)}…` : limpo;
};

/**
 * O aviso que o Bay dá para um evento do daemon (v0.11, D-019), sem IA: "Gabriel, o agente da T-003 do
 * PersonalOrganizer está esperando você...". `null` = o evento não é anunciado.
 */
export function avisoDoEvento(e: Evento, nome: string, nomeProjeto: (id: string) => string | undefined): AvisoBay | null {
  const chamar = nome.trim() ? `${nome.trim()}, ` : '';
  if (e.tipo === 'sessao.pergunta') {
    const c = e.pergunta.conteudo;
    const onde = `${e.codigo}${nomeProjeto(e.projetoId) ? ` do ${nomeProjeto(e.projetoId)}` : ''}`;
    const base = { projetoId: e.projetoId, tarefaId: e.pergunta.tarefaId, chave: `pergunta:${e.pergunta.id}` };
    if (c.tipo === 'entrega') {
      return { ...base, categoria: 'terminou', texto: `${chamar}o agente terminou a ${onde} e entregou para revisão. Quer saber como ficou?` };
    }
    const oQue =
      c.tipo === 'permissao'
        ? `pede permissão para usar ${c.ferramenta}`
        : c.tipo === 'plano'
          ? 'mostrou o plano para você aprovar'
          : 'tem uma pergunta para você';
    return { ...base, categoria: 'esperando', texto: `${chamar}o agente da ${onde} está esperando você: ${oQue}. Quer que eu leia?` };
  }
  if (e.tipo === 'notificacao') {
    const n = e.notificacao;
    const categoria = NOTIFICACOES[n.evento];
    if (!categoria) return null;
    const pergunta = categoria === 'falhou' ? 'Quer ver o que houve?' : 'Quer saber mais?';
    return {
      categoria,
      texto: `${chamar}${curto(n.titulo, 100)}. ${curto(n.corpo)}${/[.!?…]$/.test(curto(n.corpo)) ? '' : '.'} ${pergunta}`.replace(/\s+/g, ' ').trim(),
      projetoId: n.projetoId ?? null,
      tarefaId: n.tarefaId ?? null,
      chave: `${n.evento}:${n.tarefaId ?? n.projetoId ?? n.titulo}`,
    };
  }
  return null;
}

const minutos = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Agora está no horário de silêncio? O intervalo pode atravessar a meia-noite (22:00–08:00). */
export function emSilencio(silencio: SilencioBay | null, agora = new Date()): boolean {
  if (!silencio) return false;
  const m = agora.getHours() * 60 + agora.getMinutes();
  const ini = minutos(silencio.inicio);
  const fim = minutos(silencio.fim);
  if (ini === fim) return false;
  return ini < fim ? m >= ini && m < fim : m >= ini || m < fim;
}

/**
 * Confere a resposta que o Bay quer dar à pergunta do agente (D-019): forma igual à da pergunta, opções que
 * existem, e a entrega só devolvida com ajustes (aprovar faz commit, push e PR: é no app, vendo o diff).
 */
export function errosDaResposta(c: ConteudoPergunta, r: RespostaPeloBay): string[] {
  if (c.tipo === 'entrega') {
    if (r.tipo !== 'permissao') return ['Uma entrega se responde aprovando ou devolvendo com ajustes.'];
    if (r.decisao === 'permitir') return ['Aprovar a entrega é no app, depois de ver o diff: ofereça abrir a tarefa.'];
    return r.motivo ? [] : ['Para devolver a entrega, diga o que ajustar ("motivo").'];
  }
  if (c.tipo === 'github') {
    if (r.tipo !== 'permissao') return ['Esta pergunta (github) só se recusa pelo Bay: {"tipo": "permissao", "decisao": "negar"}.'];
    return r.decisao === 'negar' ? [] : ['Aprovar uma escrita no GitHub é no app, depois de ver a prévia: ofereça abrir a tarefa.'];
  }
  if (c.tipo === 'permissao' || c.tipo === 'plano') {
    return r.tipo === 'permissao' ? [] : [`Esta pergunta (${c.tipo}) se responde com {"tipo": "permissao", "decisao": "permitir" | "negar"}.`];
  }
  if (c.tipo === 'ajuda') return r.tipo === 'ajuda' ? [] : ['Esta pergunta se responde com {"tipo": "ajuda", "texto": "..."} (o rótulo da opção ou a resposta livre).'];
  // escolha
  if (r.tipo !== 'escolha') return ['Esta pergunta se responde com {"tipo": "escolha", "respostas": {"pergunta": "rótulo da opção"}}.'];
  const erros: string[] = [];
  for (const item of c.itens) {
    if (!r.respostas[item.pergunta]) erros.push(`Falta a resposta de: "${item.pergunta}".`);
  }
  for (const k of Object.keys(r.respostas)) {
    if (!c.itens.some((i) => i.pergunta === k)) erros.push(`Pergunta desconhecida: "${k}". Use o texto exato da pergunta.`);
  }
  return erros;
}

/** A pergunta do agente por extenso, com as opções numeradas, para o Bay ler. */
export function perguntaPorExtenso(c: ConteudoPergunta): string {
  const opcoes = (lista: { rotulo: string; descricao: string }[]) =>
    lista.map((o, i) => `  ${i + 1}. ${o.rotulo}${o.descricao ? ` — ${o.descricao}` : ''}`).join('\n');
  switch (c.tipo) {
    case 'permissao':
      return `permissão: quer usar ${c.ferramenta}: ${curto(c.resumo, 300)}${c.motivo ? ` (${curto(c.motivo, 200)})` : ''}. Responde-se permitir ou negar.`;
    case 'plano':
      return `plano para aprovar (permitir aprova, negar continua planejando):\n${curto(c.plano, 800)}`;
    case 'entrega':
      return `entrega para revisão: ${curto(c.resumo, 400)}. Aprovar é no app; pelo Bay só dá para devolver com ajustes (negar com motivo).`;
    case 'github':
      return `escrita no GitHub para aprovar (${c.acao} em ${c.alvo}): ${curto(c.previa, 400)}. Aprovar é no app; pelo Bay só dá para negar.`;
    case 'ajuda':
      return `pergunta: ${curto(c.texto, 400)}${c.opcoes.length ? `\n${opcoes(c.opcoes)}` : ''} (responde-se com texto: o rótulo da opção ou a resposta livre)`;
    case 'escolha':
      return c.itens.map((i) => `escolha: "${i.pergunta}"${i.multipla ? ' (pode mais de uma, separadas por vírgula)' : ''}\n${opcoes(i.opcoes)}`).join('\n');
  }
}
