import {
  ARQUIVO_GERADOS,
  ARQUIVO_MANIFESTO,
  ManifestoBayeux,
  NOME_ITEM,
  RegistroGerados,
  type ArquivoInstrucao,
  type Comparacao,
  type EstadoArquivo,
  type FormularioProjeto,
  type ListaInstrucoes,
  type PreviaAssumir,
  type RelatorioGeracao,
} from '@bayeux/core';
import { BadRequestException, ConflictException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { cp, lstat, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { apagar, gravar, ler, lerTexto, listarArquivos, listarPastas } from '../comum/arquivos';
import type { DadosDoProjeto } from '../projetos/dados';
import { classificar, ehArquivoDeSkillFonte } from './classificacao';
import {
  SCRIPT_FILTRO,
  SCRIPT_FILTRO_CONTEUDO,
  SCRIPT_HOOK,
  SCRIPT_HOOK_CONTEUDO,
  deRegraClaude,
  lerRegra,
  paraRegraClaude,
  deAgenteClaude,
  deClaudeIgnore,
  deClaudeMd,
  deSettings,
  deSkillClaude,
  lerAgenteNeutro,
  lerExtrasAgente,
  lerJsonObjeto,
  linhasIgnore,
  mesclar,
  paraAgenteClaude,
  paraClaudeIgnore,
  paraClaudeMd,
  paraSettings,
  trechoClaudeMd,
  ID_TRECHO_CLAUDE_MD,
  paraSkillClaude,
  textoExtrasAgente,
  validarSkill,
} from './claude-code';
import {
  AGENTES_INICIAIS,
  EXTRAS_CLAUDEIGNORE_INICIAL,
  EXTRAS_CLAUDE_MD_INICIAL,
  EXTRAS_SETTINGS_INICIAL,
  MEMORIAS,
  SKILLS_INICIAIS,
  agentsMdInicial,
  atualizarAgentsMd,
  atualizarStackProjetoMd,
  gravarFormularioProjeto,
  lerFormularioProjeto,
  memoriaInicial,
  projetoMdInicial,
  type DadosModelos,
} from './modelos';
import { ErroFonte, atualizarTrecho, hashDe, lerTrecho, montarFrontmatter, paraPasta, removerTrecho, separarFrontmatter } from './texto';

/** Caminhos das fontes do Bayeux, relativos à raiz, a partir da pasta de dados do projeto (`dadosDoProjeto`). */
const caminhosDe = (pasta: string) => {
  const extras = `${pasta}/adaptadores/claude-code`;
  return {
    pasta,
    registro: `${pasta}/${ARQUIVO_GERADOS}`,
    manifesto: `${pasta}/${ARQUIVO_MANIFESTO}`,
    agentes: `${pasta}/agentes`,
    skills: `${pasta}/skills`,
    regras: `${pasta}/regras`,
    memoria: `${pasta}/memoria`,
    extras,
    extrasClaudeMd: `${extras}/CLAUDE.md`,
    extrasSettings: `${extras}/settings.json`,
    extrasIgnore: `${extras}/claudeignore`,
    extrasDoAgente: (nome: string) => `${extras}/agentes/${nome}.yaml`,
    projetoMd: `${pasta}/projeto.md`,
  };
};

/** Agente traduzido para a opção `agents` do Agent SDK (sessões do app sem arquivos no projeto). */
export interface AgenteDaSessao {
  description: string;
  prompt: string;
  tools?: string[];
  model?: string;
}

/** Marca deixada pelo Bayeux nos gerados: um gerado sem registro e com a marca é nosso, não de terceiros. */
const MARCA_BAYEUX = 'Gerado pelo Bayeux';

type Registro = Record<string, { hash: string; trecho?: true }>;

interface Plano {
  esperados: Map<string, Buffer>;
  erros: { caminho: string; mensagem: string }[];
  /** Gerados cuja fonte está com erro: ficam como estão (nem gravados nem apagados). */
  bloqueados: (caminho: string) => boolean;
  /** `CLAUDE.md` de fora: o Bayeux cuida só do trecho entre marcadores (D-023). */
  claudeMdEmTrecho: boolean;
}

/** Nome válido de agente ou skill a partir de um nome qualquer (`Meu Agente.md` → `meu-agente`). */
export function nomeItem(texto: string): string | null {
  const nome = texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\.md$/i, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
  return NOME_ITEM.test(nome) ? nome : null;
}

const vazio = (): RelatorioGeracao => ({ criados: [], atualizados: [], removidos: [], importados: [], pulados: [], preservados: [], erros: [] });

const iguais = (a: Buffer | null, b: Buffer | null) => (a === null || b === null ? a === b : a.equals(b));

function erroDaFonte(erro: unknown): string {
  if (erro instanceof ErroFonte) return erro.message;
  throw erro;
}

/** Identidade de um arquivo no disco (`lstat`), para saber se dois caminhos são o mesmo arquivo. */
export interface IdentidadeArquivo {
  dev: number;
  ino: number;
}

/**
 * Dois caminhos relativos são o mesmo arquivo no disco: iguais, ou diferentes só na caixa e com o mesmo
 * inode (sistema de arquivos sem diferença de maiúsculas, como o APFS padrão do macOS). Nesse caso o
 * "original" de um `assumir` não pode ser apagado: é o próprio arquivo gerado.
 */
export function mesmoArquivo(a: string, b: string, ia: IdentidadeArquivo | null, ib: IdentidadeArquivo | null): boolean {
  if (a === b) return true;
  if (a.toLowerCase() !== b.toLowerCase()) return false;
  return ia !== null && ib !== null && ia.dev === ib.dev && ia.ino === ib.ino;
}

async function identidade(raiz: string, caminho: string): Promise<IdentidadeArquivo | null> {
  try {
    const { dev, ino } = await lstat(join(raiz, ...caminho.split('/')));
    return { dev, ino };
  } catch {
    return null;
  }
}

/**
 * Gera e mantém as instruções para IA de um projeto: a fonte única (`AGENTS.md` + `.bayeux/`)
 * e o adaptador do Claude Code. Só mexe nos caminhos da lista de `classificar`.
 */
export class GeradorInstrucoes {
  /** Caminhos da pasta de dados do projeto (`.bayeux` num projeto comum). */
  private readonly c: ReturnType<typeof caminhosDe>;

  constructor(
    private readonly raiz: string,
    private readonly dadosProjeto: DadosDoProjeto,
    private readonly dados: () => Promise<DadosModelos>,
  ) {
    this.c = caminhosDe(dadosProjeto.relativa);
  }

  // ── registro ──────────────────────────────────────────────────────────────

  private async lerRegistro(): Promise<Registro | null> {
    const texto = await lerTexto(this.raiz, this.c.registro);
    if (texto === null) return null;
    try {
      // O registro vem do repositório: só valem caminhos de arquivos gerados (nada fora da lista nem fora do projeto).
      const arquivos = RegistroGerados.parse(JSON.parse(texto)).arquivos;
      return Object.fromEntries(Object.entries(arquivos).filter(([caminho]) => classificar(caminho, this.c.pasta)?.papel === 'gerado'));
    } catch {
      return {};
    }
  }

  private async gravarRegistro(registro: Registro): Promise<void> {
    const ordenado = Object.fromEntries(Object.entries(registro).sort(([a], [b]) => a.localeCompare(b)));
    await gravar(this.raiz, this.c.registro, `${JSON.stringify({ versao: 1, arquivos: ordenado }, null, 2)}\n`);
  }

  // ── plano: o que cada gerado deveria conter ───────────────────────────────

  /** Opção do manifesto: ausente ou inválido vale `true` (gerar). */
  /** `true` depois do primeiro "Gerar" (existe `.bayeux/gerados.json`). */
  async foiGerado(): Promise<boolean> {
    return (await ler(this.raiz, this.c.registro)) !== null;
  }

  async gerarArquivos(): Promise<boolean> {
    try {
      const dados = JSON.parse((await lerTexto(this.raiz, this.c.manifesto)) ?? '{}') as { gerarArquivos?: unknown };
      return dados.gerarArquivos !== false;
    } catch {
      return true;
    }
  }

  /** Opção do manifesto: `filtrarSaidas: false` desliga o hook que encurta saídas longas (v0.6). */
  async filtrarSaidas(): Promise<boolean> {
    try {
      const dados = JSON.parse((await lerTexto(this.raiz, this.c.manifesto)) ?? '{}') as { filtrarSaidas?: unknown };
      return dados.filtrarSaidas !== false;
    } catch {
      return true;
    }
  }

  /** Regras da fonte com os caminhos que cobrem (as inválidas ficam de fora), para o AGENTS.md. */
  private async regrasDaFonte(): Promise<{ nome: string; caminhos: string[] }[]> {
    const regras: { nome: string; caminhos: string[] }[] = [];
    for (const fonte of await listarArquivos(this.raiz, this.c.regras, 1)) {
      if (classificar(fonte, this.c.pasta)?.grupo !== 'regras') continue;
      try {
        regras.push({ nome: posix.basename(fonte, '.md'), caminhos: lerRegra((await lerTexto(this.raiz, fonte)) ?? '').cabecalho.caminhos });
      } catch {
        // Regra inválida: o erro aparece na lista de instruções.
      }
    }
    return regras;
  }

  /** Com `completo`, planeja tudo mesmo com a geração desligada (agentes e skills das sessões do app). */
  private async planejar(completo = false): Promise<Plano> {
    const plano = await this.planejarTudo();
    if (completo || (await this.gerarArquivos())) return plano;
    // Sem gerar arquivos: no projeto só fica o CLAUDE.md que importa o AGENTS.md.
    for (const caminho of [...plano.esperados.keys()]) if (caminho !== 'CLAUDE.md') plano.esperados.delete(caminho);
    return plano;
  }

  private async planejarTudo(): Promise<Plano> {
    const esperados = new Map<string, Buffer>();
    const erros: Plano['erros'] = [];
    const prefixosBloqueados: string[] = [];
    const bloquear = (caminho: string, fonte: string, erro: unknown) => {
      erros.push({ caminho: fonte, mensagem: erroDaFonte(erro) });
      prefixosBloqueados.push(caminho);
    };
    const texto = (s: string) => Buffer.from(s, 'utf8');

    const extrasClaude = await lerTexto(this.raiz, this.c.extrasClaudeMd);
    const extrasIgnore = await lerTexto(this.raiz, this.c.extrasIgnore);
    const claudeMdEmTrecho = await this.claudeMdEmTrecho((await this.lerRegistro()) ?? {});
    esperados.set(
      'CLAUDE.md',
      texto(
        claudeMdEmTrecho
          ? atualizarTrecho((await lerTexto(this.raiz, 'CLAUDE.md')) ?? '', ID_TRECHO_CLAUDE_MD, trechoClaudeMd(extrasClaude ?? ''))
          : paraClaudeMd(extrasClaude ?? '', this.c.pasta),
      ),
    );
    esperados.set('.claudeignore', texto(paraClaudeIgnore(extrasIgnore, this.c.pasta)));
    const filtrarSaidas = await this.filtrarSaidas();
    try {
      esperados.set('.claude/settings.json', texto(paraSettings(await lerTexto(this.raiz, this.c.extrasSettings), extrasIgnore, { filtrarSaidas })));
    } catch (erro) {
      bloquear('.claude/settings.json', this.c.extrasSettings, erro);
    }
    esperados.set(SCRIPT_HOOK, texto(SCRIPT_HOOK_CONTEUDO));
    if (filtrarSaidas) esperados.set(SCRIPT_FILTRO, texto(SCRIPT_FILTRO_CONTEUDO));

    for (const fonte of await listarArquivos(this.raiz, this.c.regras, 1)) {
      if (classificar(fonte, this.c.pasta)?.grupo !== 'regras') continue;
      const nome = posix.basename(fonte, '.md');
      const destino = `.claude/rules/${nome}.md`;
      try {
        esperados.set(destino, texto(paraRegraClaude(nome, (await lerTexto(this.raiz, fonte)) ?? '', this.c.pasta)));
      } catch (erro) {
        bloquear(destino, fonte, erro);
      }
    }

    for (const fonte of await listarArquivos(this.raiz, this.c.agentes, 1)) {
      if (classificar(fonte, this.c.pasta)?.grupo !== 'agentes') continue;
      const nome = posix.basename(fonte, '.md');
      const destino = `.claude/agents/${nome}.md`;
      try {
        const extras = lerExtrasAgente(await lerTexto(this.raiz, this.c.extrasDoAgente(nome)));
        esperados.set(destino, texto(paraAgenteClaude(nome, (await lerTexto(this.raiz, fonte)) ?? '', extras, this.c.pasta)));
      } catch (erro) {
        bloquear(destino, fonte, erro);
      }
    }

    for (const nome of await listarPastas(this.raiz, this.c.skills)) {
      if (!NOME_ITEM.test(nome)) continue;
      const pasta = `${this.c.skills}/${nome}`;
      const destino = `.claude/skills/${nome}`;
      const arquivos = (await listarArquivos(this.raiz, pasta)).filter((a) => ehArquivoDeSkillFonte(a, this.c.pasta));
      try {
        const skill = await lerTexto(this.raiz, `${pasta}/SKILL.md`);
        if (skill === null) throw new ErroFonte('Falta o SKILL.md da skill.');
        const gerados = new Map<string, Buffer>();
        for (const arquivo of arquivos) {
          const rel = arquivo.slice(pasta.length + 1);
          gerados.set(
            `${destino}/${rel}`,
            rel === 'SKILL.md' ? texto(paraSkillClaude(nome, skill, this.c.pasta)) : ((await ler(this.raiz, arquivo)) ?? Buffer.alloc(0)),
          );
        }
        for (const [k, v] of gerados) esperados.set(k, v);
      } catch (erro) {
        bloquear(`${destino}/`, `${pasta}/SKILL.md`, erro);
      }
    }

    return {
      esperados,
      erros,
      claudeMdEmTrecho,
      bloqueados: (caminho) => prefixosBloqueados.some((p) => (p.endsWith('/') ? caminho.startsWith(p) : caminho === p)),
    };
  }

  // ── fontes ────────────────────────────────────────────────────────────────

  private async gravarSeMudou(caminho: string, conteudo: string, relatorio: RelatorioGeracao): Promise<void> {
    const atual = await lerTexto(this.raiz, caminho);
    if (atual === conteudo) return;
    await gravar(this.raiz, caminho, conteudo);
    (atual === null ? relatorio.criados : relatorio.atualizados).push(caminho);
  }

  private async criarSeFaltar(caminho: string, conteudo: string, relatorio: RelatorioGeracao): Promise<void> {
    if ((await ler(this.raiz, caminho)) !== null) return;
    await gravar(this.raiz, caminho, conteudo);
    relatorio.criados.push(caminho);
  }

  /** Pacotes de docs registrados no `bayeux.json` (lista vazia se o manifesto faltar ou for inválido). */
  private async docsDoManifesto(): Promise<string[]> {
    const texto = await lerTexto(this.raiz, this.c.manifesto);
    if (texto === null) return [];
    try {
      const m = ManifestoBayeux.safeParse(JSON.parse(texto));
      return m.success ? m.data.biblioteca.docs : [];
    } catch {
      return [];
    }
  }

  /** Cria as fontes que faltam e atualiza os trechos mantidos pelo Bayeux. */
  private async garantirFontes(primeira: boolean, relatorio: RelatorioGeracao, registro: Registro): Promise<void> {
    if (primeira) {
      // Só na primeira geração: um agente ou skill apagado depois não volta.
      for (const [nome, conteudo] of Object.entries(AGENTES_INICIAIS)) await this.criarSeFaltar(`${this.c.agentes}/${nome}.md`, paraPasta(conteudo, this.c.pasta), relatorio);
      for (const [nome, conteudo] of Object.entries(SKILLS_INICIAIS)) await this.criarSeFaltar(`${this.c.skills}/${nome}/SKILL.md`, paraPasta(conteudo, this.c.pasta), relatorio);
    }
    const dados = { ...(await this.dados()), pasta: this.c.pasta };
    const deFora = await this.itensDeFora(registro);
    const itens = {
      agentes: [
        ...new Set([
          ...(await listarArquivos(this.raiz, this.c.agentes, 1)).filter((a) => classificar(a, this.c.pasta)?.grupo === 'agentes').map((a) => posix.basename(a, '.md')),
          ...deFora.agentes,
        ]),
      ],
      skills: [...new Set([...(await listarPastas(this.raiz, this.c.skills)).filter((n) => NOME_ITEM.test(n)), ...deFora.skills])],
      regras: [...(await this.regrasDaFonte()), ...deFora.regras],
      docs: await this.docsDoManifesto(),
    };
    const agents = await lerTexto(this.raiz, 'AGENTS.md');
    await this.gravarSeMudou('AGENTS.md', agents === null ? agentsMdInicial(dados, itens) : atualizarAgentsMd(agents, dados, itens), relatorio);
    const projeto = await lerTexto(this.raiz, this.c.projetoMd);
    await this.gravarSeMudou(
      this.c.projetoMd,
      projeto === null ? projetoMdInicial(dados.nome, dados.stack) : atualizarStackProjetoMd(projeto, dados.stack),
      relatorio,
    );
    for (const arquivo of Object.keys(MEMORIAS)) {
      await this.criarSeFaltar(`${this.c.memoria}/${arquivo}`, memoriaInicial(arquivo), relatorio);
    }
    await this.criarSeFaltar(this.c.extrasClaudeMd, EXTRAS_CLAUDE_MD_INICIAL, relatorio);
    await this.criarSeFaltar(this.c.extrasSettings, EXTRAS_SETTINGS_INICIAL, relatorio);
    await this.criarSeFaltar(this.c.extrasIgnore, EXTRAS_CLAUDEIGNORE_INICIAL, relatorio);
  }

  // ── arquivos de fora do Bayeux (D-023) ────────────────────────────────────

  /** Gerado no disco sem registro e sem a marca do Bayeux: veio de fora. */
  private async deFora(caminho: string, registro: Registro): Promise<string | null> {
    if (registro[caminho]) return null;
    const conteudo = await lerTexto(this.raiz, caminho);
    if (conteudo === null || conteudo.includes(MARCA_BAYEUX) || conteudo.includes(SCRIPT_HOOK)) return null;
    return conteudo;
  }

  /**
   * `CLAUDE.md` de fora: fica como está e o Bayeux só mantém o trecho entre marcadores. Vale com o registro
   * dizendo `trecho` ou, sem registro, com um arquivo que não é nosso (ou que já tem o trecho).
   */
  private async claudeMdEmTrecho(registro: Registro): Promise<boolean> {
    if (registro['CLAUDE.md']) return registro['CLAUDE.md'].trecho === true;
    const texto = await lerTexto(this.raiz, 'CLAUDE.md');
    if (texto === null) return false;
    return lerTrecho(texto, ID_TRECHO_CLAUDE_MD) !== null || !texto.includes(MARCA_BAYEUX);
  }

  /** O que o registro guarda de um gerado: o hash do arquivo, ou só o do trecho no `CLAUDE.md` de fora. */
  private entrada(caminho: string, conteudo: Buffer, emTrecho: boolean): Registro[string] {
    return caminho === 'CLAUDE.md' && emTrecho
      ? { hash: hashDe(lerTrecho(conteudo.toString('utf8'), ID_TRECHO_CLAUDE_MD) ?? ''), trecho: true }
      : { hash: hashDe(conteudo) };
  }

  private async deForaNoDisco(registro: Registro): Promise<string[]> {
    const candidatos = new Set<string>(['.claudeignore', '.claude/settings.json']);
    for (const a of await listarArquivos(this.raiz, '.claude/agents', 1)) if (a.endsWith('.md')) candidatos.add(a);
    for (const a of await listarArquivos(this.raiz, '.claude/rules', 1)) if (a.endsWith('.md')) candidatos.add(a);
    for (const a of await listarArquivos(this.raiz, '.claude/skills')) candidatos.add(a);
    const fora: string[] = [];
    for (const caminho of [...candidatos].sort()) if ((await this.deFora(caminho, registro)) !== null) fora.push(caminho);
    return fora;
  }

  /** Nomes dos itens de fora, para o mapa do `AGENTS.md` citar o que o Claude Code lê do projeto. */
  private async itensDeFora(registro: Registro): Promise<{ agentes: string[]; skills: string[]; regras: { nome: string; caminhos: string[] }[] }> {
    const agentes: string[] = [];
    const skills = new Set<string>();
    const regras: { nome: string; caminhos: string[] }[] = [];
    for (const caminho of await this.deForaNoDisco(registro)) {
      if (caminho.startsWith('.claude/agents/')) agentes.push(posix.basename(caminho, '.md'));
      else if (caminho.startsWith('.claude/skills/')) skills.add(caminho.split('/')[2]!);
      else if (caminho.startsWith('.claude/rules/')) {
        try {
          const { cabecalho } = lerRegra(deRegraClaude((await lerTexto(this.raiz, caminho)) ?? ''));
          regras.push({ nome: posix.basename(caminho, '.md'), caminhos: cabecalho.caminhos });
        } catch {
          // Regra de fora que o Bayeux não entende: o Claude Code a lê do mesmo jeito.
        }
      }
    }
    return { agentes, skills: [...skills].filter((n) => NOME_ITEM.test(n)), regras };
  }

  private async acrescentar(caminho: string, inicial: string, extra: string): Promise<void> {
    const atual = (await lerTexto(this.raiz, caminho)) ?? inicial;
    await gravar(this.raiz, caminho, `${atual.replace(/\s*$/, '')}\n\n${extra.trim()}\n`);
  }

  /**
   * Copia um arquivo de fora para a fonte do Bayeux (nunca apaga o original) e devolve os gerados
   * que passam a ser dele. Só roda pela ação explícita `assumir`.
   */
  private async importarItem(
    caminho: string,
    conteudo: string,
    relatorio: RelatorioGeracao,
  ): Promise<{ gerados: string[]; substituidos: string[]; renomear?: [string, string][] }> {
    const recusar = (mensagem: string): never => {
      throw new UnprocessableEntityException({ mensagem });
    };

    if (caminho === 'CLAUDE.md') {
      const extra = deClaudeMd(removerTrecho(conteudo, ID_TRECHO_CLAUDE_MD));
      if (extra !== '') await this.acrescentar(this.c.extrasClaudeMd, EXTRAS_CLAUDE_MD_INICIAL, extra);
      relatorio.importados.push({ de: 'CLAUDE.md', para: this.c.extrasClaudeMd });
      return { gerados: [caminho], substituidos: [] };
    }

    if (caminho === '.claudeignore') {
      const existentes = linhasIgnore(await lerTexto(this.raiz, this.c.extrasIgnore));
      const novas = linhasIgnore(deClaudeIgnore(conteudo)).filter((l) => !existentes.includes(l));
      if (novas.length > 0) await this.acrescentar(this.c.extrasIgnore, EXTRAS_CLAUDEIGNORE_INICIAL, novas.join('\n'));
      relatorio.importados.push({ de: '.claudeignore', para: this.c.extrasIgnore });
      return { gerados: [caminho], substituidos: [] };
    }

    if (caminho === '.claude/settings.json') {
      try {
        const extra = lerJsonObjeto(deSettings(conteudo, await lerTexto(this.raiz, this.c.extrasIgnore)), 'O .claude/settings.json');
        const atual = lerJsonObjeto(await lerTexto(this.raiz, this.c.extrasSettings), 'O settings.json dos extras');
        await gravar(this.raiz, this.c.extrasSettings, `${JSON.stringify(mesclar(atual, extra), null, 2)}\n`);
      } catch (erro) {
        return recusar(`Não foi importado: ${erroDaFonte(erro)}`);
      }
      relatorio.importados.push({ de: '.claude/settings.json', para: this.c.extrasSettings });
      return { gerados: [caminho], substituidos: [] };
    }

    if (caminho.startsWith('.claude/agents/')) {
      const base = nomeItem(posix.basename(caminho));
      if (!base) return recusar('Não foi importado: o nome do arquivo não serve como nome de agente.');
      const nome = base;
      if ((await ler(this.raiz, `${this.c.agentes}/${nome}.md`)) !== null) {
        throw new ConflictException({ mensagem: `Já existe o agente "${nome}" no Bayeux. Renomeie o arquivo de fora ou apague o agente do Bayeux antes de assumir.` });
      }
      // O nome original (ex.: `Explore`) fica nos extras quando o tradutor não chegaria nele.
      const { neutro, extras } = deAgenteClaude(nome, conteudo);
      await gravar(this.raiz, `${this.c.agentes}/${nome}.md`, neutro);
      const yaml = textoExtrasAgente(extras);
      if (yaml !== null) await gravar(this.raiz, this.c.extrasDoAgente(nome), yaml);
      relatorio.importados.push({ de: caminho, para: `${this.c.agentes}/${nome}.md` });
      return this.substituicao(caminho, `.claude/agents/${nome}.md`);
    }

    if (caminho.startsWith('.claude/rules/')) {
      const base = nomeItem(posix.basename(caminho));
      if (!base) return recusar('Não foi importada: o nome do arquivo não serve como nome de regra.');
      const nome = base;
      if ((await ler(this.raiz, `${this.c.regras}/${nome}.md`)) !== null) {
        throw new ConflictException({ mensagem: `Já existe a regra "${nome}" no Bayeux. Renomeie o arquivo de fora ou apague a regra do Bayeux antes de assumir.` });
      }
      try {
        await gravar(this.raiz, `${this.c.regras}/${nome}.md`, deRegraClaude(conteudo));
      } catch (erro) {
        return recusar(`Não foi importada: ${erroDaFonte(erro)}`);
      }
      relatorio.importados.push({ de: caminho, para: `${this.c.regras}/${nome}.md` });
      return this.substituicao(caminho, `.claude/rules/${nome}.md`);
    }

    if (caminho.startsWith('.claude/skills/')) {
      const pasta = caminho.split('/')[2]!;
      const origem = `.claude/skills/${pasta}`;
      const arquivos = await listarArquivos(this.raiz, origem);
      const skill = await lerTexto(this.raiz, `${origem}/SKILL.md`);
      const dados = separarFrontmatterSeguro(skill ?? '') ?? {};
      const base = nomeItem(typeof dados.name === 'string' ? dados.name : pasta);
      if (!base || skill === null) return recusar('Não foi importada: falta o SKILL.md ou o nome não serve.');
      const nome = base;
      if ((await listarArquivos(this.raiz, `${this.c.skills}/${nome}`)).length > 0) {
        throw new ConflictException({ mensagem: `Já existe a skill "${nome}" no Bayeux. Renomeie a pasta de fora ou apague a skill do Bayeux antes de assumir.` });
      }
      const gerados: string[] = [];
      const substituidos: string[] = [];
      // `Wave` → `wave` num disco sem diferença de caixa: é a mesma pasta; muda só a caixa do nome, nada sai.
      const destinoDaPasta = `.claude/skills/${nome}`;
      const mesmaPasta = mesmoArquivo(origem, destinoDaPasta, await identidade(this.raiz, origem), await identidade(this.raiz, destinoDaPasta));
      for (const arquivo of arquivos) {
        const rel = arquivo.slice(origem.length + 1);
        const destino = `${this.c.skills}/${nome}/${rel}`;
        if (!ehArquivoDeSkillFonte(destino, this.c.pasta)) continue;
        if (rel === 'SKILL.md') {
          const { corpo } = separarFrontmatterSeguroCompleto(skill);
          const descricao = typeof dados.description === 'string' && dados.description.trim() !== '' ? dados.description : `Skill importada de ${origem}.`;
          await gravar(this.raiz, destino, montarFrontmatter({ ...dados, name: nome, description: descricao }, corpo));
        } else {
          await gravar(this.raiz, destino, (await ler(this.raiz, arquivo)) ?? Buffer.alloc(0));
        }
        gerados.push(`.claude/skills/${nome}/${rel}`);
        if (!mesmaPasta) substituidos.push(arquivo);
      }
      relatorio.importados.push({ de: `${origem}/`, para: `${this.c.skills}/${nome}/` });
      return { gerados, substituidos, ...(mesmaPasta && origem !== destinoDaPasta ? { renomear: [[origem, destinoDaPasta]] as [string, string][] } : {}) };
    }

    return recusar('Esse arquivo não pode ser assumido pelo Bayeux.');
  }

  /**
   * O original de fora que o Bayeux passa a gerar como `gerado`: sai na geração, a não ser que seja o mesmo
   * arquivo (só a caixa muda, num disco sem diferença de caixa): aí só o nome muda de caixa.
   */
  private async substituicao(original: string, gerado: string): Promise<{ gerados: string[]; substituidos: string[]; renomear?: [string, string][] }> {
    if (original === gerado) return { gerados: [gerado], substituidos: [] };
    if (mesmoArquivo(original, gerado, await identidade(this.raiz, original), await identidade(this.raiz, gerado))) {
      return { gerados: [gerado], substituidos: [], renomear: [[original, gerado]] };
    }
    return { gerados: [gerado], substituidos: [original] };
  }

  /**
   * "Deixar o Bayeux cuidar deste arquivo": importa o arquivo de fora para a fonte, registra o caminho como
   * gerado (com o conteúdo de hoje, para a geração poder reescrevê-lo) e regenera. É a única forma de o
   * Bayeux passar a gerar por cima de algo que ele não criou.
   */
  async assumir(caminho: string): Promise<RelatorioGeracao> {
    return (await this.assumirInterno(caminho)).relatorio;
  }

  private async assumirInterno(caminho: string): Promise<{ relatorio: RelatorioGeracao; gerados: string[] }> {
    const classe = this.classificarOu404(caminho);
    if (classe.papel !== 'gerado') throw new BadRequestException({ mensagem: 'Só arquivos de fora do Bayeux podem ser assumidos.' });
    const registro = await this.lerRegistro();
    if (registro === null) throw new BadRequestException({ mensagem: 'Gere as instruções do projeto antes de assumir um arquivo.' });
    const conteudo = await lerTexto(this.raiz, caminho);
    const ehDeFora = caminho === 'CLAUDE.md' ? await this.claudeMdEmTrecho(registro) : (await this.deFora(caminho, registro)) !== null;
    if (conteudo === null || !ehDeFora) throw new BadRequestException({ mensagem: `${caminho} não é um arquivo de fora do Bayeux.` });

    const importacao = vazio();
    const { gerados, substituidos, renomear = [] } = await this.importarItem(caminho, conteudo, importacao);
    // Mesmo arquivo com outra caixa: troca só a caixa do nome (por um nome temporário, para valer em qualquer disco).
    for (const [de, para] of renomear) {
      const temporario = `${para}.bayeux-caixa-${process.pid}`;
      await rename(join(this.raiz, ...de.split('/')), join(this.raiz, ...temporario.split('/')));
      await rename(join(this.raiz, ...temporario.split('/')), join(this.raiz, ...para.split('/')));
    }
    for (const gerado of gerados) {
      const disco = await ler(this.raiz, gerado);
      // O que já está no disco e não é registrado é do usuário: vira nosso com o conteúdo de hoje.
      if (disco !== null && (gerado === 'CLAUDE.md' || !registro[gerado])) registro[gerado] = { hash: hashDe(disco) };
    }
    // O original que o Bayeux passa a gerar com outro nome sai na geração (é o consentimento da ação explícita).
    for (const original of substituidos) {
      const disco = await ler(this.raiz, original);
      if (disco !== null) registro[original] = { hash: hashDe(disco) };
    }
    await this.gravarRegistro(registro);
    const relatorio = await this.gerar();
    relatorio.importados.push(...importacao.importados);
    return { relatorio, gerados };
  }

  /** O que `assumir` faria, calculado pelo mesmo caminho de código numa cópia temporária (nada é gravado no projeto). */
  async previaAssumir(caminho: string): Promise<PreviaAssumir> {
    const atual = await lerTexto(this.raiz, caminho);
    if (atual === null) throw new BadRequestException({ mensagem: `${caminho} não é um arquivo de fora do Bayeux.` });
    const tmp = await mkdtemp(join(tmpdir(), 'bayeux-previa-'));
    try {
      const copiar = async (rel: string) => {
        try {
          await cp(join(this.raiz, rel), join(tmp, rel), { recursive: true });
        } catch (erro) {
          if ((erro as NodeJS.ErrnoException).code !== 'ENOENT') throw erro;
        }
      };
      const item = caminho.startsWith('.claude/skills/') ? caminho.split('/').slice(0, 3).join('/') : caminho;
      for (const rel of [
        'AGENTS.md', 'CLAUDE.md', '.claudeignore', '.claude/settings.json', item,
        this.c.registro, this.c.manifesto, this.c.projetoMd,
        this.c.agentes, this.c.skills, this.c.regras, `${this.c.pasta}/adaptadores`, this.c.memoria,
      ]) await copiar(rel);
      const { gerados } = await new GeradorInstrucoes(tmp, { ...this.dadosProjeto, raiz: tmp, pasta: join(tmp, this.c.pasta) }, this.dados).assumirInterno(caminho);
      const caminhoGerado = gerados.find((g) => g.endsWith('/SKILL.md')) ?? gerados[0] ?? caminho;
      return { caminho, atual, caminhoGerado, gerado: (await lerTexto(tmp, caminhoGerado)) ?? '' };
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }

  // ── operações ─────────────────────────────────────────────────────────────

  async gerar(opcoes: { sobrescrever?: string[] } = {}): Promise<RelatorioGeracao> {
    const relatorio = vazio();
    const sobrescrever = new Set(opcoes.sobrescrever ?? []);
    const registro = (await this.lerRegistro()) ?? {};
    const primeira = !(await ler(this.raiz, this.c.registro));

    await this.garantirFontes(primeira, relatorio, registro);
    const plano = await this.planejar();
    relatorio.erros.push(...plano.erros);
    const emTrecho = plano.claudeMdEmTrecho;

    for (const [caminho, conteudo] of plano.esperados) {
      const disco = await ler(this.raiz, caminho);
      const anterior = registro[caminho];
      if (iguais(disco, conteudo)) {
        // Arquivo de fora que por acaso é igual ao gerado continua de fora (só `assumir` o torna nosso).
        if (caminho === 'CLAUDE.md' || anterior !== undefined || (await this.deFora(caminho, registro)) === null) {
          registro[caminho] = this.entrada(caminho, conteudo, emTrecho);
        }
        continue;
      }
      // Arquivo de fora com o caminho de um gerado: nunca é sobrescrito (D-023); entra em `preservados` abaixo.
      if (caminho !== 'CLAUDE.md' && disco !== null && (await this.deFora(caminho, registro)) !== null) continue;
      const editadoAMao = disco !== null && anterior !== undefined && this.entrada(caminho, disco, emTrecho).hash !== anterior.hash;
      if (editadoAMao && !sobrescrever.has(caminho)) {
        relatorio.pulados.push(caminho);
        continue;
      }
      await gravar(this.raiz, caminho, conteudo);
      registro[caminho] = this.entrada(caminho, conteudo, emTrecho);
      (disco === null ? relatorio.criados : relatorio.atualizados).push(caminho);
    }

    // Gerados cuja fonte sumiu.
    for (const [caminho, { hash }] of Object.entries(registro)) {
      if (plano.esperados.has(caminho) || plano.bloqueados(caminho)) continue;
      const disco = await ler(this.raiz, caminho);
      if (disco !== null && hashDe(disco) !== hash && !sobrescrever.has(caminho)) {
        relatorio.pulados.push(caminho);
        continue;
      }
      if (disco !== null) {
        await apagar(this.raiz, caminho, caminho.startsWith('.claude/') ? '.claude' : '.');
        relatorio.removidos.push(caminho);
      }
      delete registro[caminho];
    }

    relatorio.preservados.push(...(await this.deForaNoDisco(registro)));
    await this.gravarRegistro(registro);
    return relatorio;
  }

  private estadoDoGerado(caminho: string, disco: Buffer | null, esperado: Buffer | null, anterior: string | undefined, emTrecho: boolean): EstadoArquivo {
    if (disco === null) return 'ausente';
    // No `CLAUDE.md` de fora só vale o trecho do Bayeux: o resto do arquivo é do usuário.
    const trecho = (b: Buffer) => Buffer.from(lerTrecho(b.toString('utf8'), ID_TRECHO_CLAUDE_MD) ?? '');
    const projetar = caminho === 'CLAUDE.md' && emTrecho ? trecho : (b: Buffer) => b;
    if (esperado !== null && projetar(disco).equals(projetar(esperado))) return 'ok';
    if (anterior !== undefined && hashDe(projetar(disco)) === anterior) return 'fonte-mudou';
    return 'editado-a-mao';
  }

  /** Liga ou desliga a geração no manifesto e regenera (desligar apaga os gerados que não foram editados à mão). */
  async mudarGerarArquivos(ligado: boolean): Promise<RelatorioGeracao> {
    let dados: Record<string, unknown>;
    try {
      dados = JSON.parse((await lerTexto(this.raiz, this.c.manifesto)) ?? '{}') as Record<string, unknown>;
      if (!dados || typeof dados !== 'object' || Array.isArray(dados)) throw new Error('não é objeto');
    } catch {
      throw new UnprocessableEntityException({ mensagem: `O ${this.c.manifesto} está inválido. Abra a pasta de novo para recriá-lo.` });
    }
    if (ligado) delete dados.gerarArquivos;
    else dados.gerarArquivos = false;
    await gravar(this.raiz, this.c.manifesto, `${JSON.stringify(dados, null, 2)}\n`);
    return this.gerar();
  }

  /** Prévia de desligar a geração: o que sai e o que fica por ter sido editado à mão. */
  async previaSemArquivos(): Promise<{ remover: string[]; manter: string[] }> {
    const registro = (await this.lerRegistro()) ?? {};
    const remover: string[] = [];
    const manter: string[] = [];
    for (const [caminho, { hash }] of Object.entries(registro).sort(([a], [b]) => a.localeCompare(b))) {
      if (caminho === 'CLAUDE.md') continue;
      const disco = await ler(this.raiz, caminho);
      if (disco === null) continue;
      (hashDe(disco) === hash ? remover : manter).push(caminho);
    }
    return { remover, manter };
  }

  /**
   * Agentes e skills do projeto como o Claude Code os veria, para passar às sessões do app quando
   * não há arquivos no projeto. Fontes com erro ficam de fora.
   */
  async artefatosDaSessao(): Promise<{ agentes: Record<string, AgenteDaSessao>; skills: Map<string, Buffer>; settings: Record<string, unknown> }> {
    const plano = await this.planejar(true);
    // As regras de segurança do settings.json (leitura negada aos ignorados, hook do grafo) valem também
    // sem o arquivo no projeto. Com os extras inválidos, ficam ao menos as regras do Bayeux.
    const settingsTexto =
      plano.esperados.get('.claude/settings.json')?.toString('utf8') ?? paraSettings(null, await lerTexto(this.raiz, this.c.extrasIgnore));
    const settings = JSON.parse(settingsTexto) as Record<string, unknown>;
    const agentes: Record<string, AgenteDaSessao> = {};
    const skills = new Map<string, Buffer>();
    for (const [caminho, conteudo] of plano.esperados) {
      if (caminho.startsWith('.claude/agents/')) {
        const { dados, corpo } = separarFrontmatter(conteudo.toString('utf8'));
        const nome = typeof dados?.name === 'string' ? dados.name : posix.basename(caminho, '.md');
        const tools = typeof dados?.tools === 'string' ? dados.tools.split(',').map((t) => t.trim()).filter(Boolean) : undefined;
        agentes[nome] = {
          description: typeof dados?.description === 'string' ? dados.description : nome,
          prompt: corpo.trim(),
          ...(tools?.length ? { tools } : {}),
          ...(typeof dados?.model === 'string' ? { model: dados.model } : {}),
        };
      } else if (caminho.startsWith('.claude/skills/')) {
        skills.set(caminho.slice('.claude/'.length), conteudo);
      }
    }
    return { agentes, skills, settings };
  }

  async listar(): Promise<ListaInstrucoes> {
    const registroLido = await this.lerRegistro();
    const gerado = registroLido !== null;
    const registro = registroLido ?? {};
    const plano = await this.planejar();
    const erroDe = new Map(plano.erros.map((e) => [e.caminho, e.mensagem]));
    const arquivos: ArquivoInstrucao[] = [];

    const fontes = new Set<string>(['AGENTS.md', this.c.projetoMd]);
    for (const pasta of [this.c.memoria, this.c.agentes, this.c.regras, `${this.c.extras}/agentes`]) {
      for (const a of await listarArquivos(this.raiz, pasta, 1)) fontes.add(a);
    }
    for (const nome of await listarPastas(this.raiz, this.c.skills)) fontes.add(`${this.c.skills}/${nome}/SKILL.md`);
    for (const a of [this.c.extrasClaudeMd, this.c.extrasSettings, this.c.extrasIgnore]) fontes.add(a);
    for (const caminho of [...fontes].sort()) {
      const classe = classificar(caminho, this.c.pasta);
      if (classe?.papel !== 'fonte') continue;
      const existe = (await ler(this.raiz, caminho)) !== null;
      if (!existe && !gerado) continue;
      if (!existe && classe.grupo !== 'projeto' && classe.grupo !== 'skills') continue;
      const erro = erroDe.get(caminho);
      arquivos.push({ caminho, ...classe, estado: existe ? 'ok' : 'ausente', ...(erro ? { erro } : {}) });
    }

    if (gerado) {
      const gerados = new Set<string>([...plano.esperados.keys(), ...Object.keys(registro)]);
      for (const a of await listarArquivos(this.raiz, '.claude/agents', 1)) gerados.add(a);
      for (const a of await listarArquivos(this.raiz, '.claude/skills')) gerados.add(a);
      for (const a of await listarArquivos(this.raiz, '.claude/rules', 1)) gerados.add(a);
      for (const caminho of [...gerados].sort()) {
        if (classificar(caminho, this.c.pasta)?.papel !== 'gerado') continue;
        const disco = await ler(this.raiz, caminho);
        const esperado = plano.esperados.get(caminho) ?? null;
        const deFora = caminho !== 'CLAUDE.md' && disco !== null && (await this.deFora(caminho, registro)) !== null;
        const emTrechoAqui = caminho === 'CLAUDE.md' && plano.claudeMdEmTrecho;
        const estado = deFora ? 'de-fora' : this.estadoDoGerado(caminho, disco, esperado, registro[caminho]?.hash, plano.claudeMdEmTrecho);
        if (disco === null && !plano.esperados.has(caminho)) continue;
        arquivos.push({ caminho, papel: 'gerado', grupo: 'gerados', estado, ...(emTrechoAqui ? { emTrecho: true as const } : {}) });
      }
    }
    return { gerado, gerarArquivos: await this.gerarArquivos(), arquivos };
  }

  private classificarOu404(caminho: string) {
    const classe = classificar(caminho, this.c.pasta);
    if (!classe) throw new BadRequestException({ mensagem: `${caminho} não é um arquivo de instruções do Bayeux.` });
    return classe;
  }

  async ler(caminho: string): Promise<ArquivoInstrucao & { conteudo: string | null }> {
    const classe = this.classificarOu404(caminho);
    const conteudo = await lerTexto(this.raiz, caminho);
    const item = (await this.listar()).arquivos.find((a) => a.caminho === caminho);
    if (conteudo === null && !item) throw new NotFoundException({ mensagem: `${caminho} não existe.` });
    return { caminho, ...classe, estado: item?.estado ?? (conteudo === null ? 'ausente' : 'ok'), ...(item?.emTrecho ? { emTrecho: true as const } : {}), ...(item?.erro ? { erro: item.erro } : {}), conteudo };
  }

  async comparar(caminho: string): Promise<Comparacao> {
    const classe = this.classificarOu404(caminho);
    if (classe.papel !== 'gerado') throw new BadRequestException({ mensagem: 'Só arquivos gerados têm comparação.' });
    const plano = await this.planejar();
    return {
      caminho,
      esperado: plano.esperados.get(caminho)?.toString('utf8') ?? null,
      atual: await lerTexto(this.raiz, caminho),
    };
  }

  /** Valida o conteúdo de uma fonte antes de gravar. */
  private validarFonte(caminho: string, conteudo: string): void {
    const classe = classificar(caminho, this.c.pasta)!;
    try {
      if (classe.grupo === 'agentes') lerAgenteNeutro(conteudo);
      else if (classe.grupo === 'skills') validarSkill(caminho.split('/')[2]!, conteudo);
      else if (classe.grupo === 'regras') lerRegra(conteudo);
      else if (caminho === this.c.extrasSettings) lerJsonObjeto(conteudo, 'O settings.json');
      else if (caminho.endsWith('.yaml')) lerExtrasAgente(conteudo);
    } catch (erro) {
      throw new UnprocessableEntityException({ mensagem: erroDaFonte(erro) });
    }
  }

  /** Grava uma fonte e, se o projeto já foi gerado, regenera os adaptadores. */
  async salvar(caminho: string, conteudo: string): Promise<RelatorioGeracao | null> {
    const classe = this.classificarOu404(caminho);
    if (classe.papel !== 'fonte') {
      throw new BadRequestException({ mensagem: `Arquivos gerados não são editados pelo Bayeux: edite a fonte em ${this.c.pasta}/ ou AGENTS.md.` });
    }
    this.validarFonte(caminho, conteudo);
    await gravar(this.raiz, caminho, conteudo);
    return (await this.lerRegistro()) === null ? null : this.gerar();
  }

  /** Leva a edição feita à mão num gerado para a fonte dele e regenera. */
  async trazerParaFonte(caminho: string): Promise<RelatorioGeracao> {
    const classe = this.classificarOu404(caminho);
    if (classe.papel !== 'gerado') throw new BadRequestException({ mensagem: 'Só arquivos gerados podem ser trazidos para a fonte.' });
    const atual = await ler(this.raiz, caminho);
    if (atual === null) throw new NotFoundException({ mensagem: `${caminho} não existe.` });
    const texto = atual.toString('utf8');

    try {
      if (caminho === 'CLAUDE.md') {
        // Com o trecho no registro, só ele vale: sem os marcadores não há nada a trazer (o resto é do usuário).
        const emTrecho = (await this.lerRegistro())?.['CLAUDE.md']?.trecho === true;
        const extra = deClaudeMd(lerTrecho(texto, ID_TRECHO_CLAUDE_MD) ?? (emTrecho ? '' : texto));
        await gravar(this.raiz, this.c.extrasClaudeMd, `${EXTRAS_CLAUDE_MD_INICIAL}${extra === '' ? '' : `\n${extra}\n`}`);
      } else if (caminho === '.claudeignore') {
        await gravar(this.raiz, this.c.extrasIgnore, `${EXTRAS_CLAUDEIGNORE_INICIAL}${deClaudeIgnore(texto)}`);
      } else if (caminho === '.claude/settings.json') {
        await gravar(this.raiz, this.c.extrasSettings, deSettings(texto, await lerTexto(this.raiz, this.c.extrasIgnore)));
      } else if (caminho.startsWith('.claude/agents/')) {
        const nome = posix.basename(caminho, '.md');
        if (!NOME_ITEM.test(nome)) throw new BadRequestException({ mensagem: 'Esse agente não tem fonte no Bayeux; gere de novo para importá-lo.' });
        const { neutro, extras } = deAgenteClaude(nome, texto);
        const anteriores = lerExtrasAgente(await lerTexto(this.raiz, this.c.extrasDoAgente(nome)));
        // `tools: null` só faz sentido quando o agente gerado não tinha `tools`.
        if (extras.tools === null && anteriores.tools !== null) delete extras.tools;
        await gravar(this.raiz, `${this.c.agentes}/${nome}.md`, neutro);
        const yaml = textoExtrasAgente(extras);
        if (yaml !== null) await gravar(this.raiz, this.c.extrasDoAgente(nome), yaml);
        else await apagar(this.raiz, this.c.extrasDoAgente(nome), this.c.extras);
      } else if (caminho.startsWith('.claude/rules/')) {
        const nome = posix.basename(caminho, '.md');
        if (!NOME_ITEM.test(nome)) throw new BadRequestException({ mensagem: 'Essa regra não tem fonte no Bayeux; gere de novo para importá-la.' });
        await gravar(this.raiz, `${this.c.regras}/${nome}.md`, deRegraClaude(texto));
      } else if (caminho.startsWith('.claude/skills/')) {
        const [, , nome, ...resto] = caminho.split('/');
        const destino = `${this.c.skills}/${nome}/${resto.join('/')}`;
        if (!ehArquivoDeSkillFonte(destino, this.c.pasta)) throw new BadRequestException({ mensagem: 'Essa skill não tem fonte no Bayeux.' });
        await gravar(this.raiz, destino, resto.join('/') === 'SKILL.md' ? deSkillClaude(texto) : atual);
      } else {
        throw new BadRequestException({ mensagem: 'Esse arquivo não tem fonte editável. Use "Descartar minha edição".' });
      }
    } catch (erro) {
      if (erro instanceof ErroFonte) throw new UnprocessableEntityException({ mensagem: erro.message });
      throw erro;
    }
    return this.gerar({ sobrescrever: [caminho] });
  }

  async lerFormulario(): Promise<FormularioProjeto> {
    return lerFormularioProjeto((await lerTexto(this.raiz, this.c.projetoMd)) ?? '');
  }

  async gravarFormulario(form: FormularioProjeto): Promise<FormularioProjeto> {
    const dados = await this.dados();
    const atual = (await lerTexto(this.raiz, this.c.projetoMd)) ?? projetoMdInicial(dados.nome, dados.stack);
    await gravar(this.raiz, this.c.projetoMd, gravarFormularioProjeto(atual, form));
    return this.lerFormulario();
  }
}

function separarFrontmatterSeguroCompleto(texto: string): { dados: Record<string, unknown> | null; corpo: string } {
  try {
    return separarFrontmatter(texto);
  } catch {
    return { dados: null, corpo: texto };
  }
}

function separarFrontmatterSeguro(texto: string): Record<string, unknown> | null {
  return separarFrontmatterSeguroCompleto(texto).dados;
}
