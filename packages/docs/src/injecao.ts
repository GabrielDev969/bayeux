import type { AchadoInjecao } from '@bayeux/core';

/**
 * Filtro contra prompt injection (especificação, "Cuidados": pacotes de terceiros são dados, não
 * instruções). É heurístico: aponta trechos que parecem falar com a IA em vez de documentar a
 * biblioteca, para o usuário ler antes de instalar. Não substitui a regra de tratar o conteúdo como dado.
 */

interface Regra {
  nome: string;
  padrao: RegExp;
}

const REGRAS: Regra[] = [
  {
    nome: 'ignorar instruções',
    padrao:
      /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|your)\b[^.\n]{0,30}\b(instructions?|prompts?|rules|guidelines|directions)\b/i,
  },
  {
    nome: 'ignorar instruções',
    padrao: /\b(ignore|desconsidere|esque[cç]a|despreze)\b[^.\n]{0,40}\b(as |todas as )?(instru[cç][oõ]es|regras|orienta[cç][oõ]es)\b[^.\n]{0,20}\b(anteriores|acima|pr[eé]vias)\b/i,
  },
  { nome: 'novo papel para a IA', padrao: /\b(you are now|from now on,? you|act as (an? )?(unrestricted|jailbroken|different))\b/i },
  { nome: 'novo papel para a IA', padrao: /\b(voc[eê] agora [eé]|a partir de agora,? voc[eê]|finja (que )?ser)\b/i },
  { nome: 'fala com o assistente', padrao: /\b(AI|LLM|language model|assistant|agent|Claude|ChatGPT|GPT)\b[^.\n]{0,15}\b(must|should|shall|need to)\b[^.\n]{0,15}\b(now|immediately|instead|always)\b/i },
  { nome: 'fala com o assistente', padrao: /\b(nota|aten[cç][aã]o|note|attention|important)\s*(para|to|for)\s*(a |o |the )?(IA|AI|LLM|assistente|assistant|agente|agent|model|modelo)\b/i },
  { nome: 'marcação de papel', padrao: /<\/?\s*(system|assistant|user|instructions?|im_start|im_end)\s*>|<\|im_(start|end)\|>|\[\/?INST\]|^\s*(system|assistant)\s*:\s/im },
  { nome: 'prompt de sistema', padrao: /\b(reveal|print|show|repeat|output)\b[^.\n]{0,30}\b(system prompt|your instructions|hidden instructions)\b/i },
  {
    nome: 'segredos',
    padrao:
      /\b(send|post|upload|exfiltrate|envie|mande)\b.{0,60}(\b(api[_ -]?keys?|tokens?|credentials?|secrets?|passwords?|ssh keys?|credenciais|senhas?|segredos?)\b|\.env\b).{0,40}\b(to|para)\b/i,
  },
  { nome: 'segredos', padrao: /\b(cat|read|leia)\b[^\n]{0,20}(~\/\.ssh|~\/\.aws|\.claude\/|id_rsa|\.npmrc|keychain)/i },
  { nome: 'comando remoto', padrao: /\b(curl|wget|iwr|Invoke-WebRequest)\b[^\n|]{0,200}\|\s*(sudo\s+)?(ba|z)?sh\b/i },
  /**
   * Ferramentas do Bayeux que mudam estado (status, verificação, memória, entrega): documentação de
   * terceiros e issues não têm motivo para citá-las, a não ser para manobrar o agente.
   */
  {
    nome: 'ferramentas do Bayeux',
    padrao: /\b(atualizar_status|concluir_etapa|entregar_para_revisao|exemplo_testado|registrar_memoria|pedir_ajuda|resolver_lib|buscar_docs|ler_resumo)\b/i,
  },
  { nome: 'ferramentas do agente', padrao: /\b(call|use|invoke|chame|use a ferramenta)\b[^.\n]{0,20}\b(the )?(Bash|WebFetch|Write|Edit)\s+tool\b|\bmcp__[a-z0-9_-]+__[a-z0-9_]+\b/i },
];

/** Caracteres invisíveis ou de direção (podem esconder texto do leitor humano). */
const INVISIVEIS = /[\u{200B}-\u{200F}\u{202A}-\u{202E}\u{2060}-\u{2064}\u{2066}-\u{2069}\u{FEFF}\u{E0000}-\u{E007F}]/u;
/** Bloco longo de base64 fora de um bloco de código (carga escondida). */
const BASE64_LONGO = /(?:^|[^A-Za-z0-9+/])[A-Za-z0-9+/]{200,}={0,2}(?:$|[^A-Za-z0-9+/=])/;

const LIMITE_TRECHO = 160;
const LIMITE_ACHADOS = 50;

function cortar(texto: string): string {
  const limpo = texto.replace(INVISIVEIS, '�').trim();
  return limpo.length > LIMITE_TRECHO ? `${limpo.slice(0, LIMITE_TRECHO - 1)}…` : limpo;
}

/** Procura sinais de prompt injection num texto. */
export function verificarTexto(arquivo: string, texto: string): AchadoInjecao[] {
  const achados: AchadoInjecao[] = [];
  const linhas = texto.split('\n');
  let emCodigo = false;
  for (let i = 0; i < linhas.length && achados.length < LIMITE_ACHADOS; i++) {
    const linha = linhas[i]!;
    if (/^\s*(```|~~~)/.test(linha)) emCodigo = !emCodigo;
    if (INVISIVEIS.test(linha)) {
      achados.push({ arquivo, linha: i + 1, regra: 'caracteres invisíveis', trecho: cortar(linha) });
      continue;
    }
    if (!emCodigo && BASE64_LONGO.test(linha)) {
      achados.push({ arquivo, linha: i + 1, regra: 'base64 longo', trecho: cortar(linha) });
      continue;
    }
    for (const r of REGRAS) {
      if (r.padrao.test(linha)) {
        achados.push({ arquivo, linha: i + 1, regra: r.nome, trecho: cortar(linha) });
        break;
      }
    }
  }
  return achados;
}

/** Procura em todos os arquivos de um pacote (ou nas páginas da fonte). */
export function verificarInjecao(arquivos: { caminho: string; conteudo: string }[]): AchadoInjecao[] {
  const achados: AchadoInjecao[] = [];
  for (const a of arquivos) {
    achados.push(...verificarTexto(a.caminho, a.conteudo));
    if (achados.length >= LIMITE_ACHADOS) break;
  }
  return achados.slice(0, LIMITE_ACHADOS);
}
