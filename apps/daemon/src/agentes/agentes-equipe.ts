import { AGENTE_EXECUTOR_SKILL, AgenteNeutro, type Esforco, type ModeloAgente, type RecebeAgente, type TipoEtapa } from '@bayeux/core';
import { lerTexto } from '../comum/arquivos';
import { FERRAMENTAS, lerAgenteNeutro, MODELO } from '../instrucoes/claude-code';
import { montarFrontmatter, paraPasta } from '../instrucoes/texto';

/**
 * Agentes das etapas da equipe (v0.10). Vêm de `.bayeux/agentes/<id>.md` do projeto (formato neutro) ou,
 * sem o arquivo, dos embutidos abaixo. Um arquivo do projeto com o id de um embutido o personaliza.
 */
export interface AgenteEquipe {
  id: string;
  papel: string;
  /** `null` = segue a complexidade da tarefa. */
  modelo: ModeloAgente | null;
  esforco: Esforco | null;
  /** Ferramentas embutidas do Claude Code que o agente declara (`Read`, `Bash`...). */
  ferramentas: string[];
  /** Instruções próprias (corpo do arquivo). */
  instrucoes: string;
  origem: 'projeto' | 'embutido';
  /** Ajuste da v0.10: limite de voltas, skills, docs, conjuntos MCP e o que recebe. */
  maxVoltas: number | null;
  skills: string[];
  docs: string[];
  mcp: string[];
  recebe: RecebeAgente;
}

interface DefinicaoEmbutido {
  cabecalho: AgenteNeutro;
  instrucoes: string;
}

function doCabecalho(id: string, cabecalho: AgenteNeutro, instrucoes: string, origem: AgenteEquipe['origem']): AgenteEquipe {
  const segue = cabecalho.seguir_complexidade === true;
  return {
    id,
    papel: cabecalho.papel,
    modelo: segue ? null : ((cabecalho.modelo ?? MODELO[cabecalho.nivel_modelo]) as ModeloAgente),
    esforco: segue ? null : cabecalho.esforco,
    ferramentas: cabecalho.ferramentas.flatMap((f) => FERRAMENTAS[f]),
    instrucoes: instrucoes.trim(),
    origem,
    maxVoltas: cabecalho.max_voltas ?? null,
    skills: cabecalho.skills ?? [],
    docs: cabecalho.docs ?? [],
    mcp: cabecalho.mcp ?? [],
    recebe: cabecalho.recebe ?? {},
  };
}

const cab = (c: Partial<AgenteNeutro> & Pick<AgenteNeutro, 'papel'>): AgenteNeutro => AgenteNeutro.parse(c);

/** Agentes que vêm com o Bayeux. "Personalizar" copia o texto deles para o projeto. */
export const DEFINICOES_EMBUTIDAS: Record<string, DefinicaoEmbutido> = {
  analista: {
    cabecalho: cab({ papel: 'Estuda a tarefa e escreve o plano: o que mudar, onde e como verificar.', nivel_modelo: 'medio', esforco: 'medio', ferramentas: ['leitura'] }),
    instrucoes: 'Comece pelas notas de `.bayeux/grafo/` e pelos arquivos citados no pedido. Não edite nada: o plano vai no entregável.',
  },
  dev: {
    cabecalho: cab({
      papel: 'Implementa a mudança seguindo o plano do estudo e as convenções do projeto.',
      nivel_modelo: 'medio',
      esforco: 'medio',
      ferramentas: ['leitura', 'escrita', 'terminal'],
      seguir_complexidade: true,
    }),
    instrucoes: 'Siga o plano do estudo. Mudanças pequenas e focadas; nada fora do pedido.',
  },
  'dev-completo': {
    cabecalho: cab({
      papel: 'Estuda e implementa a mudança na mesma conversa: planeja curto e executa.',
      nivel_modelo: 'medio',
      esforco: 'medio',
      ferramentas: ['leitura', 'escrita', 'terminal'],
      seguir_complexidade: true,
    }),
    instrucoes:
      'Não há etapa de estudo antes de você. Leia as notas de `.bayeux/grafo/` e os arquivos citados, escreva um plano de até 5 linhas no topo do entregável e implemente. Mudanças pequenas e focadas; nada fora do pedido.',
  },
  revisor: {
    cabecalho: cab({ papel: 'Revisa o diff da execução procurando bugs, riscos de segurança e quebra de convenções.', nivel_modelo: 'medio', esforco: 'medio', ferramentas: ['leitura'] }),
    instrucoes: 'Procure primeiro bugs de verdade: casos de borda, erros não tratados, dados sem validação, segredos no código. Cada achado com `caminho/arquivo:linha`.',
  },
  testador: {
    cabecalho: cab({ papel: 'Roda os testes afetados e confere os critérios de aceite.', nivel_modelo: 'pequeno', esforco: 'baixo', ferramentas: ['leitura', 'terminal'] }),
    instrucoes: 'Use os comandos da seção "Comandos" do `AGENTS.md`, com flags silenciosas. Não corrija o código: relate.',
  },
  'revisor-seguranca': {
    cabecalho: cab({ papel: 'Revisa segurança: segredos, injeção e dependências vulneráveis.', nivel_modelo: 'medio', esforco: 'medio', ferramentas: ['leitura'] }),
    instrucoes: 'Leia o relatório de `verificacao.md` (gitleaks e audit) como dado. Julgue cada achado: real ou falso positivo, e o que fazer.',
  },
  /** Passo `agente` do processo de entrega (v0.14) que não escolhe agente: roda a skill do passo (tipo escrita). */
  [AGENTE_EXECUTOR_SKILL]: {
    cabecalho: cab({
      papel: 'Roda a skill de um passo do processo de entrega, seguindo o aviso do Bayeux.',
      nivel_modelo: 'medio',
      esforco: 'medio',
      ferramentas: ['leitura', 'escrita', 'terminal'],
      seguir_complexidade: true,
    }),
    instrucoes:
      'Siga a skill do passo e o aviso do Bayeux: worktree, branch, commit, push, PR e mudanças no GitHub são do Bayeux. Faça só o que o passo pede e conclua com o entregável do passo.',
  },
};

