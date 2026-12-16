import { ARQUIVO_DA_ETAPA, ARQUIVOS_RESERVADOS, EditarCamposTarefa, EntradaEntrega, ETAPAS, ExemploTestado, PASTA_PROVAS } from '@bayeux/core';
import { z } from 'zod';
import { definirFerramentasDocs, type ContextoDocs } from './docs.js';

export { definirFerramentasDocs, formatarBusca, formatarResolucao, formatarResumo, type ContextoDocs } from './docs.js';

/** Nome do servidor MCP do Bayeux nas sessões: as ferramentas aparecem como `mcp__bayeux__<nome>`. */
export const NOME_SERVIDOR = 'bayeux';

export function nomeNoProvedor(nome: string): string {
  return `mcp__${NOME_SERVIDOR}__${nome}`;
}

/**
 * Status que o agente pode pôr sozinho. `para-revisar` vem de `entregar_para_revisao`, `aguardando` de
 * `pedir_ajuda`; `pronto` é só do usuário (aprovando a entrega); `falhou` e `bloqueado` são do sistema.
 */
export const STATUS_DO_AGENTE = ['estudando', 'trabalhando', 'revisando', 'testando'] as const;
export type StatusDoAgente = (typeof STATUS_DO_AGENTE)[number];

/** Entregáveis das etapas embutidas; etapas próprias da equipe têm o seu (o daemon confere). */
export const ENTREGAVEIS = ETAPAS.map((e) => ARQUIVO_DA_ETAPA[e]) as [string, ...string[]];

/**
 * O que as ferramentas fazem, implementado pelo daemon para a tarefa da sessão.
 * Cada função devolve o texto que o agente recebe; um erro vira resposta de erro da ferramenta.
 */
export interface ContextoFerramentas extends ContextoDocs {
  atualizarStatus(status: StatusDoAgente, motivo: string | undefined): Promise<string>;
  /** Move a tarefa para a coluna do quadro (v0.13); só a coluna, nunca o estado. */
  moverColuna(coluna: string, motivo: string | undefined): Promise<string>;
  concluirEtapa(
    arquivo: string,
    extra: { conteudo?: string; resultado?: 'aprovado' | 'reprovado'; motivo?: string; repositorios?: string[] },
  ): Promise<string>;
  /** Tarefas do projeto com etapa, agente, travas e as últimas mensagens entre agentes (v0.10). */
  verQuadro(): Promise<string>;
  /** Pergunta pontual a outro agente; volta com a resposta dele, registrada no quadro (v0.10). */
  enviarMensagem(agente: string, texto: string): Promise<string>;
  /** Só resolve quando o usuário responde; devolve a resposta. */
  pedirAjuda(pergunta: string, opcoes: { rotulo: string; descricao: string }[], multipla: boolean): Promise<string>;
  registrarMemoria(assunto: string, texto: string): Promise<string>;
  /** Põe a tarefa em "Para revisar" com o resumo e as provas; volta na hora (o usuário revisa depois). */
  entregarParaRevisao(entrega: EntradaEntrega): Promise<string>;
  /** Um exemplo do pacote de docs rodou com sucesso no projeto: o pacote vira verificado (v0.8). */
  exemploTestado(entrada: ExemploTestado): Promise<string>;
}

/**
 * Campos da tarefa (e da issue, pelo board), pela porta única do processo de entrega (v0.14). Contexto sem ele não
 * oferece a ferramenta `atualizar_campos_issue`.
 */
export interface ContextoCamposIssue {
  atualizarCamposIssue(campos: CamposIssue): Promise<string>;
}

