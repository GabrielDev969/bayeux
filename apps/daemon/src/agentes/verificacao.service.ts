import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import {
  ARQUIVO_VERIFICACAO,
  ConfigVerificacao,
  type ComandoVerificacao,
  type ResultadoComando,
  type Tarefa,
  type VerificacaoDoProjeto,
} from '@bayeux/core';
import { and, eq } from 'drizzle-orm';
import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BANCO, type Banco } from '../banco/banco';
import { projetos } from '../banco/schema';
import { gravar } from '../comum/arquivos';
import { buscarProjeto, dadosDe } from '../comum/projeto';
import { gerenciadorDe, type Gerenciador } from '../instrucoes/contexto';
import { arquivosAlterados } from './entrega';

const TEMPO_COMANDO_MS = 10 * 60_000;
const TEMPO_FERRAMENTA_MS = 2 * 60_000;
const MAX_SAIDA = 6_000;

/** Linhas de erro (com 2 de contexto) e as últimas 40, como o filtro de saída do Bash (v0.6). */
export function encurtarSaida(texto: string): string {
  const linhas = texto.replace(/\r/g, '').split('\n');
  if (linhas.length <= 80 && texto.length <= MAX_SAIDA) return texto.trim();
  const manter = new Set<number>();
  linhas.forEach((l, i) => {
    if (/\b(error|erro|fail|failed|falhou|✗|×)\b/i.test(l)) for (let j = Math.max(0, i - 2); j <= Math.min(linhas.length - 1, i + 2); j++) manter.add(j);
  });
  for (let i = Math.max(0, linhas.length - 40); i < linhas.length; i++) manter.add(i);
  const escolhidas = [...manter].sort((a, b) => a - b).slice(-120);
  const corpo = escolhidas.map((i) => linhas[i]).join('\n');
  const texto2 = `[saída encurtada: ${linhas.length} linhas; erros e as últimas 40]\n${corpo}`;
  return texto2.length > MAX_SAIDA ? texto2.slice(-MAX_SAIDA) : texto2;
}

interface Execucao {
  codigo: number | null;
  saida: string;
  duracaoMs: number;
  naoEncontrado: boolean;
}

/**
 * Variáveis que passam para os comandos da verificação (D-018): o necessário para achar programas, o
 * diretório do usuário e o idioma. Tokens e chaves do ambiente do daemon não chegam ao código do agente.
 */
const AMBIENTE_PERMITIDO = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'LANG',
  'LC_ALL',
  'TMPDIR',
  'TEMP',
  'TMP',
  'SHELL',
  'TERM',
  'NVM_DIR',
  'PNPM_HOME',
  'COREPACK_HOME',
  'SystemRoot',
  'SystemDrive',
  'ComSpec',
  'PATHEXT',
  'APPDATA',
  'LOCALAPPDATA',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'ProgramFiles',
  'ProgramData',
];

export function ambienteMinimo(origem: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const k of AMBIENTE_PERMITIDO) if (origem[k] !== undefined) env[k] = origem[k];
  return { ...env, CI: '1', FORCE_COLOR: '0' };
}

/**
 * Arquivos que mudam o que a verificação roda (instalação, scripts, registro de pacotes). Se o agente
 * mexeu num deles, o daemon pergunta ao usuário antes de rodar (D-018).
 */
export function ehArquivoSensivel(caminho: string): boolean {
  const nome = caminho.split('/').pop() ?? caminho;
  return (
    nome === 'package.json' ||
    ['pnpm-lock.yaml', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'bun.lock', 'bun.lockb', 'pnpm-workspace.yaml', '.npmrc', '.pnpmfile.cjs', 'bunfig.toml'].includes(nome) ||
    nome.startsWith('.yarnrc')
  );
}

/** Roda um programa sem shell (argumentos já separados), com tempo máximo e o ambiente mínimo. */
function rodar(argv: string[], cwd: string, tempoMs: number): Promise<Execucao> {
  const inicio = Date.now();
  return new Promise((resolver) => {
    execFile(
      argv[0]!,
      argv.slice(1),
      { cwd, timeout: tempoMs, maxBuffer: 20 * 1024 * 1024, encoding: 'utf8', env: ambienteMinimo() },
      (falha, saida, erro) => {
        const err = falha as (NodeJS.ErrnoException & { code?: number | string }) | null;
        const naoEncontrado = err?.code === 'ENOENT';
        const codigo = err ? (typeof err.code === 'number' ? err.code : naoEncontrado ? null : -1) : 0;
        resolver({ codigo, saida: `${saida ?? ''}${erro ? `\n${erro}` : ''}`, duracaoMs: Date.now() - inicio, naoEncontrado });
      },
    );
  });
}

