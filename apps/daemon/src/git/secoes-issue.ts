/**
 * Seções de uma issue do GitHub pelos títulos do corpo (`## Título` ou uma linha só em negrito), para cada
 * parte do modelo de issue do time ir para o campo certo da tarefa. O texto continua sendo dado externo.
 */

export type PapelSecao =
  | 'atual'
  | 'causa'
  | 'esperado'
  | 'regras'
  | 'naoMuda'
  | 'passos'
  | 'logs'
  | 'criterios'
  | 'outro';

export interface SecaoIssue {
  /** `null` no texto antes do primeiro título. */
  titulo: string | null;
  texto: string;
}

const TITULO_MD = /^ {0,3}#{1,6}[ \t]+(\S.*)$/;
/** Título é curto: linhas longas nem passam pelas expressões (texto de fora, sem custo quadrático). */
const MAX_TITULO = 200;
const TITULO_NEGRITO = /^ {0,3}\*\*([^*\n]{1,80}?):?\*\*:?\s*$/;
const CERCA = /^ {0,3}(```|~~~)/;

/** `Título ##` → `Título` (o fechamento opcional do Markdown), sem expressão regular. */
function semCerquilhasNoFim(t: string): string {
  let fim = t.trimEnd();
  while (fim.endsWith('#')) fim = fim.slice(0, -1);
  return fim.trimEnd();
}

export function secoesDaIssue(corpo: string): SecaoIssue[] {
  const secoes: SecaoIssue[] = [];
  let atual: { titulo: string | null; linhas: string[] } = { titulo: null, linhas: [] };
  let emCodigo = false;
  const fechar = () => {
    const texto = atual.linhas.join('\n').trim();
    if (texto || atual.titulo !== null) secoes.push({ titulo: atual.titulo, texto });
  };
  for (const linha of corpo.replace(/\r\n/g, '\n').split('\n')) {
    if (CERCA.test(linha)) emCodigo = !emCodigo;
    const titulo =
      emCodigo || linha.length > MAX_TITULO ? null : (TITULO_MD.exec(linha) ?? TITULO_NEGRITO.exec(linha));
    const nome = titulo ? semCerquilhasNoFim(titulo[1]!).replace(/\*\*/g, '').trim() : '';
    if (nome) {
      fechar();
      atual = { titulo: nome, linhas: [] };
    } else atual.linhas.push(linha);
  }
  fechar();
  return secoes;
}

const normalizar = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Na ordem: o primeiro que casa vence ("comportamento esperado" antes de "comportamento atual"). */
const REGRAS: [PapelSecao, RegExp][] = [
  ['naoMuda', /\bnao (muda|pode mudar|deve mudar)\b|fora de escopo|nao faz parte|out of scope/],
  ['criterios', /checklist|criterios?|aceite|definition of done|acceptance/],
  ['causa', /por que acontece|porque acontece|\bcausa\b|motivo|investigacao|root cause|\bwhy\b/],
  ['passos', /passos|reproduzir|reproducao|steps to reproduce|\breproduce\b/],
  ['logs', /\blogs?\b|stack ?trace|mensagem de erro|\bprints?\b|screenshots?/],
  ['esperado', /ao final|esperad|resultado|objetivo|solucao|se espera|deveria|expected|\bgoal\b|proposta/],
  ['regras', /regras|decisoes|restricoes|requisitos|rules|decisions|constraints/],
  ['atual', /acontecendo|contexto|problema|\batual\b|descricao|cenario|situacao|context|problem|current|description|summary|resumo/],
];

export function papelDaSecao(titulo: string): PapelSecao {
  const t = normalizar(titulo);
  return REGRAS.find(([, re]) => re.test(t))?.[0] ?? 'outro';
}

/** Linha de caixa de seleção (`- [ ] ...`): vira critério, não texto. */
export const CAIXA = /^\s*[-*] \[[ xX]\] .+$/;

/** Texto de cada papel, com o título da seção quando há mais de uma no mesmo papel. */
export function textosPorPapel(corpo: string): Map<PapelSecao, string[]> | null {
  const secoes = secoesDaIssue(corpo);
  const comPapel = secoes.map((s) => ({ ...s, papel: s.titulo === null ? 'outro' : papelDaSecao(s.titulo) }));
  if (!comPapel.some((s) => s.papel !== 'outro')) return null;
  const porPapel = new Map<PapelSecao, string[]>();
  for (const s of comPapel) {
    // Da checklist só sobra o que não é caixa (as caixas viram critérios).
    const texto = s.papel === 'criterios' ? s.texto.split('\n').filter((l) => !CAIXA.test(l)).join('\n').trim() : s.texto;
    if (!texto) continue;
    const papel: PapelSecao = s.papel === 'criterios' ? 'outro' : s.papel;
    const bloco = s.titulo && (papel === 'outro' || s.papel === 'criterios') ? `${s.titulo}:\n${texto}` : texto;
    porPapel.set(papel, [...(porPapel.get(papel) ?? []), bloco]);
  }
  return porPapel;
}
