import {
  ARQUIVO_DA_ETAPA,
  ARQUIVO_PEDIDO,
  ETAPAS_BASE,
  ROTULO_COMPLEXIDADE,
  ROTULO_TIPO_TAREFA,
  type Complexidade,
  type DetalhesTarefa,
} from '@bayeux/core';
import { paraPasta } from '../instrucoes/texto';

/** Tudo que o prompt cita já foi conferido no disco ou no grafo (anti-alucinação). */
export interface DadosPrompt {
  codigo: string;
  titulo: string;
  detalhes: DetalhesTarefa;
  complexidade: Complexidade;
  /** Notas do grafo, relativas à raiz do projeto. */
  notas: string[];
  /** Arquivos prováveis, relativos à raiz do projeto. */
  arquivos: string[];
  /** Pastas de docs da stack que existem no projeto. */
  docs: string[];
  /** Pasta de entregáveis da tarefa. */
  pasta: string;
  /** Pasta de dados do Bayeux (`.bayeux`; `.bayeux-workspace` num workspace). */
  pastaDados?: string;
}

export const REGRAS =
  'Regras: comece pelos arquivos citados e só explore além deles se faltar algo; proponha um plano antes de alterar código; rode os testes afetados; atualize a memória se tomar uma decisão.';

/** Campos de cada tipo, na ordem em que aparecem no prompt. */
function campos(d: DetalhesTarefa): [string, string][] {
  switch (d.tipo) {
    case 'bug':
      return [
        ['Comportamento atual', d.atual],
        ['Comportamento esperado', d.esperado],
        ['Passos para reproduzir', d.passos],
        ['Logs/prints', d.logs],
      ];
    case 'feature':
      return [
        ['Onde entra', d.ondeEntra],
        ['Comportamento esperado', d.esperado],
        ['Regras de negócio', d.regras],
      ];
    case 'melhoria':
    case 'refatoracao':
      return [
        ['O que incomoda', d.incomoda],
        ['Resultado desejado', d.desejado],
        ['O que não pode mudar', d.naoPodeMudar],
      ];
    case 'documentacao':
    case 'outro':
      return [
        ['Objetivo', d.objetivo],
        ['Resultado esperado', d.esperado],
      ];
  }
}

/** Critério padrão quando o usuário não escreveu nenhum. */
function criteriosPadrao(d: DetalhesTarefa): string[] {
  switch (d.tipo) {
    case 'bug':
      return ['O comportamento esperado acontece', 'Um teste cobre o caso do bug'];
    case 'feature':
      return ['O comportamento esperado acontece', 'Há testes para o novo comportamento'];
    case 'melhoria':
    case 'refatoracao':
      return ['O resultado desejado foi atingido', 'Os testes existentes continuam passando'];
    case 'documentacao':
    case 'outro':
      return ['O objetivo foi atingido'];
  }
}

/** `Rótulo: valor` em uma linha; texto com várias linhas vai abaixo do rótulo. */
function campo(rotulo: string, valor: string): string | null {
  const v = valor.trim();
  if (!v) return null;
  return v.includes('\n') ? `${rotulo}:\n${v}` : `${rotulo}: ${v}`;
}

function lista(itens: string[]): string {
  if (itens.length <= 1) return itens.join('');
  return `${itens.slice(0, -1).join(', ')} e ${itens.at(-1)}`;
}

/** Prompt no formato da especificação ("Estrutura do prompt gerado"), com caminhos simples. */
export function montarPrompt(p: DadosPrompt): string {
  const tipo = ROTULO_TIPO_TAREFA[p.detalhes.tipo];
  const linhas: (string | null)[] = [
    `# Tarefa ${p.codigo} — ${tipo}: ${p.titulo.trim()}`,
    `Tipo: ${tipo.toLowerCase()} · Complexidade: ${ROTULO_COMPLEXIDADE[p.complexidade]}`,
    p.notas.length > 0
      ? `Contexto: leia ${lista(p.notas)}`
      : `Contexto: nenhum lugar do grafo foi escolhido; comece pelo mapa em ${paraPasta('.bayeux/grafo/', p.pastaDados ?? '.bayeux')}`,
    p.arquivos.length > 0 ? `Arquivos prováveis: ${p.arquivos.join(', ')}` : null,
    p.docs.length > 0 ? `Docs da stack: ${p.docs.join(', ')}` : null,
    ...campos(p.detalhes).map(([rotulo, valor]) => campo(rotulo, valor)),
    'Critérios de aceite:',
    ...(p.detalhes.criterios.length > 0 ? p.detalhes.criterios : criteriosPadrao(p.detalhes)).map((c) => `- [ ] ${c}`),
    `Entregáveis: ${p.pasta}/ (${[ARQUIVO_PEDIDO, ...ETAPAS_BASE.map((e) => ARQUIVO_DA_ETAPA[e])].join(', ')})`,
    REGRAS,
  ];
  return `${linhas.filter((l): l is string => l !== null).join('\n')}\n`;
}

/** Troca o código no título do prompt (quando outra tarefa pegou o número da prévia). */
export function trocarCodigo(prompt: string, de: string, para: string, tarefas: string): string {
  if (de === para) return prompt;
  return prompt
    .replace(new RegExp(`^# Tarefa ${de}\\b`, 'm'), `# Tarefa ${para}`)
    .replace(new RegExp(`${tarefas.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/${de}(?=[-/])`, 'g'), `${tarefas}/${para}`);
}