export interface ResultadoVerificacao {
  /** `false` = nada roda (lista nunca confirmada ou vazia, ou à espera do usuário). */
  rodou: boolean;
  /** O agente mexeu em arquivos que mudam o que roda: nada rodou, o usuário decide (D-018). */
  aConfirmar: string[];
  ok: boolean;
  comandos: ResultadoComando[];
  gitleaks: { rodou: boolean; vazamentos: number; saida: string; aviso: string | null };
  audit: { rodou: boolean; resumo: string; aviso: string | null };
  /** Texto de `verificacao.md` (também vai como dado ao revisor). */
  relatorio: string;
  /** Resumo da falha, para o motivo do retorno à execução. */
  falha: string | null;
}

/**
 * Verificação determinística (v0.10): lint, typecheck e testes que o usuário confirmou, rodados pelo daemon
 * no worktree entre a execução e a revisão; mais gitleaks e audit, quando instalados. Erro barato sem tokens.
 */
@Injectable()
export class VerificacaoService {
  constructor(@Inject(BANCO) private readonly banco: Banco) {}

  private config(projetoId: string): { config: ConfigVerificacao; confirmadaEm: string | null } {
    const p = buscarProjeto(this.banco, projetoId);
    const linha = this.banco.select().from(projetos).where(eq(projetos.id, p.id)).get();
    const config = linha?.verificacao ? ConfigVerificacao.parse(JSON.parse(linha.verificacao)) : ConfigVerificacao.parse({});
    return { config, confirmadaEm: linha?.verificacaoConfirmadaEm ?? null };
  }

  /**
   * Comandos de um repositório do workspace (v0.12): os confirmados no projeto dele, quando houver (cada
   * repositório tem os seus scripts); senão, a lista do workspace. Detectados sem confirmação nunca rodam (D-018).
   */
  private configDoRepositorio(workspaceId: string, repoId: string): { config: ConfigVerificacao; confirmadaEm: string | null } {
    const filho = this.banco
      .select({ id: projetos.id, confirmadaEm: projetos.verificacaoConfirmadaEm })
      .from(projetos)
      .where(and(eq(projetos.workspaceId, workspaceId), eq(projetos.repoId, repoId)))
      .get();
    return filho?.confirmadaEm ? this.config(filho.id) : this.config(workspaceId);
  }

  /** Comandos sugeridos pelo `package.json` da raiz; nada roda até o usuário confirmar. */
  async detectar(caminho: string): Promise<{ comandos: ComandoVerificacao[]; gerenciador: Gerenciador | null }> {
    type Pkg = { scripts?: Record<string, unknown>; packageManager?: unknown };
    let pkg: Pkg;
    try {
      pkg = JSON.parse(await readFile(join(caminho, 'package.json'), 'utf8')) as Pkg;
    } catch {
      return { comandos: [], gerenciador: null };
    }
    const arquivos = new Set(await readdir(caminho).catch(() => [] as string[]));
    const ger = gerenciadorDe(arquivos, pkg as Parameters<typeof gerenciadorDe>[1]) ?? 'npm';
    const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? Object.keys(pkg.scripts) : [];
    const comandos: ComandoVerificacao[] = [];
    // O worktree não traz node_modules: instalar primeiro (com o lockfile, sem atualizar versões).
    const instalar: Record<Gerenciador, string[]> = {
      pnpm: ['pnpm', 'install', '--frozen-lockfile'],
      npm: ['npm', 'ci'],
      yarn: ['yarn', 'install', '--frozen-lockfile'],
      bun: ['bun', 'install', '--frozen-lockfile'],
    };
    if (arquivos.has('pnpm-lock.yaml') || arquivos.has('package-lock.json') || arquivos.has('yarn.lock') || arquivos.has('bun.lock')) {
      comandos.push({ nome: 'instalar', argv: instalar[ger] });
    }
    for (const nome of ['lint', 'typecheck', 'type-check', 'test']) {
      if (scripts.includes(nome)) comandos.push({ nome, argv: [ger, 'run', nome] });
    }
    return { comandos, gerenciador: ger };
  }

