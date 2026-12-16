import type { AmbienteConta } from './contas.js';
import {
  entregavelDaCopia,
  etapaBase,
  repoDaEtapa,
  type ConteudoPergunta,
  type JanelaLimite,
  type ModoPermissao,
  type RespostaPergunta,
} from '@bayeux/core';
import { executarFerramenta } from '@bayeux/mcp-server';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Canal } from './canal.js';
import { regraCobre, regraPara } from './permissoes.js';
import { negarEscritaGithub, regrasDaSessao } from './github-negado.js';
import { ambienteDaSessao } from './ambiente.js';
import { somarUso, zerado, type UsoAcumulado, type UsoModelo } from './uso.js';
import {
  ErroProvedor,
  type AIProvider,
  type Custo,
  type EventoAgente,
  type OpcoesResumo,
  type OpcoesSessao,
  type Resumo,
  type SessaoProvedor,
  type VerificacaoLimites,
} from './tipos.js';

/** Janela de contexto simulada. */
export const JANELA_CONTEXTO_FAKE = 200_000;

/** Modelo do uso simulado quando a sessão não fixou um. */
export const MODELO_FAKE = 'modelo-fake';

/** Um passo do agente simulado. */
export type PassoRoteiro =
  | { tipo: 'texto'; texto: string }
  /** Chama uma ferramenta MCP do Bayeux, como o agente real faria. */
  | { tipo: 'bayeux'; nome: string; args: Record<string, unknown> }
  /**
   * Escreve um arquivo (o agente real usaria a ferramenta Write): na pasta da tarefa ou, com `naRaiz`,
   * relativo à raiz do projeto. Com `base64`, `texto` é o conteúdo binário em base64 (ex.: um print).
   */
  | { tipo: 'escrever'; arquivo: string; texto: string; naRaiz?: boolean; base64?: boolean }
  /** Pede permissão para rodar um comando no terminal; negado, o roteiro segue com um aviso. */
  | { tipo: 'permissao'; comando: string }
  /** No modo plano, apresenta o plano (como o `ExitPlanMode`); fora dele, não faz nada. */
  | { tipo: 'plano'; plano: string }
  /** Para de vez com erro, como uma falha do provedor. */
  | { tipo: 'falhar'; mensagem: string }
  /** Fica parado até ser interrompido (para testar a retomada). */
  | { tipo: 'travar' }
  /**
   * Roda um comando "em segundo plano" (como o Bash com `run_in_background`) e espera até ele ser
   * parado por `pararFundo`; a interrupção do agente também o encerra.
   */
  | { tipo: 'fundo'; comando: string };

/** Roteiro de cada `enviar`: o primeiro da sessão e os seguintes (mensagens do usuário depois). */
export interface Roteiros {
  inicial: PassoRoteiro[];
  /** Resposta a uma mensagem nova; `{mensagem}` é trocado pelo texto do usuário. */
  seguinte: PassoRoteiro[];
  /**
   * Equipes (v0.10): o roteiro inicial de cada etapa, um por rodada (a 1ª sessão da etapa usa o
   * primeiro, a 2ª o segundo...; depois do último, repete o último). Sessões sem etapa usam `inicial`.
   */
  porEtapa?: Partial<Record<string, PassoRoteiro[][]>>;
  /**
   * Processo de entrega (v0.14): o roteiro de cada passo `agente`, um por rodada (como `porEtapa`). Passo sem roteiro
   * conclui com o entregável `passo-<id>.md` (`roteiroDoPasso`).
   */
  porPasso?: Partial<Record<string, PassoRoteiro[][]>>;
}

/** Roteiro de um passo `agente` sem roteiro próprio: conclui o passo com o entregável `passo-<id>.md`. */
export function roteiroDoPasso(passo: string): PassoRoteiro[] {
  return [
    { tipo: 'bayeux', nome: 'concluir_etapa', args: { arquivo: `passo-${passo}.md`, conteudo: `# Passo ${passo}\n\nFeito pelo agente simulado do Bayeux.\n` } },
  ];
}

/**
 * Roteiro antigo (um agente faz tudo) rodando numa equipe: corta `inicial` nos `concluir_etapa`. Cada
 * etapa fica com os passos até o seu entregável; a última leva o resto (memória, provas, entrega). As
 * etapas que julgam (revisão, testes, segurança) aprovam.
 */
export function roteiroDaEtapa(inicial: PassoRoteiro[], etapaDaSessao: string, ultima: boolean, julgaEtapa = julga(etapaBase(etapaDaSessao))): PassoRoteiro[] {
  // Cópia da etapa para um repositório (v0.12, `execucao@backend`): o mesmo roteiro, com o entregável dela.
  if (repoDaEtapa(etapaDaSessao)) return paraCopia(roteiroDaEtapa(inicial, etapaBase(etapaDaSessao), ultima, julgaEtapa), etapaDaSessao);
  const etapa = etapaDaSessao;
  const arquivo = `${etapa}.md`;
  const fim = inicial.findIndex((p) => p.tipo === 'bayeux' && p.nome === 'concluir_etapa' && p.args.arquivo === arquivo);
  if (fim < 0) return [{ tipo: 'bayeux', nome: 'concluir_etapa', args: { arquivo, conteudo: `# ${etapa}\n`, ...(julgaEtapa ? { resultado: 'aprovado' } : {}) } }];
  let inicio = 0;
  for (let i = fim - 1; i >= 0; i--) {
    const p = inicial[i]!;
    if (p.tipo === 'bayeux' && p.nome === 'concluir_etapa') {
      inicio = i + 1;
      break;
    }
  }
  const passos = inicial.slice(inicio, ultima ? inicial.length : fim + 1).map((p, i) =>
    i === fim - inicio && p.tipo === 'bayeux' && julga(etapa) ? { ...p, args: { ...p.args, resultado: 'aprovado' } } : p,
  );
  // A última etapa não deve concluir as outras de novo: só a sua.
  return passos.filter((p, i) => i <= fim - inicio || !(p.tipo === 'bayeux' && p.nome === 'concluir_etapa'));
}

const julga = (etapa: string) => etapa === 'revisao' || etapa === 'testes' || etapa === 'seguranca';

/**
 * Roteiro de uma etapa na cópia para um repositório (v0.12): o entregável `<etapa>.md` vira o da cópia
 * (`execucao.md` → `execucao-backend.md`) ao escrever e ao concluir.
 */
export function paraCopia(passos: PassoRoteiro[], etapa: string): PassoRoteiro[] {
  const repo = repoDaEtapa(etapa);
  if (!repo) return passos;
  const de = `${etapaBase(etapa)}.md`;
  const para = entregavelDaCopia(de, repo);
  return passos.map((p) => {
    if (p.tipo === 'escrever' && !p.naRaiz && p.arquivo === de) return { ...p, arquivo: para };
    if (p.tipo === 'bayeux' && p.nome === 'concluir_etapa' && p.args.arquivo === de) return { ...p, args: { ...p.args, arquivo: para } };
    return p;
  });
}

const entregavel = (etapa: string, arquivo: string): PassoRoteiro[] => [
  { tipo: 'escrever', arquivo, texto: `# ${etapa}\n\nEscrito pelo agente simulado do Bayeux.\n` },
  { tipo: 'bayeux', nome: 'concluir_etapa', args: { arquivo } },
];

/** Etapa de equipe que só escreve e conclui (o agente de leitura manda o conteúdo pela ferramenta). */
const etapaLeitura = (status: string, arquivo: string, texto: string, extra: Record<string, unknown> = {}): PassoRoteiro[] => [
  { tipo: 'bayeux', nome: 'atualizar_status', args: { status } },
  { tipo: 'bayeux', nome: 'concluir_etapa', args: { arquivo, conteudo: texto, ...extra } },
];