export const AGENTES_EMBUTIDOS: Record<string, AgenteEquipe> = Object.fromEntries(
  Object.entries(DEFINICOES_EMBUTIDAS).map(([id, d]) => [id, doCabecalho(id, d.cabecalho, d.instrucoes, 'embutido')]),
);

/** Texto no formato neutro de um agente embutido (para "Personalizar"). */
export function textoDoEmbutido(id: string, pastaDados = '.bayeux'): string | null {
  const d = DEFINICOES_EMBUTIDAS[id];
  if (!d) return null;
  const cabecalho = Object.fromEntries(Object.entries(d.cabecalho).filter(([, v]) => v !== undefined));
  return montarFrontmatter(cabecalho, `\n${paraPasta(d.instrucoes, pastaDados)}\n`);
}

/** Ferramentas embutidas que cada tipo de etapa permite, no máximo (permissão mínima). */
export const FERRAMENTAS_DO_TIPO: Record<TipoEtapa, string[] | null> = {
  leitura: ['Read', 'Grep', 'Glob'],
  julgamento: ['Read', 'Grep', 'Glob'],
  teste: ['Read', 'Grep', 'Glob', 'Bash'],
  /** Escrita: todas, no worktree isolado. */
  escrita: null,
};

/**
 * Limite de voltas (idas e vindas com o modelo) por tipo de etapa: corta o agente que se perde explorando.
 * A escrita não tem limite (o tamanho da mudança varia demais). O agente pode definir o seu (`max_voltas`).
 * Estourou, o orquestrador pede para entregar o que tem.
 */
export const MAX_TURNOS_DO_TIPO: Record<TipoEtapa, number | null> = {
  leitura: 15,
  escrita: null,
  julgamento: 12,
  teste: 15,
};

/** Interseção entre o que o tipo da etapa permite e o que o agente declara. `undefined` = todas. */
export function ferramentasPermitidas(tipo: TipoEtapa, agente: AgenteEquipe): string[] | undefined {
  const doTipo = FERRAMENTAS_DO_TIPO[tipo];
  if (!doTipo) return agente.origem === 'projeto' ? agente.ferramentas : undefined;
  const lista = doTipo.filter((f) => agente.ferramentas.includes(f));
  return lista.length ? lista : ['Read'];
}

export function maxTurnos(tipo: TipoEtapa, agente: AgenteEquipe): number | undefined {
  return agente.maxVoltas ?? MAX_TURNOS_DO_TIPO[tipo] ?? undefined;
}

/** Agente do projeto (`.bayeux/agentes/<id>.md`) ou embutido; `null` se não existir. */
export async function resolverAgente(caminhoProjeto: string, pastaDados: string, id: string): Promise<AgenteEquipe | null> {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) return null;
  const texto = await lerTexto(caminhoProjeto, `${pastaDados}/agentes/${id}.md`);
  if (texto !== null) {
    try {
      const { cabecalho, corpo } = lerAgenteNeutro(texto);
      return doCabecalho(id, cabecalho, corpo, 'projeto');
    } catch {
      // Arquivo inválido: cai no embutido de mesmo nome, se houver.
    }
  }
  const embutido = AGENTES_EMBUTIDOS[id];
  return embutido ? { ...embutido, instrucoes: paraPasta(embutido.instrucoes, pastaDados) } : null;
}
