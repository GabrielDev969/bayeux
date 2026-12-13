import type { ConteudoPergunta, ModoPermissao, RespostaPergunta } from '@bayeux/core';
import { executarFerramenta } from '@bayeux/mcp-server';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Canal } from './canal.js';
import { regraCobre, regraPara } from './permissoes.js';
import { ErroProvedor, type AIProvider, type Custo, type EventoAgente, type OpcoesSessao, type SessaoProvedor } from './tipos.js';

/** Um passo do agente simulado. */
export type PassoRoteiro =
  | { tipo: 'texto'; texto: string }
  /** Chama uma ferramenta MCP do Bayeux, como o agente real faria. */
  | { tipo: 'bayeux'; nome: string; args: Record<string, unknown> }
  /** Escreve um arquivo na pasta da tarefa (o agente real usaria a ferramenta Write). */
  | { tipo: 'escrever'; arquivo: string; texto: string }
  /** Pede permissão para rodar um comando no terminal; negado, o roteiro segue com um aviso. */
  | { tipo: 'permissao'; comando: string }
  /** No modo plano, apresenta o plano (como o `ExitPlanMode`); fora dele, não faz nada. */
  | { tipo: 'plano'; plano: string }
  /** Para de vez com erro, como uma falha do provedor. */
  | { tipo: 'falhar'; mensagem: string }
  /** Fica parado até ser interrompido (para testar a retomada). */
  | { tipo: 'travar' };

/** Roteiro de cada `enviar`: o primeiro da sessão e os seguintes (mensagens do usuário depois). */
export interface Roteiros {
  inicial: PassoRoteiro[];
  /** Resposta a uma mensagem nova; `{mensagem}` é trocado pelo texto do usuário. */
  seguinte: PassoRoteiro[];
}

const entregavel = (etapa: string, arquivo: string): PassoRoteiro[] => [
  { tipo: 'escrever', arquivo, texto: `# ${etapa}\n\nEscrito pelo agente simulado do Bayeux.\n` },
  { tipo: 'bayeux', nome: 'concluir_etapa', args: { arquivo } },
];

/** Fluxo do "Pronto quando" da v0.5: status até Pronto, uma permissão, uma pergunta e os quatro entregáveis. */
export const ROTEIRO_PADRAO: Roteiros = {
  inicial: [
    { tipo: 'texto', texto: 'Vou estudar a tarefa e o grafo antes de mexer no código.' },
    { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'estudando', motivo: 'Lendo o pedido e as notas do grafo.' } },
    { tipo: 'plano', plano: '1. Mostrar a mensagem de cupom vencido no checkout.\n2. Cobrir o caso com um teste.' },
    ...entregavel('Estudo', 'estudo.md'),
    { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'trabalhando' } },
    { tipo: 'permissao', comando: 'pnpm test' },
    { tipo: 'bayeux', nome: 'pedir_ajuda', args: { pergunta: 'Qual mensagem devo mostrar quando o cupom estiver vencido?' } },
    ...entregavel('Execução', 'execucao.md'),
    { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'revisando' } },
    ...entregavel('Revisão', 'revisao.md'),
    { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'testando' } },
    ...entregavel('Testes', 'testes.md'),
    { tipo: 'bayeux', nome: 'registrar_memoria', args: { assunto: 'decisoes', texto: 'Cupom vencido mostra a mensagem combinada com o usuário.' } },
    { tipo: 'bayeux', nome: 'atualizar_status', args: { status: 'pronto' } },
    { tipo: 'texto', texto: 'Pronto: todos os critérios de aceite foram atendidos.' },
  ],
  seguinte: [{ tipo: 'texto', texto: 'Recebi: {mensagem}' }],
};

interface Registro {
  opts: OpcoesSessao;
  vezes: number;
  custo: Custo;
  rodando: { canal: Canal<EventoAgente>; interrompido: boolean; acordar: () => void } | null;
  perguntas: Map<string, (r: RespostaPergunta | null) => void>;
}

export interface ChamadaFake {
  sessaoId: string;
  mensagem: string;
  /** `true` quando a sessão já tinha rodado antes (equivale ao `resume` do Claude Code). */
  retomada: boolean;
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
  private readonly sessoes = new Map<string, Registro>();