/** Print mínimo (PNG 1×1) para o roteiro simulado entregar como prova. */
const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/** Fluxo do "Pronto quando" da v0.5: status até a entrega para revisão, uma permissão, uma pergunta, os quatro entregáveis e as provas. */
export const ROTEIRO_PADRAO: Roteiros = {
  inicial: [
    { tipo: 'texto', texto: 'Vou estudar a tarefa e o grafo antes de mexer no código.' },
    {
      tipo: 'bayeux',
      nome: 'atualizar_status',
      args: { status: 'estudando', motivo: 'Lendo o pedido e as notas do grafo.' },
    },
    {
      tipo: 'plano',
      plano: '1. Mostrar a mensagem de cupom vencido no checkout.\n2. Cobrir o caso com um teste.',
    },
    ...entregavel('Estudo', 'estudo.md'),
    { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'trabalhando' } },
    { tipo: 'permissao', comando: 'pnpm test' },
    {
      tipo: 'bayeux',
      nome: 'pedir_ajuda',
      args: {
        pergunta: 'Qual mensagem devo mostrar quando o cupom estiver vencido?',
        opcoes: [
          { rotulo: 'Cupom vencido', descricao: 'Curta, no campo do cupom.' },
          { rotulo: 'Este cupom venceu', descricao: 'Frase completa.' },
        ],
      },
    },
    {
      tipo: 'escrever',
      naRaiz: true,
      arquivo: 'src/cupom-vencido.ts',
      texto: "export const MENSAGEM_CUPOM_VENCIDO = 'Este cupom venceu.';\n",
    },
    ...entregavel('Execução', 'execucao.md'),
    { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'revisando' } },
    ...entregavel('Revisão', 'revisao.md'),
    { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'testando' } },
    ...entregavel('Testes', 'testes.md'),
    {
      tipo: 'bayeux',
      nome: 'registrar_memoria',
      args: {
        assunto: 'decisoes',
        texto: 'Cupom vencido mostra a mensagem combinada com o usuário.',
      },
    },
    { tipo: 'escrever', arquivo: 'provas/checkout.png', texto: PNG_1X1, base64: true },
    {
      tipo: 'bayeux',
      nome: 'entregar_para_revisao',
      args: {
        resumo: 'O checkout mostra a mensagem combinada quando o cupom está vencido.',
        criterios: [
          {
            criterio: 'O comportamento esperado acontece',
            atendido: true,
            como: 'Apliquei um cupom vencido no checkout e a mensagem apareceu.',
          },
          {
            criterio: 'Um teste cobre o caso do bug',
            atendido: true,
            como: 'Teste novo do cupom vencido.',
          },
        ],
        comandos: [{ comando: 'pnpm test', ok: true, resultado: '12 testes passaram.' }],
        provas: [{ arquivo: 'checkout.png', legenda: 'Checkout com o cupom vencido' }],
      },
    },
    {
      tipo: 'texto',
      texto: 'Entreguei para revisão: todos os critérios de aceite foram atendidos.',
    },
  ],
  seguinte: [{ tipo: 'texto', texto: 'Recebi: {mensagem}' }],
};

/**
 * Processo de entrega (v0.14, `BAYEUX_FAKE_ROTEIRO=processo`): o passo `equipe` (agente único) muda o código e entrega;
 * cada passo `agente` conclui com `passo-<id>.md`, e o `portoes` (a skill de entrega) entrega para revisão com o texto do
 * PR. Roda o processo do PainelWave do começo ao PR em rascunho.
 */
export const ROTEIRO_PROCESSO: Roteiros = {
  inicial: [
    { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'trabalhando' } },
    { tipo: 'escrever', naRaiz: true, arquivo: 'src/bayeux-teste.txt', texto: 'Escrito pelo agente simulado do Bayeux.\n' },
    { tipo: 'bayeux', nome: 'entregar_para_revisao', args: { resumo: 'Mudança feita pelo agente simulado do Bayeux.' } },
    { tipo: 'texto', texto: 'Código pronto; o processo segue para os portões.' },
  ],
  seguinte: ROTEIRO_PADRAO.seguinte,
  porPasso: {
    portoes: [
      [
        { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'testando' } },
        {
          tipo: 'bayeux',
          nome: 'entregar_para_revisao',
          args: {
            resumo: 'Portões conferidos: testes passaram e a evidência está no corpo do PR.',
            comandos: [{ comando: 'pnpm test', ok: true, resultado: 'Testes passaram.' }],
            git: { tituloPr: 'Mudança feita pelo agente simulado', descricaoPr: '## O que mudou\n\nMudança feita pelo agente simulado do Bayeux.' },
          },
        },
        { tipo: 'texto', texto: 'Entreguei com o texto do PR no formato da skill.' },
      ],
    ],
  },
};

/**
 * Roteiro do "Pronto quando" da v0.10: cada etapa é um agente. Na 1ª rodada a revisão reprova e a
 * tarefa volta para a execução; na 2ª aprova, os testes passam e o testador entrega para revisão.
 */
export const ROTEIRO_EQUIPE: Roteiros = {
  inicial: ROTEIRO_PADRAO.inicial,
  seguinte: ROTEIRO_PADRAO.seguinte,
  porEtapa: {
    estudo: [
      [
        { tipo: 'texto', texto: 'Sou o analista: vou ler o pedido e as notas do grafo.' },
        ...etapaLeitura('estudando', 'estudo.md', '# Estudo\n\nPlano: mostrar a mensagem de cupom vencido e cobrir com um teste.\n'),
      ],
    ],
    execucao: [
      [
        { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'trabalhando' } },
        { tipo: 'escrever', naRaiz: true, arquivo: 'src/cupom-vencido.ts', texto: "export const MENSAGEM_CUPOM_VENCIDO = 'Cupom vencido';\n" },
        ...entregavel('Execução', 'execucao.md'),
      ],
      [
        { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'trabalhando' } },
        { tipo: 'escrever', naRaiz: true, arquivo: 'src/cupom-vencido.ts', texto: "export const MENSAGEM_CUPOM_VENCIDO = 'Este cupom venceu.';\n" },
        ...entregavel('Execução (ajustada)', 'execucao.md'),
      ],
    ],
    revisao: [
      etapaLeitura('revisando', 'revisao.md', '# Revisão\n\nReprovada: a mensagem não segue o texto combinado.\n', {
        resultado: 'reprovado',
        motivo: 'A mensagem deve ser a frase completa "Este cupom venceu."',
      }),
      etapaLeitura('revisando', 'revisao.md', '# Revisão\n\nAprovada.\n', { resultado: 'aprovado' }),
    ],
    testes: [
      [
        ...etapaLeitura('testando', 'testes.md', '# Testes\n\n12 testes passaram.\n', { resultado: 'aprovado' }),
        {
          tipo: 'bayeux',
          nome: 'entregar_para_revisao',
          args: {
            resumo: 'O checkout mostra "Este cupom venceu." quando o cupom está vencido.',
            criterios: [{ criterio: 'O comportamento esperado acontece', atendido: true, como: 'Teste do cupom vencido.' }],
            comandos: [{ comando: 'pnpm test', ok: true, resultado: '12 testes passaram.' }],
          },
        },
        { tipo: 'texto', texto: 'Testes passaram; entreguei para revisão.' },
      ],
    ],
  },
};

/**
 * Roteiro de uma tarefa de workspace com vários repositórios (v0.12): o estudo escreve o entregável, cada
 * `execucao@<repo>` escreve `src/bayeux-teste.txt` no seu `cwd` (o worktree do repositório), a revisão e
 * os testes aprovam e os testes entregam para revisão.
 */
export const ROTEIRO_WORKSPACE: Roteiros = {
  inicial: ROTEIRO_PADRAO.inicial,
  seguinte: ROTEIRO_PADRAO.seguinte,
  porEtapa: {
    estudo: [
      [
        { tipo: 'texto', texto: 'Sou o analista: vou ler o pedido e os repositórios da tarefa.' },
        ...etapaLeitura('estudando', 'estudo.md', '# Estudo\n\nPlano: mudar cada repositório, na ordem da tarefa.\n'),
      ],
    ],
    execucao: [
      [
        { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'trabalhando' } },
        { tipo: 'escrever', naRaiz: true, arquivo: 'src/bayeux-teste.txt', texto: 'Escrito pelo agente simulado do Bayeux.\n' },
        ...entregavel('Execução', 'execucao.md'),
      ],
    ],
    revisao: [etapaLeitura('revisando', 'revisao.md', '# Revisão\n\nAprovada.\n', { resultado: 'aprovado' })],
    testes: [
      [
        ...etapaLeitura('testando', 'testes.md', '# Testes\n\nTodos passaram.\n', { resultado: 'aprovado' }),
        {
          tipo: 'bayeux',
          nome: 'entregar_para_revisao',
          args: {
            resumo: 'Cada repositório da tarefa recebeu a mudança.',
            criterios: [{ criterio: 'O comportamento esperado acontece', atendido: true, como: 'Testes dos repositórios.' }],
            comandos: [{ comando: 'pnpm test', ok: true, resultado: 'Todos passaram.' }],
          },
        },
        { tipo: 'texto', texto: 'Testes passaram; entreguei para revisão.' },
      ],
    ],
  },
};

