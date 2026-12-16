import { CAMPOS_TAREFA_BAY, Complexidade, RascunhoTarefaBay, TipoTarefa } from '@bayeux/core';
import { z } from 'zod';

/** Sem acentos, minúsculo e com a pontuação virando espaço. */
export function normalizarFala(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SIM = /\b(sim|pode|podes|confirma|confirmo|confirmado|cria|crie|manda|mande|isso|beleza|blz|ok|okay|faz|faca|vai|bora|inicia|inicie|comeca|comece|continua|continue|pausa|pause|interrompe|grava|grave|responde|importa|move|liga|dispensa|clona|abre|gera|reindexa|adiciona|criar|importar|enviar|iniciar|comecar|mover|gravar|mandar|confirmar|ligar|dispensar|clonar|abrir|gerar|reindexar|adicionar|claro|fechado|perfeito|certo|positivo|exato|demorou)\b/;
const NAO = /\b(nao|espera|espere|calma|perai|pera|cancela|cancele|muda|mude|arruma|arrume|troca|troque|corrige|corrija|ajusta|ajuste|antes|mas|porem|so que|errado|nunca|negativo|parar|pare|depois|amanha|mais tarde)\b/;
const MAX_PALAVRAS = 12;
/**
 * Pergunta nunca é confirmação: "O que é isso?" tem "isso", mas não é um sim (com ou sem "?"). Também
 * "pode ser isso", "isso aqui", "isso é sério", "isso serve", "vai saber", "isso ou aquilo".
 */
const PERGUNTA = /\b(o que|que|qual|quais|como|por que|porque|pq|quando|onde|quem|quanto|quanta|quantos|quantas|sera|serio|seria|serve|ou|isso aqui|vai saber)\b|\bpode ser \S/;
/**
 * Frase que começa ou termina em "e"/"é" soa como pergunta ("e isso aí", "isso é", "isso aqui é", "isso aí é o
 * quê"): o "é" vira "e" na normalização.
 */
const PERGUNTA_NAS_PONTAS = /^e\s|(^|\s)e$|(^|\s)e (isso|o que)( ai| aqui)?$/;
/** "Isso" e "pode" sozinhos são fracos ("isso eu vejo depois", "pode ser amanhã"): só valem em frase curta. */
const FRACOS = new Set(['isso', 'pode']);
const MAX_PALAVRAS_FRACO = 3;

/**
 * Trava da confirmação por voz ou texto (D-019, revisão de 2026-12-16): a frase é um sim claro e curto, sem
 * cara de pergunta, sem "não", "espera" nem pedido de mudança. Determinístico de propósito: a IA sozinha
 * nunca confirma uma ação (por voz, ainda passa pela classificação em `confirmacao.ts`).
 */
export function ehConfirmacao(texto: string): boolean {
  const t = normalizarFala(texto);
  const palavras = t.split(' ');
  if (!t || palavras.length > MAX_PALAVRAS || texto.includes('?')) return false;
  if (!SIM.test(t) || NAO.test(t) || PERGUNTA.test(t) || PERGUNTA_NAS_PONTAS.test(t)) return false;
  const fortes = [...t.matchAll(new RegExp(SIM.source, 'g'))].some((m) => !FRACOS.has(m[1]!));
  return fortes || palavras.length <= MAX_PALAVRAS_FRACO;
}

/**
 * O que o Whisper escreve a partir de ruído ou silêncio ("E aí", "...", "Obrigado.", "Legendas pela
 * comunidade Amara.org"). Nada disso é mandado ao Bay nem chama o Bay.
 */
const FANTASMAS = new Set([
  '', 'e', 'a', 'o', 'e ai', 'eai', 'ei', 'ah', 'eh', 'hum', 'hmm', 'uhum', 'ok', 'tchau', 'obrigado', 'obrigada',
  'obrigado obrigado', 'ate a proxima', 'ate mais', 'ainda estou aqui', 'legendas pela comunidade amara org',
  'inscreva se no canal', 'se inscreva no canal', 'musica', 'risos', 'aplausos', 'silencio',
]);

export function ehFantasma(texto: string): boolean {
  return FANTASMAS.has(normalizarFala(texto));
}

/**
 * Como o Whisper escreve o "Bay" falado em português, medido com a voz do usuário (protótipo de
 * 2026-12-14, D-021): "B", "Be", "Bei", "Bem," no começo do pedido, "A B" / "ABI" no "Ei, Bay".
 */
const NOME = new Set(['b', 'be', 'bei', 'bey', 'bay', 'bai', 'bae', 'bem', 'abi', 'ebay']);
/** Saudação antes do nome ("Ei, Bay", "Olá, Bay"); o "Ei" sai "A" ou "E". */
const SAUDACAO = new Set(['ei', 'hei', 'hey', 'oi', 'ola', 'a', 'e']);

/**
 * O trecho de fala chamou o Bay? O trecho vem do detector de voz (começa depois de um silêncio), e o nome
 * tem de ser a primeira palavra, ou vir logo depois de uma saudação. Devolve o que veio depois do nome, com
 * a pontuação original ("Bem, abre o grafo do Loja." → "abre o grafo do Loja.").
 */
export function acharChamado(texto: string): { chamou: boolean; resto: string } {
  const original = texto.trim().split(/\s+/).filter((p) => normalizarFala(p));
  const palavras = original.map((p) => normalizarFala(p).replace(/\s+/g, ''));
  let i = 0;
  while (i < 2 && i < palavras.length - 1 && SAUDACAO.has(palavras[i]!)) i++;
  if (!NOME.has(palavras[i] ?? '')) return { chamou: false, resto: '' };
  // "Bei, ei, bei": o nome repetido (ou com outra saudação) ainda é o chamado.
  let j = i + 1;
  while (j < palavras.length && (NOME.has(palavras[j]!) || SAUDACAO.has(palavras[j]!))) j++;
  const resto = original.slice(j).join(' ').replace(/^[\s,.;:!?-]+/, '').trim();
  return { chamou: true, resto };
}

/** A resposta termina perguntando (o "sim" seguinte vale como confirmação). */
export function terminaPerguntando(texto: string): boolean {
  return /\?\s*$/.test(texto.trim());
}

/** O que a IA manda no bloco `<rascunho>`: só os campos que mudaram. `descartar` apaga o rascunho. */
export const MudancaRascunho = z
  .object({
    descartar: z.boolean().optional(),
    projeto: z.uuid().optional(),
    titulo: z.string().trim().max(200).optional(),
    tipoTarefa: TipoTarefa.optional(),
    campos: z.record(z.string(), z.string().trim().max(4000)).optional(),
    onde: z.string().trim().max(300).optional(),
    complexidade: Complexidade.optional(),
  })
  .strict();
export type MudancaRascunho = z.infer<typeof MudancaRascunho>;

export const RASCUNHO_VAZIO: RascunhoTarefaBay = RascunhoTarefaBay.parse({});

/** Junta a mudança ao rascunho. Campos que não existem no tipo viram erro (para a correção automática). */
export function mesclarRascunho(atual: RascunhoTarefaBay | null, m: MudancaRascunho): { rascunho: RascunhoTarefaBay; erros: string[] } {
  const r: RascunhoTarefaBay = structuredClone(atual ?? RASCUNHO_VAZIO);
  const erros: string[] = [];
  if (m.projeto !== undefined && m.projeto !== r.projeto) {
    r.projeto = m.projeto;
    r.nomeProjeto = null;
    r.onde = null;
    r.locais = [];
  }
  if (m.titulo !== undefined) r.titulo = m.titulo || null;
  if (m.tipoTarefa !== undefined && m.tipoTarefa !== r.tipoTarefa) {
    // Trocar o tipo mantém os campos que o novo tipo também tem.
    const validos = new Set(CAMPOS_TAREFA_BAY[m.tipoTarefa].map((c) => c.campo));
    r.campos = Object.fromEntries(Object.entries(r.campos).filter(([k]) => validos.has(k)));
    r.tipoTarefa = m.tipoTarefa;
  }
  if (m.campos) {
    if (!r.tipoTarefa) erros.push('rascunho: defina "tipoTarefa" antes dos campos.');
    else {
      const validos = CAMPOS_TAREFA_BAY[r.tipoTarefa].map((c) => c.campo);
      for (const [k, v] of Object.entries(m.campos)) {
        if (!validos.includes(k)) erros.push(`rascunho: o campo "${k}" não existe em ${r.tipoTarefa}. Use: ${validos.join(', ')}.`);
        else if (v) r.campos[k] = v;
        else delete r.campos[k];
      }
    }
  }
  if (m.onde !== undefined) {
    r.onde = m.onde || null;
    r.locais = [];
  }
  if (m.complexidade !== undefined) r.complexidade = m.complexidade;
  r.faltando = faltando(r);
  return { rascunho: r, erros };
}

/** Rótulos do que é obrigatório e ainda falta, na ordem em que o Bay pergunta. */
export function faltando(r: RascunhoTarefaBay): string[] {
  const lista: string[] = [];
  if (!r.projeto) lista.push('Projeto');
  if (!r.tipoTarefa) lista.push('Tipo');
  if (!r.titulo) lista.push('Título');
  if (r.tipoTarefa) for (const c of CAMPOS_TAREFA_BAY[r.tipoTarefa]) if (c.obrigatorio && !r.campos[c.campo]) lista.push(c.rotulo);
  return lista;
}

/** O rascunho como o Bay e o cartão mostram ("Título: ...", "falta: ..."). */
export function rascunhoEmTexto(r: RascunhoTarefaBay): string {
  const linhas = [
    `Projeto: ${r.nomeProjeto ?? r.projeto ?? '(falta)'}`,
    `Tipo: ${r.tipoTarefa ?? '(falta)'}`,
    `Título: ${r.titulo ?? '(falta)'}`,
  ];
  if (r.tipoTarefa) {
    for (const c of CAMPOS_TAREFA_BAY[r.tipoTarefa]) {
      const v = r.campos[c.campo];
      if (v || c.obrigatorio) linhas.push(`${c.rotulo} (${c.campo}): ${v ?? '(falta)'}`);
    }
  }
  linhas.push(`Onde: ${r.onde ? `${r.onde}${r.locais.length ? ` → ${r.locais.map((l) => l.nome).join(', ')}` : ' (não achei no grafo)'}` : '(opcional, não dito)'}`);
  linhas.push(`Complexidade: ${r.complexidade ?? (r.previa ? `sugerida ${r.previa.complexidade}` : '(opcional)')}`);
  linhas.push(r.faltando.length ? `Falta: ${r.faltando.join(', ')}` : 'Falta: nada (pronto para criar)');
  return linhas.join('\n');
}