  constructor(
    private readonly roteiros: Roteiros = ROTEIRO_PADRAO,
    /** Pausa entre os passos, para a interface mostrar cada status. */
    private readonly atrasoMs = 0,
  ) {}

  iniciarSessao(opts: OpcoesSessao): Promise<SessaoProvedor> {
    const id = randomUUID();
    this.sessoes.set(id, this.novoRegistro(opts, 0));
    return Promise.resolve({ id });
  }

  retomarSessao(sessaoId: string, opts: OpcoesSessao): Promise<SessaoProvedor> {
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
    this.chamadas.push({ sessaoId, mensagem, retomada: r.vezes > 0 });
    const roteiro = r.vezes === 0 ? this.roteiros.inicial : this.roteiros.seguinte;
    r.vezes += 1;

    const canal = new Canal<EventoAgente>();
    const execucao = { canal, interrompido: false, acordar: () => undefined as void };
    r.rodando = execucao;

    const rodar = (async () => {
      try {
        const fim = await this.executar(r, roteiro, mensagem, execucao);
        canal.enviar({ tipo: 'custo', custo: { tokensEntrada: 100, tokensSaida: 20, usd: 0.001 } });
        r.custo = { tokensEntrada: r.custo.tokensEntrada + 100, tokensSaida: r.custo.tokensSaida + 20, usd: r.custo.usd + 0.001 };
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

  responderPergunta(sessaoId: string, perguntaId: string, resposta: RespostaPergunta): Promise<void> {
    const responder = this.sessoes.get(sessaoId)?.perguntas.get(perguntaId);
    if (!responder) return Promise.reject(new ErroProvedor('A pergunta não está mais aberta.'));
    responder(resposta);
    return Promise.resolve();
  }

  interromper(sessaoId: string): Promise<void> {
    const r = this.sessoes.get(sessaoId);
    if (r?.rodando) {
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
    return { opts, vezes, custo: { tokensEntrada: 0, tokensSaida: 0, usd: 0 }, rodando: null, perguntas: new Map() };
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
          const caminho = join(r.opts.cwd, r.opts.pastaTarefa, passo.arquivo);
          canal.enviar({ tipo: 'ferramenta', nome: 'Write', resumo: join(r.opts.pastaTarefa, passo.arquivo) });
          await mkdir(join(r.opts.cwd, r.opts.pastaTarefa), { recursive: true });
          await writeFile(caminho, passo.texto);
          break;
        }
        case 'bayeux': {
          const ferramenta = r.opts.ferramentas.find((f) => f.nome === passo.nome);
          if (!ferramenta) throw new ErroProvedor(`Ferramenta do Bayeux desconhecida: ${passo.nome}`);
          // Mesma regra do Claude Code: no modo plano, nada que mexa no projeto.
          if (r.opts.modo === 'plano' && ferramenta.alteraProjeto) {
            canal.enviar({ tipo: 'ferramenta', nome: passo.nome, resumo: 'negada no modo plano' });
            break;
          }
          canal.enviar({ tipo: 'ferramenta', nome: passo.nome, resumo: JSON.stringify(passo.args) });
          // `pedir_ajuda` só volta quando o usuário responde; a interrupção o abandona.
          const resultado = await Promise.race([
            executarFerramenta(ferramenta, passo.args),
            new Promise<null>((ok) => (exec.acordar = () => ok(null))),
          ]);
          if (!resultado) return { tipo: 'fim', resultado: 'interrompida' };
          if (passo.nome === 'pedir_ajuda' && !resultado.erro) {
            const texto = `Obrigado. Vou seguir com: ${resultado.texto}`;
            canal.enviar({ tipo: 'texto', texto });
          }
          break;
        }
        case 'permissao': {
          const entrada = { command: passo.comando };
          // "Auto": o classificador aprova sem perguntar (no simulado, sempre).
          if (r.opts.modo === 'auto' || r.opts.regrasPermissao.some((regra) => regraCobre(regra, 'Bash', entrada))) {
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
            canal.enviar({ tipo: 'texto', texto: `Sem permissão para rodar \`${passo.comando}\`; sigo sem ele.` });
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

  private perguntar(r: Registro, canal: Canal<EventoAgente>, conteudo: ConteudoPergunta): Promise<RespostaPergunta | null> {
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