/**
 * Roteiro do "Pronto quando" da v0.8: antes de mexer no código, o agente consulta a documentação
 * local do Stripe com `buscar_docs`, em vez de escrever a API de memória.
 */
export const ROTEIRO_COM_DOCS: Roteiros = {
  inicial: [
    ROTEIRO_PADRAO.inicial[0]!,
    ROTEIRO_PADRAO.inicial[1]!,
    {
      tipo: 'texto',
      texto: 'Antes de usar a API do Stripe, vou consultar a documentação da versão do projeto.',
    },
    {
      tipo: 'bayeux',
      nome: 'buscar_docs',
      args: { lib: 'stripe', tema: 'verificar assinatura do webhook' },
    },
    ...ROTEIRO_PADRAO.inicial.slice(2),
  ],
  seguinte: ROTEIRO_PADRAO.seguinte,
};

const slug = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'topico';

/**
 * Resposta simulada do pesquisador de pacotes de docs (v0.8), em JSON como o modelo real devolveria,
 * montada só com o que está no prompt (títulos e textos das páginas). `null` se não for um pedido dele.
 */
function respostaDoPesquisador(opts: OpcoesResumo): string | null {
  const etapa = /bayeux:pacote-docs:(estrutura|topico|ajuste)/.exec(opts.sistema)?.[1];
  if (!etapa) return null;
  const paginas = [
    ...opts.prompt.matchAll(
      /^### Página (\d+) — (.+?) \((\S+)\)\n\n([\s\S]*?)(?=\n\n### Página |\n<\/fonte>)/gm,
    ),
  ].map((m) => ({
    n: Number(m[1]),
    titulo: m[2]!,
    texto: m[4]!.trim(),
  }));
  if (etapa === 'estrutura') {
    const primeira = paginas[0]?.texto.slice(0, 300) ?? '';
    return JSON.stringify({
      resumo: `# Resumo simulado\n\n${primeira}`,
      mudancas: '# Mudanças\n\nResumo simulado: a fonte não detalha mudanças.',
      armadilhas: '# Armadilhas\n\n- Resumo simulado: confira a documentação oficial.',
      topicos: paginas
        .slice(1, 3)
        .map((p) => ({ arquivo: slug(p.titulo), titulo: p.titulo, paginas: [p.n] })),
    });
  }
  if (etapa === 'topico') {
    const t = /^Tópico: (.+) \(arquivo topicos\/(.+)\.md\)$/m.exec(opts.prompt);
    const titulo = t?.[1] ?? 'Tópico';
    return JSON.stringify({
      conteudo: `# ${titulo}\n\n## Da fonte\n\n${paginas
        .map((p) => p.texto)
        .join('\n\n')
        .slice(0, 1500)}`,
      exemplos: [
        { arquivo: `${t?.[2] ?? 'exemplo'}.ts`, conteudo: `// Exemplo simulado: ${titulo}\n` },
      ],
    });
  }
  const pedido = /^Pedido do usuário: (.+)$/m.exec(opts.prompt)?.[1] ?? '';
  const alvo = /^Arquivo a ajustar: (.+)$/m.exec(opts.prompt)?.[1] ?? 'resumo.md';
  const atual =
    new RegExp(
      `=== ${alvo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} ===\n([\\s\\S]*?)(?=\n\n=== |\n\nMaterial da fonte:|$)`,
    ).exec(opts.prompt)?.[1] ?? '';
  return JSON.stringify({
    arquivos: [{ caminho: alvo, conteudo: `${atual.trimEnd()}\n\n## Ajuste\n\n${pedido}\n` }],
  });
}

interface Registro {
  opts: OpcoesSessao;
  vezes: number;
  custo: Custo;
  /** Acumulado como o do Claude Code: a sessão retomada continua do total salvo. */
  usoAcumulado: UsoAcumulado;
  rodando: {
    canal: Canal<EventoAgente>;
    interrompido: boolean;
    acordar: () => void;
    fundo: Map<string, () => void>;
  } | null;
  perguntas: Map<string, (r: RespostaPergunta | null) => void>;
  /** Rodada da etapa (0 = primeira sessão dela nesta tarefa). */
  rodada: number;
}

export interface ChamadaFake {
  sessaoId: string;
  mensagem: string;
  /** `true` quando a sessão já tinha rodado antes (equivale ao `resume` do Claude Code). */
  retomada: boolean;
  /** Variáveis da conta recebidas pela sessão (o teste confere o perfil de cada conversa). */
  ambiente: AmbienteConta;
}

/**
 * Agente simulado: segue um roteiro, chama as ferramentas MCP de verdade e pede permissões e respostas
 * pelo mesmo caminho do Claude Code. Testa os fluxos sem gastar tokens.
 */
export class FakeProvider implements AIProvider {
  readonly id = 'fake' as const;
  readonly chamadas: ChamadaFake[] = [];
  /** Modos pedidos pelo daemon, na ordem. */
  readonly modos: ModoPermissao[] = [];
  /** Opções recebidas ao iniciar ou retomar cada sessão (o teste confere agentes e plugins). */
  readonly opcoesRecebidas: OpcoesSessao[] = [];
  /** Ambiente que o processo do agente receberia em cada sessão iniciada ou retomada (`ambienteDaSessao`). */
  readonly ambientesRecebidos: Record<string, string>[] = [];
  private readonly sessoes = new Map<string, Registro>();

  constructor(
    private readonly roteiros: Roteiros = ROTEIRO_PADRAO,
    /** Pausa entre os passos, para a interface mostrar cada status. */
    private readonly atrasoMs = 0,
  ) {}

  /** Resultado de cada ferramenta do Bayeux chamada pelo roteiro (o que o agente "leu"), na ordem. */
  readonly resultados: { nome: string; texto: string; erro: boolean }[] = [];
  /** Pedidos de resumo recebidos, na ordem. */
  readonly resumos: OpcoesResumo[] = [];
  /** Testes: troca a resposta dos resumos (ex.: o Bay tentando confirmar sozinho). */
  respostaResumo?: (opts: OpcoesResumo) => string;
  /** Limites que o agente simulado informa a cada vez e no "Atualizar agora" (`null` = não informa). */
  limites: JanelaLimite[] | null = null;
  /** Servidores MCP que a sessão simulada "carrega" (além do Bayeux). */
  mcps: string[] = [];
  /** Verificações de limite pedidas (o teste confere a conta). */
  readonly verificacoes: { cwd: string; ambiente?: Record<string, string | undefined> }[] = [];
  /** Sessões compactadas, na ordem. */
  readonly compactacoes: string[] = [];
  /** Custo simulado de cada vez, em US$ (testes de orçamento). */
  usdPorVez = 0.001;
  /** Sessões iniciadas por pasta de tarefa e etapa, para escolher o roteiro da rodada. */
  private readonly rodadas = new Map<string, number>();

  verificarLimites(opts: {
    cwd: string;
    ambiente?: Record<string, string | undefined>;
  }): Promise<VerificacaoLimites> {
    this.verificacoes.push(opts);
    if (opts.ambiente?.ANTHROPIC_API_KEY)
      return Promise.resolve({ janelas: [], uso: [], semLimites: true });
    const uso = [
      {
        modelo: 'haiku',
        tokensEntrada: 10,
        tokensSaida: 1,
        tokensCacheLido: 0,
        tokensCacheCriado: 0,
        usd: 0.0003,
        estimado: false,
      },
    ];
    return Promise.resolve({ janelas: this.limites ?? [], uso, semLimites: false });
  }

  compactar(
    sessaoId: string,
  ): Promise<{ resumo: string; uso: UsoModelo[]; acumulado: UsoAcumulado }> {
    const r = this.sessoes.get(sessaoId);
    if (!r) return Promise.reject(new ErroProvedor('Sessão desconhecida.'));
    if (r.rodando)
      return Promise.reject(
        new ErroProvedor('O agente está trabalhando: interrompa antes de compactar.'),
      );
    if (r.vezes === 0)
      return Promise.reject(
        new ErroProvedor('A conversa ainda não começou: não há o que compactar.'),
      );
    this.compactacoes.push(sessaoId);
    const evento = this.uso(r);
    if (evento.tipo !== 'uso') throw new Error('inesperado');
    return Promise.resolve({
      resumo: `Resumo simulado da conversa (${r.vezes} vezes).`,
      uso: evento.uso,
      acumulado: evento.acumulado,
    });
  }