/** Campos que o agente pode pedir para mudar na tarefa e na issue (v0.14). */
export const CamposIssue = EditarCamposTarefa.omit({ tipoNoBoard: true }).extend({
  responsavel: z.string().trim().min(1).max(100).optional().describe('Login do GitHub de quem fica responsável pela issue.'),
});
export type CamposIssue = z.infer<typeof CamposIssue>;
const camposIssueEntrada = {
  campos: CamposIssue.refine((c) => Object.keys(c).length > 0, 'Mande ao menos um campo.').describe(
    'Só os campos que mudam: inicio e entrega (AAAA-MM-DD), prioridade, tamanho, pontos, labels e responsavel.',
  ),
};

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
  arquivo: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,59}\.md$/, 'Só o nome do arquivo .md do entregável (ex.: estudo.md).')
    .refine((a) => !(ARQUIVOS_RESERVADOS as readonly string[]).includes(a), 'Este arquivo não é um entregável de etapa.')
    .describe('Entregável da sua etapa, só o nome do arquivo (ex.: estudo.md, ou ux.md numa etapa própria da equipe).'),
  conteudo: z
    .string()
    .max(100_000)
    .optional()
    .describe('O entregável inteiro, em markdown. Use quando você só lê (sem Write): o Bayeux grava o arquivo na pasta da tarefa.'),
  resultado: z
    .enum(['aprovado', 'reprovado'])
    .optional()
    .describe('Revisão e testes: aprovado, ou reprovado para devolver a tarefa a quem corrige.'),
  motivo: z.string().max(4000).optional().describe('Ao reprovar: o que precisa mudar, com caminho:linha quando couber.'),
  repositorios: z
    .array(z.string().min(1).max(120))
    .min(1)
    .max(20)
    .optional()
    .describe('Ao reprovar numa tarefa com vários repositórios: os que precisam de correção (ex.: ["wave-front"]). A tarefa volta só para a implementação deles.'),
};
const mensagemEntrada = {
  agente: z
    .string()
    .min(1)
    .max(120)
    .describe('O agente perguntado: o id na equipe desta tarefa (ex.: analista) ou "T-012/dev" para o de outra tarefa.'),
  texto: z.string().min(1).max(4000).describe('A pergunta, curta e com o contexto necessário.'),
};
const ajudaEntrada = {
  pergunta: z.string().min(1).max(4000).describe('A pergunta para o usuário, com o contexto necessário para respondê-la.'),
  opcoes: z
    .array(
      z.object({
        rotulo: z.string().trim().min(1).max(120).describe('A opção, curta.'),
        descricao: z.string().max(400).default('').describe('O que a opção implica.'),
      }),
    )
    .max(8)
    .default([])
    .describe('Para perguntas de escolha: as opções, com a recomendada primeiro. O usuário também pode escrever uma resposta própria.'),
  multipla: z.boolean().default(false).describe('Se o usuário pode marcar mais de uma opção.'),
};
const memoriaEntrada = {
  assunto: z
    .string()
    .min(1)
    .max(60)
    .describe('Assunto da memória, que vira o arquivo: decisoes, convencoes, bugs-conhecidos, glossario ou outro.'),
  texto: z.string().min(1).max(2000).describe('O que registrar, em uma ou duas frases.'),
};

const moverColunaEntrada = {
  coluna: z.string().min(1).max(60).describe('Nome da coluna do quadro, como aparece nele (ex.: "In review").'),
  motivo: z.string().max(500).optional().describe('Por que mover, em uma frase.'),
};