  async estado(projetoId: string): Promise<VerificacaoDoProjeto> {
    const projeto = buscarProjeto(this.banco, projetoId);
    const { config, confirmadaEm } = this.config(projetoId);
    const { comandos, gerenciador } = await this.detectar(projeto.caminho);
    const gitleaks = !(await rodar(['gitleaks', 'version'], projeto.caminho, 10_000)).naoEncontrado;
    return { config, confirmadaEm, detectados: comandos, ferramentas: { gitleaks, audit: gerenciador } };
  }

  /** Confirma a lista (o usuário viu os comandos): a partir daqui o daemon pode rodá-los. */
  async confirmar(projetoId: string, config: ConfigVerificacao): Promise<VerificacaoDoProjeto> {
    buscarProjeto(this.banco, projetoId);
    for (const c of config.comandos) {
      if (/[;&|`$<>]/.test(c.argv[0]!)) throw new BadRequestException({ mensagem: `Comando inválido: ${c.argv[0]}` });
    }
    this.banco
      .update(projetos)
      .set({ verificacao: JSON.stringify(config), verificacaoConfirmadaEm: new Date().toISOString() })
      .where(eq(projetos.id, projetoId))
      .run();
    return this.estado(projetoId);
  }

  /** A verificação foi confirmada alguma vez (mesmo com a lista vazia). */
  confirmada(projetoId: string): boolean {
    return this.config(projetoId).confirmadaEm !== null;
  }

  /**
   * Roda a verificação no worktree da tarefa e grava `verificacao.md` na pasta dela. Se o agente mexeu em
   * manifestos, lockfiles ou config do gerenciador, nada roda até o usuário liberar (`liberada`).
   * Tarefa de workspace (v0.12): `raizTarefa` é onde fica a pasta da tarefa (fora do worktree) e `repoId`
   * escolhe os comandos do repositório (`configDoRepositorio`).
   */
  async rodar(
    tarefa: Tarefa,
    raiz: string,
    base?: string,
    liberada = false,
    opcoes: { raizTarefa?: string; repoId?: string } = {},
  ): Promise<ResultadoVerificacao> {
    const raizTarefa = opcoes.raizTarefa ?? raiz;
    const { config, confirmadaEm } = opcoes.repoId ? this.configDoRepositorio(tarefa.projetoId, opcoes.repoId) : this.config(tarefa.projetoId);
    const pastaDados = dadosDe(this.banco, buscarProjeto(this.banco, tarefa.projetoId)).relativa;
    const resultado: ResultadoVerificacao = {
      rodou: false,
      aConfirmar: [],
      ok: true,
      comandos: [],
      gitleaks: { rodou: false, vazamentos: 0, saida: '', aviso: null },
      audit: { rodou: false, resumo: '', aviso: null },
      relatorio: '',
      falha: null,
    };
    if (!confirmadaEm) return resultado;
    if (!liberada && config.comandos.length) {
      const sensiveis = (await arquivosAlterados(raiz, pastaDados, base)).arquivos.map((a) => a.caminho).filter(ehArquivoSensivel);
      if (sensiveis.length) {
        resultado.aConfirmar = sensiveis;
        return resultado;
      }
    }
    resultado.rodou = true;

    for (const c of config.comandos) {
      const e = await rodar(c.argv, raiz, TEMPO_COMANDO_MS);
      const ok = e.codigo === 0;
      resultado.comandos.push({
        nome: c.nome,
        comando: c.argv.join(' '),
        ok,
        codigo: e.codigo,
        duracaoMs: e.duracaoMs,
        saida: e.naoEncontrado ? `${c.argv[0]} não encontrado no PATH.` : encurtarSaida(e.saida),
      });
      // Instalar falhou: os outros comandos não têm como rodar.
      if (!ok && c.nome === 'instalar') break;
    }

    if (config.gitleaks) {
      const alterados = (await arquivosAlterados(raiz, pastaDados, base)).arquivos.filter((a) => a.situacao !== 'removido');
      const teste = await rodar(['gitleaks', 'version'], raiz, 10_000);
      if (teste.naoEncontrado) {
        resultado.gitleaks.aviso = 'gitleaks não está instalado: a busca de segredos não rodou (instale com `brew install gitleaks`).';
      } else {
        resultado.gitleaks.rodou = true;
        const saidas: string[] = [];
        for (const a of alterados) {
          const e = await rodar(['gitleaks', 'detect', '--no-git', '--no-banner', '--redact', '--exit-code', '1', '--source', a.caminho], raiz, TEMPO_FERRAMENTA_MS);
          if (e.codigo === 1) {
            resultado.gitleaks.vazamentos++;
            saidas.push(`${a.caminho}:\n${encurtarSaida(e.saida)}`);
          }
        }
        resultado.gitleaks.saida = saidas.join('\n\n');
      }
    }

    if (config.audit) {
      const { gerenciador } = await this.detectar(raiz);
      if (gerenciador && gerenciador !== 'bun') {
        const e = await rodar([gerenciador, 'audit', '--json'], raiz, TEMPO_FERRAMENTA_MS);
        if (e.naoEncontrado) resultado.audit.aviso = `${gerenciador} não encontrado: o audit não rodou.`;
        else {
          resultado.audit.rodou = true;
          resultado.audit.resumo = resumirAudit(e.saida);
        }
      }
    }

    const falhos = resultado.comandos.filter((c) => !c.ok);
    resultado.ok = falhos.length === 0 && resultado.gitleaks.vazamentos === 0;
    if (!resultado.ok) {
      const partes = falhos.map((c) => `- \`${c.comando}\` falhou (código ${c.codigo ?? '?'}):\n\n\`\`\`\n${c.saida}\n\`\`\``);
      if (resultado.gitleaks.vazamentos) partes.push(`- gitleaks achou possíveis segredos em ${resultado.gitleaks.vazamentos} arquivo(s):\n\n\`\`\`\n${resultado.gitleaks.saida}\n\`\`\``);
      resultado.falha = `A verificação determinística falhou depois da execução:\n\n${partes.join('\n\n')}`;
    }
    resultado.relatorio = relatorio(tarefa.codigo, resultado);
    await gravar(raizTarefa, `${tarefa.pasta}/${ARQUIVO_VERIFICACAO}`, resultado.relatorio);
    return resultado;
  }
}

/** Totais por severidade do `audit --json` (npm, pnpm e yarn têm formatos parecidos). */
function resumirAudit(saida: string): string {
  const contagem: Record<string, number> = {};
  const somar = (obj: unknown) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) if (typeof v === 'number') contagem[k] = (contagem[k] ?? 0) + v;
  };
  for (const linha of saida.split('\n')) {
    try {
      const j = JSON.parse(linha) as { metadata?: { vulnerabilities?: unknown }; data?: { vulnerabilities?: unknown }; type?: string };
      somar(j.metadata?.vulnerabilities ?? (j.type === 'auditSummary' ? j.data?.vulnerabilities : undefined));
    } catch {
      // Saída inteira em JSON (npm, pnpm) cai no bloco abaixo.
    }
  }
  if (!Object.keys(contagem).length) {
    try {
      somar((JSON.parse(saida) as { metadata?: { vulnerabilities?: unknown } }).metadata?.vulnerabilities);
    } catch {
      return 'Sem resumo legível do audit.';
    }
  }
  const ordem = ['critical', 'high', 'moderate', 'low', 'info'];
  const partes = ordem.filter((s) => contagem[s]).map((s) => `${s}: ${contagem[s]}`);
  return partes.length ? partes.join(', ') : 'Nenhuma vulnerabilidade conhecida.';
}