  /** Resumo determinístico: o modelo e o nome do primeiro arquivo citado no prompt. */
  resumir(opts: OpcoesResumo): Promise<Resumo> {
    if (opts.sinal?.aborted) return Promise.reject(new ErroProvedor('Resumo cancelado.'));
    this.resumos.push(opts);
    if (this.respostaResumo) return Promise.resolve({ texto: this.respostaResumo(opts), usd: 0.001 });
    const pesquisa = respostaDoPesquisador(opts);
    if (pesquisa !== null) return Promise.resolve({ texto: pesquisa, usd: 0.002 });
    if (opts.sistema.startsWith('bayeux:assistente')) return Promise.resolve({ texto: respostaDoAssistente(opts), usd: 0.004 });
    if (opts.sistema.startsWith('bayeux:processo')) return Promise.resolve({ texto: respostaDoProcesso(opts), usd: 0.004 });
    if (opts.sistema.startsWith('bayeux:pedido')) return Promise.resolve({ texto: respostaDoPedido(opts), usd: 0.003 });
    if (opts.sistema.startsWith('bayeux:confirmacao')) return Promise.resolve({ texto: respostaDaConfirmacao(opts), usd: 0.0005 });
    if (opts.sistema.startsWith('bayeux:bay')) return Promise.resolve({ texto: respostaDoBay(opts), usd: 0.003 });
    if (opts.sistema.startsWith('bayeux:importacao')) return Promise.resolve({ texto: respostaDaImportacao(opts), usd: 0.001 });
    const item = /bayeux:gerar-item:(skill|agente|padrao)/.exec(opts.sistema)?.[1];
    if (item) {
      // Item simulado: o pedido e o início da primeira página da fonte, no formato do tipo.
      const pedido = /^Pedido do usuário: (.+)$/m.exec(opts.prompt)?.[1] ?? '';
      const fonte =
        /<fonte>\n### Página 1 — .+?\n\n([\s\S]*?)(?:\n\n### Página |\n<\/fonte>)/
          .exec(opts.prompt)?.[1]
          ?.slice(0, 200) ?? '';
      const cabeca =
        item === 'skill'
          ? `name: item-simulado\ndescription: Use quando ${pedido}`
          : item === 'agente'
            ? `papel: ${pedido}`
            : `descricao: ${pedido}\ncaminhos:\n  - src/**`;
      const conteudo = `---\n${cabeca}\n---\n\n# Item simulado\n\n${fonte}\n`;
      return Promise.resolve({
        texto: JSON.stringify({ id: 'Item Simulado', descricao: `Simulado: ${pedido}`, conteudo }),
        usd: 0.003,
      });
    }
    const titulo = /^#+ (.+)$/m.exec(opts.prompt)?.[1] ?? 'trecho';
    return Promise.resolve({ texto: `Resumo simulado (${opts.modelo}) de ${titulo}.`, usd: 0.001 });
  }

  iniciarSessao(opts: OpcoesSessao): Promise<SessaoProvedor> {
    this.opcoesRecebidas.push(opts);
    this.ambientesRecebidos.push(ambienteDaSessao(opts, process.env));
    const id = randomUUID();
    const registro = this.novoRegistro(opts, 0);
    if (opts.etapa || opts.passo) {
      const chave = `${opts.pastaTarefa}#${opts.etapa ?? `passo:${opts.passo}`}`;
      registro.rodada = this.rodadas.get(chave) ?? 0;
      this.rodadas.set(chave, registro.rodada + 1);
    }
    this.sessoes.set(id, registro);
    return Promise.resolve({ id });
  }

  retomarSessao(sessaoId: string, opts: OpcoesSessao): Promise<SessaoProvedor> {
    this.opcoesRecebidas.push(opts);
    this.ambientesRecebidos.push(ambienteDaSessao(opts, process.env));
    const atual = this.sessoes.get(sessaoId);
    if (atual) atual.opts = opts;
    // Depois de reiniciar, a sessão já rodou antes (o daemon só retoma o que existe).
    else this.sessoes.set(sessaoId, this.novoRegistro(opts, 1));
    return Promise.resolve({ id: sessaoId });
  }

  async *enviar(sessaoId: string, mensagem: string): AsyncIterable<EventoAgente> {
    const r = this.sessoes.get(sessaoId);
    if (!r) throw new ErroProvedor('Sessão desconhecida: inicie ou retome antes de enviar.');
    if (r.rodando) throw new ErroProvedor('O agente já está trabalhando nesta sessão.');
    this.chamadas.push({
      sessaoId,
      mensagem,
      retomada: r.vezes > 0,
      ambiente: { ...(r.opts.ambiente ?? {}) },
    });
    // A cópia de uma etapa para um repositório (`execucao@backend`) usa o roteiro dela, ou o da etapa.
    const porEtapa = r.opts.etapa ? (this.roteiros.porEtapa?.[r.opts.etapa] ?? this.roteiros.porEtapa?.[etapaBase(r.opts.etapa)]) : undefined;
    const daEtapa = porEtapa && r.opts.etapa ? porEtapa.map((passos) => paraCopia(passos, r.opts.etapa!)) : undefined;
    // Retorno numa conversa retomada (a execução continua com o contexto): é a próxima rodada da etapa.
    const retorno = r.vezes > 0 && !!r.opts.etapa && /<retorno>/.test(mensagem);
    if (retorno) r.rodada += 1;
    // Passo do processo de entrega (v0.14): o roteiro do passo na rodada (cada rodada é uma sessão nova).
    const doPasso = r.opts.passo && r.vezes === 0 ? this.roteiros.porPasso?.[r.opts.passo] : undefined;
    const roteiro = r.opts.passo
      ? r.vezes > 0
        ? this.roteiros.seguinte
        : doPasso?.length
          ? doPasso[Math.min(r.rodada, doPasso.length - 1)]!
          : roteiroDoPasso(r.opts.passo)
      : retorno
        ? daEtapa?.length
          ? daEtapa[Math.min(r.rodada, daEtapa.length - 1)]!
          : roteiroDaEtapa(this.roteiros.inicial, r.opts.etapa!, false)
        : r.vezes > 0
        ? this.roteiros.seguinte
        : daEtapa?.length
          ? daEtapa[Math.min(r.rodada, daEtapa.length - 1)]!
          : r.opts.etapa
            ? roteiroDaEtapa(
                this.roteiros.inicial,
                r.opts.etapa,
                /Você é a última etapa/.test(r.opts.promptSistema ?? ''),
                // Etapa própria de julgamento ou teste: o prompt pede o `resultado`.
                julga(etapaBase(r.opts.etapa)) || /`resultado: "aprovado"`/.test(r.opts.promptSistema ?? ''),
              )
            : this.roteiros.inicial;
    r.vezes += 1;

    const canal = new Canal<EventoAgente>();
    const execucao = {
      canal,
      interrompido: false,
      acordar: () => undefined as void,
      fundo: new Map<string, () => void>(),
    };
    r.rodando = execucao;

    const rodar = (async () => {
      try {
        const desligados = new Set(r.opts.mcpsDesligados ?? []);
        canal.enviar({
          tipo: 'mcps',
          servidores: ['bayeux', ...this.mcps.filter((m) => !desligados.has(m))],
        });
        if (this.limites) canal.enviar({ tipo: 'limites', janelas: this.limites });
        const fim = await this.executar(r, roteiro, mensagem, execucao);
        canal.enviar({ tipo: 'resposta', peso: 1 });
        canal.enviar(this.uso(r));
        canal.enviar({ tipo: 'contexto', tokens: 5_000 * r.vezes, janela: JANELA_CONTEXTO_FAKE });
        canal.enviar(fim);
      } catch (erro) {
        canal.enviar({ tipo: 'fim', resultado: 'erro', mensagem: (erro as Error).message });
      } finally {
        r.rodando = null;
        canal.fechar();
      }
    })();

    try {
      yield* canal;
    } finally {
      if (r.rodando === execucao) await this.interromper(sessaoId);
      await rodar;
    }
  }

