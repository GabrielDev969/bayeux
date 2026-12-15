import type { EtapaUso } from '@bayeux/core';
import type { AIProvider, AmbienteConta, UsoModelo } from '@bayeux/providers';
import type { UsoService } from '../uso/uso.service';

/** Modelo médio: as conversas do assistente e do Bay valem a qualidade (cada vez é uma chamada curta, sem ferramentas). */
export const MODELO_CONVERSA = 'sonnet';

export interface PedidoMotor<T> {
  provedor: AIProvider;
  uso: UsoService;
  /** Onde o uso é registrado. */
  dono: { contaId: string; projetoId?: string };
  etapa: EtapaUso;
  ambiente?: AmbienteConta;
  cwd: string;
  sistema: string;
  prompt: string;
  modelo?: string;
  /** Lê os blocos da resposta (propostas, ações), já validados. */
  ler: (texto: string) => Promise<T[]>;
  /** Texto dos erros para a correção automática; `null` = nada a corrigir. */
  erros: (itens: T[]) => string | null;
}

export interface RespostaMotor<T> {
  texto: string;
  itens: T[];
  custo: number;
}

/** Falha ao falar com a IA; `custo` é o que já foi gasto antes da falha. */
export class ErroMotor extends Error {
  constructor(
    mensagem: string,
    readonly custo: number,
  ) {
    super(mensagem);
  }
}

/**
 * Motor das conversas com a IA (assistente "Montar com IA" e Bay): uma chamada sem ferramentas, os blocos
 * da resposta lidos e validados, uma correção automática quando vêm com erro, e o uso registrado.
 */
export async function conversarComIa<T>(p: PedidoMotor<T>): Promise<RespostaMotor<T>> {
  const modelo = p.modelo ?? MODELO_CONVERSA;
  let prompt = p.prompt;
  let custo = 0;
  const usos: UsoModelo[] = [];
  let texto = '';
  let itens: T[] = [];
  try {
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      const r = await p.provedor.resumir({ sistema: p.sistema, prompt, modelo, cwd: p.cwd, ...(p.ambiente ? { ambiente: p.ambiente } : {}) });
      custo += r.usd;
      usos.push(...(r.uso?.length ? r.uso : [{ modelo, tokensEntrada: 0, tokensSaida: 0, tokensCacheLido: 0, tokensCacheCriado: 0, usd: r.usd, estimado: true }]));
      texto = r.texto;
      itens = await p.ler(r.texto);
      const erros = p.erros(itens);
      if (!erros || tentativa === 1) break;
      // Uma correção automática: a IA recebe os erros e manda a resposta de novo.
      prompt = `${prompt}\n\n<resposta_anterior>\n${r.texto}\n</resposta_anterior>\n\n<erros>\n${erros}\n</erros>\n\nCorrija os blocos com erro e mande a resposta inteira de novo.`;
    }
  } catch (erro) {
    throw new ErroMotor((erro as Error).message, custo);
  } finally {
    if (usos.length) p.uso.registrarAvulso(p.dono, p.etapa, usos);
  }
  return { texto, itens, custo };
}
