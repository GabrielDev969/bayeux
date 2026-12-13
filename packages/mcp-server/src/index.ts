import { ARQUIVO_DA_ETAPA, ETAPAS } from '@bayeux/core';
import { z } from 'zod';

/** Nome do servidor MCP do Bayeux nas sessões: as ferramentas aparecem como `mcp__bayeux__<nome>`. */
export const NOME_SERVIDOR = 'bayeux';

export function nomeNoProvedor(nome: string): string {
  return `mcp__${NOME_SERVIDOR}__${nome}`;
}

/** Status que o agente pode pôr sozinho. `aguardando` vem de `pedir_ajuda`; `falhou` e `bloqueado` são do sistema. */
export const STATUS_DO_AGENTE = ['estudando', 'trabalhando', 'revisando', 'testando', 'pronto'] as const;
export type StatusDoAgente = (typeof STATUS_DO_AGENTE)[number];

/** Entregáveis aceitos por `concluir_etapa`: só o nome do arquivo, dentro da pasta da tarefa. */
export const ENTREGAVEIS = ETAPAS.map((e) => ARQUIVO_DA_ETAPA[e]) as [string, ...string[]];

/**
 * O que as ferramentas fazem, implementado pelo daemon para a tarefa da sessão.
 * Cada função devolve o texto que o agente recebe; um erro vira resposta de erro da ferramenta.
 */
export interface ContextoFerramentas {
  atualizarStatus(status: StatusDoAgente, motivo: string | undefined): Promise<string>;
  concluirEtapa(arquivo: string): Promise<string>;
  /** Só resolve quando o usuário responde; devolve a resposta. */
  pedirAjuda(pergunta: string): Promise<string>;
  registrarMemoria(assunto: string, texto: string): Promise<string>;
}

/** Erro esperado (entrada inválida, arquivo vazio...): a mensagem vai para o agente. */
export class ErroFerramenta extends Error {}

export interface FerramentaBayeux {
  nome: string;
  descricao: string;
  /** Formato de entrada (zod raw shape), usado pelo provedor para gerar o JSON Schema. */
  entrada: z.ZodRawShape;
  /** Mexe nos arquivos do projeto; as que não mexem funcionam também no modo plano. */
  alteraProjeto: boolean;
  executar(args: Record<string, unknown>): Promise<string>;
}

export interface ResultadoFerramenta {
  texto: string;
  erro: boolean;
}

const statusEntrada = {
  status: z.enum(STATUS_DO_AGENTE).describe('Novo status da tarefa.'),
  motivo: z.string().max(500).optional().describe('Uma frase sobre o que você vai fazer agora (opcional).'),
};
const etapaEntrada = {
  arquivo: z.enum(ENTREGAVEIS).describe('Entregável da etapa, só o nome do arquivo (ex.: estudo.md).'),
};
const ajudaEntrada = {
  pergunta: z.string().min(1).max(4000).describe('A pergunta para o usuário, com o contexto necessário para respondê-la.'),
};
const memoriaEntrada = {
  assunto: z
    .string()
    .min(1)
    .max(60)
    .describe('Assunto da memória, que vira o arquivo: decisoes, convencoes, bugs-conhecidos, glossario ou outro.'),
  texto: z.string().min(1).max(2000).describe('O que registrar, em uma ou duas frases.'),
};

/** As ferramentas MCP do Bayeux da v0.5 (especificação, "Ferramentas MCP que o daemon expõe aos agentes"). */
export function definirFerramentas(ctx: ContextoFerramentas): FerramentaBayeux[] {
  return [
    {
      nome: 'atualizar_status',
      alteraProjeto: false,
      descricao:
        'Muda o status da tarefa atual no quadro do Bayeux. Chame ao começar cada etapa ' +
        '(estudando, trabalhando, revisando, testando) e "pronto" quando todos os critérios de aceite estiverem atendidos.',
      entrada: statusEntrada,
      executar: (a) => {
        const { status, motivo } = z.object(statusEntrada).parse(a);
        return ctx.atualizarStatus(status, motivo);
      },
    },
    {
      nome: 'concluir_etapa',
      alteraProjeto: false,
      descricao:
        'Entrega uma etapa da tarefa. Antes, escreva o entregável na pasta da tarefa ' +
        '(estudo.md, execucao.md, revisao.md ou testes.md); ele não pode ficar vazio.',
      entrada: etapaEntrada,
      executar: (a) => ctx.concluirEtapa(z.object(etapaEntrada).parse(a).arquivo),
    },
    {
      nome: 'pedir_ajuda',
      alteraProjeto: false,
      descricao:
        'Pausa e pergunta ao usuário quando faltar uma informação ou decisão que só ele pode dar. ' +
        'A tarefa fica "Aguardando você" e a resposta volta como resultado desta ferramenta.',
      entrada: ajudaEntrada,
      executar: (a) => ctx.pedirAjuda(z.object(ajudaEntrada).parse(a).pergunta),
    },
    {
      nome: 'registrar_memoria',
      alteraProjeto: true,
      descricao:
        'Acrescenta uma decisão, convenção ou bug conhecido à memória do projeto (.bayeux/memoria/<assunto>.md), com data.',
      entrada: memoriaEntrada,
      executar: (a) => {
        const { assunto, texto } = z.object(memoriaEntrada).parse(a);
        return ctx.registrarMemoria(assunto, texto);
      },
    },
  ];
}

/** Roda uma ferramenta e transforma falhas em resposta de erro para o agente (nunca lança). */
export async function executarFerramenta(f: FerramentaBayeux, args: Record<string, unknown>): Promise<ResultadoFerramenta> {
  try {
    return { texto: await f.executar(args), erro: false };
  } catch (erro) {
    if (erro instanceof z.ZodError) {
      return { texto: `Entrada inválida: ${erro.issues.map((i) => `${i.path.join('.') || 'entrada'}: ${i.message}`).join('; ')}`, erro: true };
    }
    if (erro instanceof ErroFerramenta) return { texto: erro.message, erro: true };
    return { texto: `Falha no Bayeux: ${(erro as Error).message}`, erro: true };
  }
}