  responderPergunta(
    sessaoId: string,
    perguntaId: string,
    resposta: RespostaPergunta,
  ): Promise<void> {
    const responder = this.sessoes.get(sessaoId)?.perguntas.get(perguntaId);
    if (!responder) return Promise.reject(new ErroProvedor('A pergunta não está mais aberta.'));
    responder(resposta);
    return Promise.resolve();
  }

  pararFundo(sessaoId: string, tarefaId: string): Promise<void> {
    this.sessoes.get(sessaoId)?.rodando?.fundo.get(tarefaId)?.();
    return Promise.resolve();
  }

  interromper(sessaoId: string): Promise<void> {
    const r = this.sessoes.get(sessaoId);
    if (r?.rodando) {
      for (const parar of r.rodando.fundo.values()) parar();
      r.rodando.interrompido = true;
      r.rodando.acordar();
      for (const [id, responder] of r.perguntas) {
        r.rodando.canal.enviar({ tipo: 'pergunta-cancelada', id });
        responder(null);
      }
      r.perguntas.clear();
    }
    return Promise.resolve();
  }

  mudarModo(sessaoId: string, modo: ModoPermissao): Promise<void> {
    const r = this.sessoes.get(sessaoId);
    if (!r) return Promise.reject(new ErroProvedor('Sessão desconhecida.'));
    r.opts.modo = modo;
    this.modos.push(modo);
    return Promise.resolve();
  }

  custo(sessaoId: string): Promise<Custo> {
    const r = this.sessoes.get(sessaoId);
    if (!r) return Promise.reject(new ErroProvedor('Sessão desconhecida.'));
    return Promise.resolve({ ...r.custo });
  }

  async encerrar(sessaoId: string): Promise<void> {
    await this.interromper(sessaoId);
    this.sessoes.delete(sessaoId);
  }

  private novoRegistro(opts: OpcoesSessao, vezes: number): Registro {
    return {
      opts,
      vezes,
      custo: { tokensEntrada: 0, tokensSaida: 0, usd: 0 },
      usoAcumulado: { ...(opts.usoAcumulado ?? {}) },
      rodando: null,
      perguntas: new Map(),
      rodada: 0,
    };
  }

  /** Uso simulado de uma vez: 100 tokens de entrada, 20 de saída e US$ 0,001 no modelo da sessão. */
  private uso(r: Registro): EventoAgente {
    const modelo = r.opts.modelo ?? MODELO_FAKE;
    const antes = r.usoAcumulado[modelo] ?? zerado();
    const vez = {
      tokensEntrada: 100,
      tokensSaida: 20,
      tokensCacheLido: 0,
      tokensCacheCriado: 0,
      usd: this.usdPorVez,
    };
    r.usoAcumulado = {
      ...r.usoAcumulado,
      [modelo]: {
        tokensEntrada: antes.tokensEntrada + vez.tokensEntrada,
        tokensSaida: antes.tokensSaida + vez.tokensSaida,
        tokensCacheLido: 0,
        tokensCacheCriado: 0,
        usd: antes.usd + vez.usd,
      },
    };
    const uso = [{ modelo, ...vez, estimado: false }];
    const c = somarUso(uso);
    r.custo = {
      tokensEntrada: r.custo.tokensEntrada + c.tokensEntrada,
      tokensSaida: r.custo.tokensSaida + c.tokensSaida,
      usd: r.custo.usd + c.usd,
    };
    return { tipo: 'uso', uso, acumulado: r.usoAcumulado };
  }

  private async executar(
    r: Registro,
    roteiro: PassoRoteiro[],
    mensagem: string,
    exec: NonNullable<Registro['rodando']>,
  ): Promise<EventoAgente> {
    const { canal } = exec;
    for (const passo of roteiro) {
      if (exec.interrompido) return { tipo: 'fim', resultado: 'interrompida' };
      if (this.atrasoMs > 0) await new Promise((ok) => setTimeout(ok, this.atrasoMs));
      if (exec.interrompido) return { tipo: 'fim', resultado: 'interrompida' };
      switch (passo.tipo) {
        case 'texto': {
          const texto = passo.texto.replace('{mensagem}', mensagem);
          const metade = Math.ceil(texto.length / 2);
          canal.enviar({ tipo: 'delta', texto: texto.slice(0, metade) });
          canal.enviar({ tipo: 'delta', texto: texto.slice(metade) });
          canal.enviar({ tipo: 'texto', texto });
          break;
        }
        case 'escrever': {
          const relativo = passo.naRaiz ? passo.arquivo : join(r.opts.pastaTarefa, passo.arquivo);
          const caminho = join(r.opts.cwd, relativo);
          const id = randomUUID();
          canal.enviar({ tipo: 'ferramenta', id, nome: 'Write', resumo: relativo });
          await mkdir(dirname(caminho), { recursive: true });
          await writeFile(caminho, passo.base64 ? Buffer.from(passo.texto, 'base64') : passo.texto);
          canal.enviar({
            tipo: 'ferramenta-fim',
            id,
            erro: false,
            saida: `Arquivo escrito: ${relativo}`,
          });
          break;
        }
        case 'fundo': {
          const id = randomUUID();
          const tarefa = `fundo-${id.slice(0, 8)}`;
          canal.enviar({ tipo: 'ferramenta', id, nome: 'Bash', resumo: passo.comando });
          canal.enviar({
            tipo: 'ferramenta-fim',
            id,
            erro: false,
            saida: `Rodando em segundo plano (${tarefa}).`,
          });
          canal.enviar({
            tipo: 'fundo',
            tarefas: [{ id: tarefa, tipo: 'local_bash', descricao: passo.comando }],
          });
          await new Promise<void>((ok) => exec.fundo.set(tarefa, ok));
          exec.fundo.delete(tarefa);
          canal.enviar({ tipo: 'fundo', tarefas: [] });
          if (exec.interrompido) return { tipo: 'fim', resultado: 'interrompida' };
          canal.enviar({ tipo: 'texto', texto: `O comando \`${passo.comando}\` foi parado.` });
          break;
        }
        case 'bayeux': {
          // Como no Claude Code: a resposta que pede a ferramenta chega antes de ela rodar.
          canal.enviar({ tipo: 'resposta', peso: 1 });
          const ferramenta = r.opts.ferramentas.find((f) => f.nome === passo.nome);
          if (!ferramenta)
            throw new ErroProvedor(`Ferramenta do Bayeux desconhecida: ${passo.nome}`);
          // Mesma regra do Claude Code: no modo plano, nada que mexa no projeto.
          if (r.opts.modo === 'plano' && ferramenta.alteraProjeto) {
            canal.enviar({ tipo: 'ferramenta', nome: passo.nome, resumo: 'negada no modo plano' });
            break;
          }
          canal.enviar({
            tipo: 'ferramenta',
            nome: passo.nome,
            resumo: JSON.stringify(passo.args),
          });
          // `pedir_ajuda` só volta quando o usuário responde; a interrupção o abandona.
          const resultado = await Promise.race([
            executarFerramenta(ferramenta, passo.args),
            new Promise<null>((ok) => (exec.acordar = () => ok(null))),
          ]);
          if (!resultado) return { tipo: 'fim', resultado: 'interrompida' };
          this.resultados.push({ nome: passo.nome, ...resultado });
          if (passo.nome === 'buscar_docs') {
            canal.enviar({
              tipo: 'texto',
              texto: `Consultei a documentação: ${resultado.texto.split('\n')[0]}`,
            });
          }
          if (passo.nome === 'pedir_ajuda' && !resultado.erro) {
            const texto = `Obrigado. Vou seguir com: ${resultado.texto}`;
            canal.enviar({ tipo: 'texto', texto });
          }
          break;
        }
        case 'permissao': {
          const entrada = { command: passo.comando };
          // Push, PR e escrita no GitHub são do Bayeux: negados sem pergunta, em todo modo (como no Claude Code).
          const regras = regrasDaSessao(r.opts);
          const doBayeux = regras ? negarEscritaGithub('Bash', entrada, regras) : null;
          if (doBayeux) {
            const id = randomUUID();
            canal.enviar({ tipo: 'ferramenta', id, nome: 'Bash', resumo: passo.comando });
            canal.enviar({ tipo: 'ferramenta-fim', id, erro: true, saida: doBayeux });
            break;
          }
          // "Auto": o classificador aprova sem perguntar (no simulado, sempre).
          if (
            r.opts.modo === 'auto' ||
            r.opts.regrasPermissao.some((regra) => regraCobre(regra, 'Bash', entrada))
          ) {
            canal.enviar({ tipo: 'ferramenta', nome: 'Bash', resumo: passo.comando });
            break;
          }
          const regra = regraPara('Bash', entrada);
          const resposta = await this.perguntar(r, canal, {
            tipo: 'permissao',
            ferramenta: 'Bash',
            resumo: passo.comando,
            motivo: '',
            podeLembrar: regra !== null,
            regra,
          });
          if (!resposta) return { tipo: 'fim', resultado: 'interrompida' };
          if (resposta.tipo === 'permissao' && resposta.decisao !== 'negar') {
            if (resposta.decisao === 'permitir-sempre' && regra) {
              r.opts.regrasPermissao.push(regra);
              canal.enviar({ tipo: 'regra-permissao', regra });
            }
            canal.enviar({ tipo: 'ferramenta', nome: 'Bash', resumo: passo.comando });
          } else {
            canal.enviar({
              tipo: 'texto',
              texto: `Sem permissão para rodar \`${passo.comando}\`; sigo sem ele.`,
            });
          }
          break;
        }
        case 'plano': {
          if (r.opts.modo !== 'plano') break;
          const resposta = await this.perguntar(r, canal, { tipo: 'plano', plano: passo.plano });
          if (!resposta) return { tipo: 'fim', resultado: 'interrompida' };
          if (resposta.tipo === 'permissao' && resposta.decisao !== 'negar') {
            r.opts.modo = 'aceitar-edicoes';
            canal.enviar({ tipo: 'modo', modo: r.opts.modo });
          } else {
            canal.enviar({ tipo: 'texto', texto: 'Certo, continuo planejando.' });
            return { tipo: 'fim', resultado: 'sucesso' };
          }
          break;
        }
        case 'falhar':
          return { tipo: 'fim', resultado: 'erro', mensagem: passo.mensagem };
        case 'travar':
          await new Promise<void>((ok) => (exec.acordar = ok));
          return { tipo: 'fim', resultado: 'interrompida' };
      }
    }
    return { tipo: 'fim', resultado: 'sucesso' };
  }