/** As ferramentas MCP do Bayeux da v0.5 (especificação, "Ferramentas MCP que o daemon expõe aos agentes"). */
export function definirFerramentas(ctx: ContextoFerramentas & Partial<ContextoCamposIssue>): FerramentaBayeux[] {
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
      nome: 'mover_coluna',
      alteraProjeto: false,
      descricao:
        'Move a tarefa para uma coluna do quadro (o mesmo que mover no GitHub). Só muda a coluna: não aprova, não entrega e não faz push.',
      entrada: moverColunaEntrada,
      executar: (a) => {
        const { coluna, motivo } = z.object(moverColunaEntrada).parse(a);
        return ctx.moverColuna(coluna, motivo);
      },
    },
    {
      nome: 'concluir_etapa',
      alteraProjeto: false,
      descricao:
        'Entrega uma etapa da tarefa. Escreva antes o entregável na pasta da tarefa ' +
        '(estudo.md, execucao.md, revisao.md, seguranca.md ou testes.md) ou mande o texto em `conteudo`; ele não pode ficar vazio. ' +
        'Numa equipe, revisão e testes mandam `resultado` (e o `motivo` ao reprovar): o Bayeux acorda o próximo agente ou devolve a tarefa.',
      entrada: etapaEntrada,
      executar: (a) => {
        const { arquivo, ...extra } = z
          .object(etapaEntrada)
          .refine((e) => !e.repositorios || e.resultado === 'reprovado', 'Mande `repositorios` só ao reprovar.')
          .parse(a);
        return ctx.concluirEtapa(arquivo, extra);
      },
    },
    {
      nome: 'ver_quadro',
      alteraProjeto: false,
      descricao: 'Mostra o quadro do projeto: as tarefas, a etapa e o agente de cada uma, as travas por área e as últimas mensagens entre agentes.',
      entrada: {},
      executar: () => ctx.verQuadro(),
    },
    {
      nome: 'enviar_mensagem',
      alteraProjeto: false,
      descricao:
        'Pergunta pontual a outro agente (da equipe desta tarefa ou de outra tarefa do projeto), registrada no quadro. ' +
        'Ele responde com base no próprio entregável; use para dúvidas sobre o trabalho dele, não para pedir que faça algo.',
      entrada: mensagemEntrada,
      executar: (a) => {
        const { agente, texto } = z.object(mensagemEntrada).parse(a);
        return ctx.enviarMensagem(agente, texto);
      },
    },
    {
      nome: 'pedir_ajuda',
      alteraProjeto: false,
      descricao:
        'Pausa e pergunta ao usuário quando faltar uma informação ou decisão que só ele pode dar. ' +
        'Para escolher entre caminhos, mande as opções em `opcoes` (não escreva a), b), c) no texto): o app mostra cada uma para marcar, ' +
        'com campo para resposta própria. A tarefa fica "Aguardando você" e a resposta volta como resultado desta ferramenta.',
      entrada: ajudaEntrada,
      executar: (a) => {
        const e = z.object(ajudaEntrada).parse(a);
        return ctx.pedirAjuda(e.pergunta, e.opcoes, e.multipla);
      },
    },
    {
      nome: 'entregar_para_revisao',
      alteraProjeto: true,
      descricao:
        'Último passo da tarefa: entrega para o usuário revisar (status "Para revisar"; só ele põe Pronto). ' +
        'Mande o resumo do que foi feito, cada critério de aceite com atendido e como verificou, os comandos que rodou ' +
        `(testes, lint, build) com o resultado e, se a mudança for visual, os prints salvos em <pasta da tarefa>/${PASTA_PROVAS}/. ` +
        'Os arquivos alterados o Bayeux pega do git. Em `git`, os textos de commit e PR no padrão do projeto, quando as instruções da tarefa pedirem. ' +
        'Depois de entregar, termine com um resumo curto e espere a revisão.',
      entrada: EntradaEntrega.shape,
      executar: (a) => ctx.entregarParaRevisao(EntradaEntrega.parse(a)),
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
    ...(ctx.atualizarCamposIssue
      ? [
          {
            nome: 'atualizar_campos_issue',
            // Escreve no GitHub (responsável, labels, campos do board): negada no modo plano.
            alteraProjeto: true,
            descricao:
              'Muda campos da tarefa e da issue no board (início, entrega, prioridade, tamanho, pontos, labels, responsável). ' +
              'Use no lugar de `gh issue edit` ou `gh project item-edit`, que são negados. Campos que o passo do processo ' +
              'não declara pedem a aprovação do usuário antes; a resposta diz se já mudou ou se espera o sim.',
            entrada: camposIssueEntrada,
            executar: (a: Record<string, unknown>) => ctx.atualizarCamposIssue!(z.object(camposIssueEntrada).parse(a).campos),
          } satisfies FerramentaBayeux,
        ]
      : []),
    ...definirFerramentasDocs(ctx),
    {
      nome: 'exemplo_testado',
      alteraProjeto: false,
      descricao:
        'Informa que um exemplo de um pacote de documentação (arquivo em exemplos/) rodou com sucesso neste projeto. ' +
        'Mande o comando que rodou e a saída: a prova fica à vista do usuário, que confirma antes de o pacote virar "verificado". ' +
        'Só use depois de rodar de verdade.',
      entrada: ExemploTestado.shape,
      executar: (a) => ctx.exemploTestado(ExemploTestado.parse(a)),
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