function relatorio(codigo: string, r: ResultadoVerificacao): string {
  const linhas = [`# Verificação determinística — ${codigo}`, '', `_Rodada pelo Bayeux em ${new Date().toISOString().slice(0, 16).replace('T', ' ')}._`, ''];
  linhas.push(`Resultado: **${r.ok ? 'passou' : 'falhou'}**`, '', '## Comandos', '');
  if (!r.comandos.length) linhas.push('Nenhum comando confirmado.');
  for (const c of r.comandos) {
    linhas.push(`### ${c.ok ? '✓' : '✗'} \`${c.comando}\` (${Math.round(c.duracaoMs / 100) / 10} s)`, '', '```', c.saida || '(sem saída)', '```', '');
  }
  linhas.push('## Segredos (gitleaks)', '');
  linhas.push(r.gitleaks.aviso ?? (r.gitleaks.vazamentos ? `Possíveis segredos em ${r.gitleaks.vazamentos} arquivo(s):\n\n\`\`\`\n${r.gitleaks.saida}\n\`\`\`` : 'Nenhum segredo encontrado nos arquivos alterados.'));
  linhas.push('', '## Dependências (audit)', '');
  linhas.push(r.audit.aviso ?? (r.audit.rodou ? r.audit.resumo : 'Não rodou.'));
  return `${linhas.join('\n')}\n`;
}