  private perguntar(
    r: Registro,
    canal: Canal<EventoAgente>,
    conteudo: ConteudoPergunta,
  ): Promise<RespostaPergunta | null> {
    const id = randomUUID();
    return new Promise((ok) => {
      r.perguntas.set(id, (resposta) => {
        r.perguntas.delete(id);
        ok(resposta);
      });
      canal.enviar({ tipo: 'pergunta', id, conteudo });
    });
  }
}

/**
 * Assistente simulado ("Montar com IA", v0.10): propõe uma equipe com a etapa de UX e o agente
 * `revisor-ux`. "pergunte" no pedido faz só perguntar; "fake-invalida" manda uma equipe sem o tipo da
 * etapa própria na 1ª vez (o daemon pede a correção com `<erros>`).
 */
export function respostaDoAssistente(opts: OpcoesResumo): string {
  const pedido = /<pedido[^>]*>\n([\s\S]*?)\n<\/pedido>/.exec(opts.prompt)?.[1] ?? '';
  if (/pergunte/i.test(pedido)) return 'Em quais telas a revisão de UX deve rodar?';
  const agente = `<proposta tipo="agente" id="revisor-ux">
---
papel: Revisa UX e acessibilidade das telas alteradas.
nivel_modelo: medio
esforco: medio
ferramentas: [leitura]
max_voltas: 10
---
Confira contraste, foco do teclado e textos dos botões. Cada achado com caminho:linha.
</proposta>`;
  const emEdicaoAgente = /^Agente em edição: ([a-z0-9-]+)$/m.exec(opts.sistema)?.[1];
  if (/Agente em edição|Criando um agente novo/.test(opts.sistema)) {
    return `Criei um revisor de acessibilidade.\n\n${emEdicaoAgente ? agente.replace('id="revisor-ux"', `id="${emEdicaoAgente}"`) : agente}`;
  }
  const id = /^Equipe em edição: ([a-z0-9-]+)$/m.exec(opts.sistema)?.[1] ?? 'com-ux';
  const invalida = /fake-invalida/.test(pedido) && !/<erros>/.test(opts.prompt);
  const equipe = `<proposta tipo="equipe" id="${id}">
nome: ${id}
etapas:
  - estudo: { agente: analista }
  - execucao: { agente: dev }
  - ux:${invalida ? '' : '\n      tipo: julgamento'}
      nome: UX e acessibilidade
      agente: revisor-ux
      se_reprovar: execucao
  - revisao: { agente: revisor, se_reprovar: execucao }
  - testes: { agente: testador, se_falhar: execucao }
max_paralelo: 3
orcamento_por_tarefa_usd: 2
max_retornos: 3
</proposta>`;
  return `Coloquei uma etapa de UX e acessibilidade depois da execução, com um revisor próprio.\n\n${agente}\n\n${equipe}`;
}

/**
 * Bay simulado (v0.11): lê o resumo dos projetos e responde pelas palavras do pedido.
 * "hoje"/"esperando" lista as pendências; "começa"/"inicia" propõe iniciar a tarefa citada (ou a primeira
 * a fazer); "cria" propõe uma tarefa; "pausa" propõe pausar a primeira em andamento; "fake-invalida"
 * propõe uma tarefa que não existe (até receber os erros).
 */
/** Rótulos do "Falta:" do rascunho (CAMPOS_TAREFA_BAY) e o campo que a resposta preenche, no roteiro do Bay. */
const CAMPOS_FAKE: Record<string, string> = {
  Título: 'titulo',
  'O que acontece': 'atual',
  'Como deveria funcionar': 'esperado',
  'Resultado desejado': 'desejado',
};
const PERGUNTA_FAKE: Record<string, string> = {
  'O que acontece': 'O que acontece hoje?',
  'Como deveria funcionar': 'E como deveria funcionar?',
  'Resultado desejado': 'Qual o resultado que você quer?',
};

const ORDINAIS: Record<string, number> = { primeira: 0, '1': 0, segunda: 1, '2': 1, terceira: 2, '3': 2 };

/** O agente simulado do Bay lendo e respondendo a pergunta pendente de um agente (v0.11). */
function respostaAoAgente(prompt: string, pedido: string): string | null {
  const detalhe = /<detalhe_tarefas>\n([\s\S]*?)\n<\/detalhe_tarefas>/.exec(prompt)?.[1] ?? '';
  const cab = /^### (T-\d{3,}) .* \(projeto: ([0-9a-f-]{36})\)$/m.exec(detalhe);
  const bloco = /O agente está esperando o usuário[^\n]*:\n- ([\s\S]*)$/.exec(detalhe)?.[1];
  if (!cab || !bloco) return null;
  const [, codigo, projeto] = cab;
  const opcoes = [...bloco.matchAll(/^ {2}\d+\. (.+?)(?: — .*)?$/gm)].map((m) => m[1]!);
  const tipo = /^(escolha|pergunta|permissão|plano|entrega)/.exec(bloco)?.[1];
  if (/quer saber|o que ele|qual a pergunta|l[eê] (a|pra)/i.test(pedido)) {
    const texto = bloco.split('\n')[0]!.replace(/^[^:]+: /, '');
    return `O agente da ${codigo} ${tipo === 'permissão' ? 'pede' : 'pergunta'}: ${texto}${opcoes.length ? ` As opções: ${opcoes.map((o, i) => `${i + 1}, ${o}`).join('; ')}. Qual?` : ' O que respondo?'}`;
  }
  const ordinal = /\b(primeira|segunda|terceira|[123])\b/i.exec(pedido)?.[1]?.toLowerCase();
  const acao = (resposta: Record<string, unknown>, fala: string) =>
    `Respondo ${fala} para o agente da ${codigo}?\n\n<acao tipo="responder_pergunta">${JSON.stringify({ projeto, tarefa: codigo, resposta })}</acao>`;
  if (tipo === 'permissão' || tipo === 'plano' || tipo === 'entrega') {
    if (/permit|aprova|pode usar|libera/i.test(pedido)) return acao({ tipo: 'permissao', decisao: 'permitir' }, 'permitir');
    if (/nega|n[ãa]o deixa|bloqueia|devolve/i.test(pedido)) return acao({ tipo: 'permissao', decisao: 'negar', motivo: pedido }, 'negar');
    return null;
  }
  if (ordinal === undefined || !opcoes.length) return null;
  const opcao = opcoes[ORDINAIS[ordinal]!];
  if (!opcao) return null;
  if (tipo === 'pergunta') return acao({ tipo: 'ajuda', texto: opcao }, `"${opcao}"`);
  const pergunta = /^escolha: "(.+)"/.exec(bloco)?.[1];
  return pergunta ? acao({ tipo: 'escolha', respostas: { [pergunta]: opcao } }, `"${opcao}"`) : null;
}

/**
 * Classificação simulada da frase dita depois de uma pergunta do Bay (v0.15): determinística, pela frase
 * entre `<frase>`. Pergunta vem antes de tudo ("o que é isso" nunca confirma).
 */
export function respostaDaConfirmacao(opts: OpcoesResumo): string {
  const original = /<frase>\n([\s\S]*?)\n<\/frase>/.exec(opts.prompt)?.[1] ?? '';
  const t = original.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (original.includes('?') || /\b(o que|que|qual|como|quando|onde|quem|quanto)\b/.test(t)) return 'pergunta';
  if (/\b(muda|mude|troca|troque|mas|arruma|ajusta)\b/.test(t)) return 'muda';
  if (/\b(nao|cancela|espera|calma|negativo)\b/.test(t)) return 'nega';
  if (/\b(sim|isso|pode|confirmo|confirma|ok|claro|beleza|bora|manda|cria|importa|faz)\b/.test(t)) return 'confirma';
  return 'outro';
}

/** Análise da importação (v0.12): `wave-*` → workspace, `graphify` → biblioteca, o resto → workspace. */
export function respostaDaImportacao(opts: OpcoesResumo): string {
  const itens = [...opts.prompt.matchAll(/<item id="([^"]+)" tipo="[^"]+" nome="([^"]*)">/g)].map(([, id, nome]) => {
    const biblioteca = nome === 'graphify';
    return { id, sugestao: biblioteca ? 'biblioteca' : 'workspace', motivo: biblioteca ? 'Ferramenta geral, serve para qualquer projeto.' : 'Específico deste workspace.' };
  });
  return JSON.stringify({ itens });
}

/**
 * Proposta de processo simulada (v0.14): o POP do Devlytics do PainelWave. "fake-invalida" no pedido faz a
 * 1ª resposta publicar sem aprovação (o daemon pede a correção com `<erros>`).
 */
export function respostaDoProcesso(opts: OpcoesResumo): string {
  const pedido = /<pedido>\n([\s\S]*?)\n<\/pedido>/.exec(opts.prompt)?.[1] ?? '';
  const invalida = /fake-invalida/.test(pedido) && !/<erros>/.test(opts.prompt);
  return `Montei o processo do time a partir das skills wave-*.

<processo>
nome: POP do Devlytics
trava: true
pedidoAceito: false
passos:
  - pegar-issue:
      quem: agente
      skill: wave-pegar-issue
      campos: [responsavel, inicio, pontos]
  - preparar-git:
      quem: bayeux
      acao: preparar-git
      coluna: In progress
  - codigo:
      quem: equipe
  - portoes:
      quem: agente
      skill: wave-entregar
      provas: [saida-testes, prints]${invalida ? '' : `
  - aprovacao:
      quem: usuario
      acao: aprovar-entrega`}
  - publicar:
      quem: bayeux
      acao: publicar
      rascunho: true
      colunaAoTerminar: In review
  - revisao:
      quem: agente
      skill: wave-revisao-e-merge
      gatilho: revisao-no-pr
</processo>`;
}

/**
 * Conversa sobre o pedido (v0.14): uma pergunta e a proposta de um pedido novo, que é o atual com o que o
 * usuário acabou de dizer em "Acordado na conversa". `<pedido_atual>` e `<ultima_mensagem>` vêm do daemon.
 */
export function respostaDoPedido(opts: OpcoesResumo): string {
  const atual = /<pedido_atual>\n([\s\S]*?)\n<\/pedido_atual>/.exec(opts.prompt)?.[1] ?? '';
  const mensagem = /<ultima_mensagem>\n([\s\S]*?)\n<\/ultima_mensagem>/.exec(opts.prompt)?.[1]?.trim() ?? '';
  const base = atual.replace(/\n+$/, '');
  const novo = `${base}\n\n## Acordado na conversa\n- ${mensagem}\n`;
  return `Entendi. Uma pergunta: isso vale também para os outros fluxos?\n\n<pedido resumo="Acrescenta ao pedido: ${mensagem.slice(0, 80).replace(/"/g, "'")}">\n${novo}</pedido>`;
}

/** Distância de edição simples, sem caixa (a opção mais parecida de um termo estranho). */
function distancia(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  let linha = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const nova = [i];
    for (let j = 1; j <= y.length; j++) nova[j] = Math.min(nova[j - 1]! + 1, linha[j]! + 1, linha[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1));
    linha = nova;
  }
  return linha[y.length]!;
}

/** O anexo do pedido atual (logo depois de `</pedido>`), não os do histórico. */
function anexoDoPedido(prompt: string, tipo: 'link' | 'pasta'): string | undefined {
  return new RegExp(`</pedido>\\n\\n<anexo tipo="${tipo}">\\n([^\\n]+)\\n</anexo>`).exec(prompt)?.[1];
}

/** A última fala do usuário antes do pedido atual (o que ele pediu antes de colar o link ou escolher a pasta). */
function falaAnterior(prompt: string): string {
  const historico = /<historico>\n([\s\S]*?)\n<\/historico>/.exec(prompt)?.[1] ?? '';
  return [...historico.matchAll(/<usuario>\n([^\n]*)/g)].at(-1)?.[1] ?? '';
}

export function respostaDoBay(opts: OpcoesResumo): string {
  const pedido = /<pedido[^>]*>\n([\s\S]*?)\n<\/pedido>/.exec(opts.prompt)?.[1] ?? '';
  const resumo = /<resumo>\n([\s\S]*?)\n<\/resumo>/.exec(opts.prompt)?.[1] ?? '';
  const projetos = [...resumo.matchAll(/^## Projeto (.+) \(projeto: ([0-9a-f-]{36})\)$/gm)].map((m) => ({ nome: m[1]!, id: m[2]!, inicio: m.index }));
  const projeto = projetos.find((p) => pedido.toLowerCase().includes(p.nome.toLowerCase())) ?? projetos[0];
  // Correção de termo estranho da transcrição (v0.15): pergunta pela opção mais parecida, sem propor a ação.
  const desconhecido = /'([^']+)' não existe; as opções são: ([^\n]+)/.exec(/<erros>\n([\s\S]*?)\n<\/erros>/.exec(opts.prompt)?.[1] ?? '');
  if (desconhecido) {
    const opcoes = desconhecido[2]!.split(', ').filter((o) => !/^e mais \d+$/.test(o));
    const proxima = opcoes.reduce((melhor, o) => (distancia(o, desconhecido[1]!) < distancia(melhor, desconhecido[1]!) ? o : melhor), opcoes[0]!);
    return `Não entendi "${desconhecido[1]}". Você quis dizer ${proxima}?`;
  }
  // Abrir uma pasta (v0.15): não precisa de projeto aberto; sem a pasta, pede pelo seletor.
  if (/abr[ea] a pasta/i.test(pedido)) {
    const pasta = /<anexo tipo="pasta">\n([^\n]+)\n<\/anexo>/.exec(opts.prompt)?.[1];
    if (!pasta) return 'Qual pasta?\n\n<campo tipo="pasta" para="abrir_projeto" rotulo="Pasta do projeto"/>';
    return `Abro essa pasta como projeto.\n\n<acao tipo="abrir_projeto">${JSON.stringify({ caminho: pasta })}</acao>`;
  }
  // Criar um workspace (v0.15): o nome e os links vêm da fala; a pasta, do seletor (campo de pasta).
  const pastaColada = anexoDoPedido(opts.prompt, 'pasta');
  const falaWs = /cria o workspace/i.test(pedido) ? pedido : pastaColada ? falaAnterior(opts.prompt) : '';
  const nomeWs = /cria o workspace (\S+)/i.exec(falaWs)?.[1];
  if (nomeWs) {
    if (!pastaColada) return `Em qual pasta crio o workspace ${nomeWs}?\n\n<campo tipo="pasta" para="criar_workspace" rotulo="Pasta do workspace"/>`;
    const repositorios = [...falaWs.matchAll(/https:\/\/github\.com\/[^\s,]+/g)].map((m) => m[0]);
    return `Monto o workspace ${nomeWs}.\n\n<acao tipo="criar_workspace">${JSON.stringify({ nome: nomeWs, pasta: pastaColada, repositorios })}</acao>`;
  }
  // "O que é isso?" com um cartão pendente (v0.15): explica, sem propor nem confirmar nada.
  const pendente = /<acoes_pendentes>\n- #\d+ [a-z_]+: ([^\n]+)/.exec(opts.prompt)?.[1];
  if (pendente && /o que [eé] isso/i.test(pedido)) return `É o cartão "${pendente}": nada acontece até você confirmar.`;
  if (!projeto) return 'Você ainda não tem projetos abertos no Bayeux.';
  const fim = projetos.find((p) => p.inicio > projeto.inicio)?.inicio ?? resumo.length;
  const trecho = resumo.slice(projeto.inicio, fim);
  const grupo = (titulo: string) => {
    const m = new RegExp(`^${titulo}[^\\n]*:\\n((?:- .*\\n?)*)`, 'm').exec(trecho);
    return m ? m[1]!.trim().split('\n').map((l) => l.slice(2)) : [];
  };
  const acao = (tipo: string, dados: Record<string, unknown>) => `<acao tipo="${tipo}">${JSON.stringify({ projeto: projeto.id, ...dados })}</acao>`;
  // Agente esperando (v0.11): ler a pergunta pendente do <detalhe_tarefas> e responder pela escolha do usuário.
  const espera = respostaAoAgente(opts.prompt, pedido);
  if (espera) return espera;
  if (/envia.+github/i.test(pedido) && /T-\d{3,}/.test(pedido)) {
    const alvos = [...resumo.matchAll(/^## (?:Projeto|Workspace) (.+?) \(projeto: ([0-9a-f-]{36})\)/gm)].map((m) => ({ nome: m[1]!, id: m[2]! }));
    const alvo = alvos.filter((p) => pedido.toLowerCase().includes(p.nome.toLowerCase())).sort((a, b) => b.nome.length - a.nome.length)[0] ?? projeto;
    const codigo = /T-\d{3,}/.exec(pedido)![0];
    return `Preparei o envio da ${codigo} ao GitHub, é só confirmar.\n\n<acao tipo="enviar_tarefa_github">${JSON.stringify({ projeto: alvo.id, tarefa: codigo })}</acao>`;
  }
  // Ações de GitHub (v0.15): o número de issues vem da prévia do daemon, não daqui.
  // Sem board ligado, o daemon devolve "falta o link do board": o Bay pede o link no campo; o link colado vira o filtro.
  const linkColado = anexoDoPedido(opts.prompt, 'link');
  if (/importa.+ready/i.test(pedido) || (linkColado && /importa.+ready/i.test(falaAnterior(opts.prompt)))) {
    if (/falta o link do board/i.test(/<erros>\n([\s\S]*?)\n<\/erros>/.exec(opts.prompt)?.[1] ?? '')) {
      return `O ${projeto.nome} ainda não tem um board ligado. Me passa o link do board?\n\n<campo tipo="link" para="importar_issues" rotulo="Link do board"/>`;
    }
    const filtro = { status: 'Ready', responsavel: '@me', ...(linkColado ? { project: linkColado } : {}) };
    return `Vou buscar as suas issues de Ready no ${projeto.nome}.\n\n${acao('importar_issues', { filtro })}`;
  }
  if (/liga.+board/i.test(pedido)) {
    const link = /<anexo tipo="link">\n([^\n]+)\n<\/anexo>/.exec(opts.prompt)?.[1] ?? /https?:\/\/\S+/.exec(pedido)?.[0];
    if (!link) return 'Me passa o link do board no GitHub?\n\n<campo tipo="link" para="ligar_board" rotulo="Link do board"/>';
    return `Li o board, é só confirmar.\n\n${acao('ligar_board', { link })}`;
  }
  if (/processo de entrega/i.test(pedido)) {
    return `Preparei o processo de entrega do ${projeto.nome}, é só confirmar.\n\n${acao('propor_processo', {})}`;
  }
  if (/fake-invalida/.test(pedido) && !/<erros>/.test(opts.prompt)) return `Preparei, é só confirmar.\n\n${acao('iniciar_tarefa', { tarefa: 'T-999' })}`;
  if (/come[çc]a|inicia/i.test(pedido)) {
    const codigo = /T-\d{3,}/.exec(pedido)?.[0] ?? /^(T-\d{3,})/.exec(grupo('A fazer')[0] ?? '')?.[1];
    if (!codigo) return `Não achei tarefa a fazer no ${projeto.nome}.`;
    return `Preparei o início da ${codigo} do ${projeto.nome}, é só confirmar.\n\n${acao('iniciar_tarefa', { tarefa: codigo })}`;
  }
  // Tarefa montada conversando: o rascunho atual diz o que falta; a resposta do usuário preenche o primeiro.
  const atual = /<rascunho_atual>\n([\s\S]*?)\n<\/rascunho_atual>/.exec(opts.prompt)?.[1];
  const rascunho = (dados: Record<string, unknown>) => `<rascunho>${JSON.stringify(dados)}</rascunho>`;
  const novoTitulo = /muda o t[ií]tulo para (.+)/i.exec(pedido)?.[1]?.trim();
  if (atual && novoTitulo) return `Mudei o título para ${novoTitulo}. Posso criar?\n\n${rascunho({ titulo: novoTitulo })}`;
  if (atual && /Falta: (?!nada)/.test(atual)) {
    const falta = /Falta: (.+)/.exec(atual)![1]!.split(', ');
    const campo = CAMPOS_FAKE[falta[0]!];
    if (campo) {
      const mudanca = campo === 'titulo' ? { titulo: pedido } : { campos: { [campo]: pedido } };
      const proxima = falta[1];
      return `${proxima ? `Anotado. ${PERGUNTA_FAKE[proxima] ?? `E ${proxima.toLowerCase()}?`}` : 'Ficou assim: um bug com o que acontece e como deveria ficar. Posso criar?'}\n\n${rascunho(mudanca)}`;
    }
  }
  if (atual && /Falta: nada/.test(atual) && !/cria/i.test(pedido)) {
    // Volta a perguntar pelo cartão da tarefa montada (v0.15: com a marca <perguntar>).
    const cartao = /^- #(\d+) criar_tarefa:/m.exec(opts.prompt)?.[1];
    return `Tudo bem. O rascunho continua como estava: posso criar?${cartao ? `\n\n<perguntar n="${cartao}"/>` : ''}`;
  }
  if (/cria/i.test(pedido) && !/ para /i.test(pedido)) {
    return `Bora. Qual o título da tarefa?\n\n${rascunho({ projeto: projeto.id, tipoTarefa: /melhoria/i.test(pedido) ? 'melhoria' : 'bug' })}`;
  }
  if (/cria/i.test(pedido)) {
    return `Preparei a tarefa, é só confirmar.\n\n${acao('criar_tarefa', { titulo: 'Botão de exportar', tipoTarefa: 'feature', descricao: 'Exportar a lista em CSV.' })}`;
  }
  if (/abre|abrir|mostra/i.test(pedido) && /grafo/i.test(pedido)) {
    return `Abrindo o grafo do ${projeto.nome}.\n\n<acao tipo="abrir">${JSON.stringify({ destino: 'grafo', projeto: projeto.id })}</acao>`;
  }
  if (/pausa/i.test(pedido)) {
    const codigo = /^(T-\d{3,})/.exec(grupo('Em andamento')[0] ?? '')?.[1];
    if (!codigo) return 'Nenhuma tarefa está em andamento agora.';
    return `Preparei a pausa da ${codigo}, é só confirmar.\n\n${acao('pausar', { tarefa: codigo })}`;
  }
  const esperando = [...grupo('Esperando você'), ...grupo('Falhou')];
  const fazer = grupo('A fazer');
  const partes = [`No ${projeto.nome}:`];
  partes.push(esperando.length ? `esperando você: ${esperando.map((l) => l.split(' · ')[0]).join(', ')}.` : 'nada esperando você.');
  if (fazer.length) partes.push(`A fazer: ${fazer.map((l) => l.split(' · ')[0]).join(', ')}.`);
  return partes.join(' ');
}
