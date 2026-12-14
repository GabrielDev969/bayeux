import {
  ARQUIVO_GERADOS,
  ARQUIVO_MANIFESTO,
  ManifestoBayeux,
  NOME_ITEM,
  PASTA_BAYEUX,
  RegistroGerados,
  type ArquivoInstrucao,
  type Comparacao,
  type EstadoArquivo,
  type FormularioProjeto,
  type ListaInstrucoes,
  type RelatorioGeracao,
} from '@bayeux/core';
import { BadRequestException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { posix } from 'node:path';
import { apagar, gravar, ler, lerTexto, listarArquivos, listarPastas } from '../comum/arquivos';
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
import { ErroFonte, hashDe, montarFrontmatter, separarFrontmatter } from './texto';

export const CAMINHO_REGISTRO = `${PASTA_BAYEUX}/${ARQUIVO_GERADOS}`;
const AGENTES = '.bayeux/agentes';
const SKILLS = '.bayeux/skills';
const REGRAS = '.bayeux/regras';
const EXTRAS = '.bayeux/adaptadores/claude-code';
const EXTRAS_CLAUDE_MD = `${EXTRAS}/CLAUDE.md`;
const EXTRAS_SETTINGS = `${EXTRAS}/settings.json`;
const EXTRAS_IGNORE = `${EXTRAS}/claudeignore`;
const extrasDoAgente = (nome: string) => `${EXTRAS}/agentes/${nome}.yaml`;
const PROJETO_MD = '.bayeux/projeto.md';
const CAMINHO_MANIFESTO = `${PASTA_BAYEUX}/bayeux.json`;

/** Agente traduzido para a opção `agents` do Agent SDK (sessões do app sem arquivos no projeto). */
export interface AgenteDaSessao {
  description: string;
  prompt: string;
  tools?: string[];
  model?: string;
}

/** Marca deixada pelo Bayeux nos gerados: um gerado sem registro e com a marca é nosso, não de terceiros. */
const MARCA_BAYEUX = 'Gerado pelo Bayeux';

type Registro = Record<string, { hash: string }>;

interface Plano {
  esperados: Map<string, Buffer>;
  erros: { caminho: string; mensagem: string }[];
  /** Gerados cuja fonte está com erro: ficam como estão (nem gravados nem apagados). */
  bloqueados: (caminho: string) => boolean;
}

/** Nome válido de agente ou skill a partir de um nome qualquer (`Meu Agente.md` → `meu-agente`). */
function nomeItem(texto: string): string | null {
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

const iguais = (a: Buffer | null, b: Buffer | null) => (a === null || b === null ? a === b : a.equals(b));

function erroDaFonte(erro: unknown): string {
  if (erro instanceof ErroFonte) return erro.message;
  throw erro;
}

/**
 * Gera e mantém as instruções para IA de um projeto: a fonte única (`AGENTS.md` + `.bayeux/`)
 * e o adaptador do Claude Code. Só mexe nos caminhos da lista de `classificar`.
 */
export class GeradorInstrucoes {
  constructor(
    private readonly raiz: string,
    private readonly dados: () => Promise<DadosModelos>,
  ) {}

  // ── registro ──────────────────────────────────────────────────────────────

  private async lerRegistro(): Promise<Registro | null> {
    const texto = await lerTexto(this.raiz, CAMINHO_REGISTRO);
    if (texto === null) return null;
    try {
      // O registro vem do repositório: só valem caminhos de arquivos gerados (nada fora da lista nem fora do projeto).
      const arquivos = RegistroGerados.parse(JSON.parse(texto)).arquivos;
      return Object.fromEntries(Object.entries(arquivos).filter(([caminho]) => classificar(caminho)?.papel === 'gerado'));
    } catch {
      return {};
    }
  }

  private async gravarRegistro(registro: Registro): Promise<void> {
    const ordenado = Object.fromEntries(Object.entries(registro).sort(([a], [b]) => a.localeCompare(b)));
    await gravar(this.raiz, CAMINHO_REGISTRO, `${JSON.stringify({ versao: 1, arquivos: ordenado }, null, 2)}\n`);
  }

  // ── plano: o que cada gerado deveria conter ───────────────────────────────

  /** Opção do manifesto: ausente ou inválido vale `true` (gerar). */
  /** `true` depois do primeiro "Gerar" (existe `.bayeux/gerados.json`). */
  async foiGerado(): Promise<boolean> {
    return (await ler(this.raiz, CAMINHO_REGISTRO)) !== null;
  }

  async gerarArquivos(): Promise<boolean> {
    try {
      const dados = JSON.parse((await lerTexto(this.raiz, CAMINHO_MANIFESTO)) ?? '{}') as { gerarArquivos?: unknown };
      return dados.gerarArquivos !== false;
    } catch {
      return true;
    }
  }

  /** Opção do manifesto: `filtrarSaidas: false` desliga o hook que encurta saídas longas (v0.6). */
  async filtrarSaidas(): Promise<boolean> {
    try {
      const dados = JSON.parse((await lerTexto(this.raiz, CAMINHO_MANIFESTO)) ?? '{}') as { filtrarSaidas?: unknown };
      return dados.filtrarSaidas !== false;
    } catch {
      return true;
    }
  }

  /** Regras da fonte com os caminhos que cobrem (as inválidas ficam de fora), para o AGENTS.md. */
  private async regrasDaFonte(): Promise<{ nome: string; caminhos: string[] }[]> {
    const regras: { nome: string; caminhos: string[] }[] = [];
    for (const fonte of await listarArquivos(this.raiz, REGRAS, 1)) {
      if (classificar(fonte)?.grupo !== 'regras') continue;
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

    const extrasClaude = await lerTexto(this.raiz, EXTRAS_CLAUDE_MD);
    const extrasIgnore = await lerTexto(this.raiz, EXTRAS_IGNORE);
    esperados.set('CLAUDE.md', texto(paraClaudeMd(extrasClaude ?? '')));
    esperados.set('.claudeignore', texto(paraClaudeIgnore(extrasIgnore)));
    const filtrarSaidas = await this.filtrarSaidas();
    try {
      esperados.set('.claude/settings.json', texto(paraSettings(await lerTexto(this.raiz, EXTRAS_SETTINGS), extrasIgnore, { filtrarSaidas })));
    } catch (erro) {
      bloquear('.claude/settings.json', EXTRAS_SETTINGS, erro);
    }
    esperados.set(SCRIPT_HOOK, texto(SCRIPT_HOOK_CONTEUDO));
    if (filtrarSaidas) esperados.set(SCRIPT_FILTRO, texto(SCRIPT_FILTRO_CONTEUDO));

    for (const fonte of await listarArquivos(this.raiz, REGRAS, 1)) {
      if (classificar(fonte)?.grupo !== 'regras') continue;
      const nome = posix.basename(fonte, '.md');
      const destino = `.claude/rules/${nome}.md`;
      try {
        esperados.set(destino, texto(paraRegraClaude(nome, (await lerTexto(this.raiz, fonte)) ?? '')));
      } catch (erro) {
        bloquear(destino, fonte, erro);
      }
    }

    for (const fonte of await listarArquivos(this.raiz, AGENTES, 1)) {
      if (classificar(fonte)?.grupo !== 'agentes') continue;
      const nome = posix.basename(fonte, '.md');
      const destino = `.claude/agents/${nome}.md`;
      try {
        const extras = lerExtrasAgente(await lerTexto(this.raiz, extrasDoAgente(nome)));
        esperados.set(destino, texto(paraAgenteClaude(nome, (await lerTexto(this.raiz, fonte)) ?? '', extras)));
      } catch (erro) {
        bloquear(destino, fonte, erro);
      }
    }

    for (const nome of await listarPastas(this.raiz, SKILLS)) {
      if (!NOME_ITEM.test(nome)) continue;
      const pasta = `${SKILLS}/${nome}`;
      const destino = `.claude/skills/${nome}`;
      const arquivos = (await listarArquivos(this.raiz, pasta)).filter(ehArquivoDeSkillFonte);
      try {
        const skill = await lerTexto(this.raiz, `${pasta}/SKILL.md`);
        if (skill === null) throw new ErroFonte('Falta o SKILL.md da skill.');
        const gerados = new Map<string, Buffer>();
        for (const arquivo of arquivos) {
          const rel = arquivo.slice(pasta.length + 1);
          gerados.set(
            `${destino}/${rel}`,
            rel === 'SKILL.md' ? texto(paraSkillClaude(nome, skill)) : ((await ler(this.raiz, arquivo)) ?? Buffer.alloc(0)),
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
    const texto = await lerTexto(this.raiz, `${PASTA_BAYEUX}/${ARQUIVO_MANIFESTO}`);
    if (texto === null) return [];
    try {
      const m = ManifestoBayeux.safeParse(JSON.parse(texto));
      return m.success ? m.data.biblioteca.docs : [];
    } catch {
      return [];
    }
  }

  /** Cria as fontes que faltam e atualiza os trechos mantidos pelo Bayeux. */
  private async garantirFontes(primeira: boolean, relatorio: RelatorioGeracao): Promise<void> {
    if (primeira) {
      // Só na primeira geração: um agente ou skill apagado depois não volta.
      for (const [nome, conteudo] of Object.entries(AGENTES_INICIAIS)) await this.criarSeFaltar(`${AGENTES}/${nome}.md`, conteudo, relatorio);
      for (const [nome, conteudo] of Object.entries(SKILLS_INICIAIS)) await this.criarSeFaltar(`${SKILLS}/${nome}/SKILL.md`, conteudo, relatorio);
    }
    const dados = await this.dados();
    const itens = {
      agentes: (await listarArquivos(this.raiz, AGENTES, 1)).filter((a) => classificar(a)?.grupo === 'agentes').map((a) => posix.basename(a, '.md')),
      skills: (await listarPastas(this.raiz, SKILLS)).filter((n) => NOME_ITEM.test(n)),
      regras: await this.regrasDaFonte(),
      docs: await this.docsDoManifesto(),
    };
    const agents = await lerTexto(this.raiz, 'AGENTS.md');
    await this.gravarSeMudou('AGENTS.md', agents === null ? agentsMdInicial(dados, itens) : atualizarAgentsMd(agents, dados, itens), relatorio);
    const projeto = await lerTexto(this.raiz, PROJETO_MD);
    await this.gravarSeMudou(
      PROJETO_MD,
      projeto === null ? projetoMdInicial(dados.nome, dados.stack) : atualizarStackProjetoMd(projeto, dados.stack),
      relatorio,
    );
    for (const arquivo of Object.keys(MEMORIAS)) {
      await this.criarSeFaltar(`.bayeux/memoria/${arquivo}`, memoriaInicial(arquivo), relatorio);
    }
    await this.criarSeFaltar(EXTRAS_CLAUDE_MD, EXTRAS_CLAUDE_MD_INICIAL, relatorio);
    await this.criarSeFaltar(EXTRAS_SETTINGS, EXTRAS_SETTINGS_INICIAL, relatorio);
    await this.criarSeFaltar(EXTRAS_IGNORE, EXTRAS_CLAUDEIGNORE_INICIAL, relatorio);
  }

  // ── importação de arquivos de fora do Bayeux ──────────────────────────────

  /** Gerado no disco sem registro e sem a marca do Bayeux: veio de fora. */
  private async deFora(caminho: string, registro: Registro): Promise<string | null> {
    if (registro[caminho]) return null;
    const conteudo = await lerTexto(this.raiz, caminho);
    if (conteudo === null || conteudo.includes(MARCA_BAYEUX) || conteudo.includes(SCRIPT_HOOK)) return null;
    return conteudo;
  }

  private async acrescentar(caminho: string, inicial: string, extra: string): Promise<void> {
    const atual = (await lerTexto(this.raiz, caminho)) ?? inicial;
    await gravar(this.raiz, caminho, `${atual.replace(/\s*$/, '')}\n\n${extra.trim()}\n`);
  }

  /** Traz para a fonte o que já existia no formato do Claude Code (CLAUDE.md, .claude/...) e não foi feito pelo Bayeux. */
  private async importar(registro: Registro, relatorio: RelatorioGeracao, preservar: Set<string>): Promise<void> {
    const claudeMd = await this.deFora('CLAUDE.md', registro);
    if (claudeMd !== null) {
      const extra = deClaudeMd(claudeMd);
      if (extra !== '') await this.acrescentar(EXTRAS_CLAUDE_MD, EXTRAS_CLAUDE_MD_INICIAL, extra);
      relatorio.importados.push({ de: 'CLAUDE.md', para: EXTRAS_CLAUDE_MD });
    }

    const ignore = await this.deFora('.claudeignore', registro);
    if (ignore !== null) {
      const extra = deClaudeIgnore(ignore);
      const existentes = linhasIgnore(await lerTexto(this.raiz, EXTRAS_IGNORE));
      const novas = linhasIgnore(extra).filter((l) => !existentes.includes(l));
      if (novas.length > 0) await this.acrescentar(EXTRAS_IGNORE, EXTRAS_CLAUDEIGNORE_INICIAL, novas.join('\n'));
      relatorio.importados.push({ de: '.claudeignore', para: EXTRAS_IGNORE });
    }

    const settings = await this.deFora('.claude/settings.json', registro);
    if (settings !== null) {
      try {
        const extra = lerJsonObjeto(deSettings(settings, await lerTexto(this.raiz, EXTRAS_IGNORE)), 'O .claude/settings.json');
        const atual = lerJsonObjeto(await lerTexto(this.raiz, EXTRAS_SETTINGS), 'O settings.json dos extras');
        await gravar(this.raiz, EXTRAS_SETTINGS, `${JSON.stringify(mesclar(atual, extra), null, 2)}\n`);
        relatorio.importados.push({ de: '.claude/settings.json', para: EXTRAS_SETTINGS });
      } catch (erro) {
        relatorio.erros.push({ caminho: '.claude/settings.json', mensagem: `Não foi importado: ${erroDaFonte(erro)}` });
        preservar.add('.claude/settings.json');
      }
    }

    for (const arquivo of await listarArquivos(this.raiz, '.claude/agents', 1)) {
      if (!arquivo.endsWith('.md')) continue;
      const conteudo = await this.deFora(arquivo, registro);
      if (conteudo === null) continue;
      const base = nomeItem(posix.basename(arquivo));
      if (!base) {
        relatorio.erros.push({ caminho: arquivo, mensagem: 'Não foi importado: o nome do arquivo não serve como nome de agente.' });
        preservar.add(arquivo);
        continue;
      }
      let nome = base;
      for (let i = 2; (await ler(this.raiz, `${AGENTES}/${nome}.md`)) !== null; i++) nome = `${base}-${i}`;
      // O nome original (ex.: `Explore`) fica nos extras quando o tradutor não chegaria nele.
      const { neutro, extras } = deAgenteClaude(nome, conteudo);
      await gravar(this.raiz, `${AGENTES}/${nome}.md`, neutro);
      const yaml = textoExtrasAgente(extras);
      if (yaml !== null) await gravar(this.raiz, extrasDoAgente(nome), yaml);
      if (arquivo !== `.claude/agents/${nome}.md`) await apagar(this.raiz, arquivo, '.claude');
      relatorio.importados.push({ de: arquivo, para: `${AGENTES}/${nome}.md` });
    }

    for (const arquivo of await listarArquivos(this.raiz, '.claude/rules', 1)) {
      if (!arquivo.endsWith('.md')) continue;
      const conteudo = await this.deFora(arquivo, registro);
      if (conteudo === null) continue;
      const base = nomeItem(posix.basename(arquivo));
      if (!base) {
        relatorio.erros.push({ caminho: arquivo, mensagem: 'Não foi importada: o nome do arquivo não serve como nome de regra.' });
        preservar.add(arquivo);
        continue;
      }
      let nome = base;
      for (let i = 2; (await ler(this.raiz, `${REGRAS}/${nome}.md`)) !== null; i++) nome = `${base}-${i}`;
      try {
        await gravar(this.raiz, `${REGRAS}/${nome}.md`, deRegraClaude(conteudo));
      } catch (erro) {
        relatorio.erros.push({ caminho: arquivo, mensagem: `Não foi importada: ${erroDaFonte(erro)}` });
        preservar.add(arquivo);
        continue;
      }
      if (arquivo !== `.claude/rules/${nome}.md`) await apagar(this.raiz, arquivo, '.claude');
      relatorio.importados.push({ de: arquivo, para: `${REGRAS}/${nome}.md` });
    }

    for (const pasta of await listarPastas(this.raiz, '.claude/skills')) {
      const origem = `.claude/skills/${pasta}`;
      const arquivos = await listarArquivos(this.raiz, origem);
      const skill = await lerTexto(this.raiz, `${origem}/SKILL.md`);
      if (arquivos.length === 0 || arquivos.every((a) => registro[a]) || skill?.includes(MARCA_BAYEUX)) continue;
      const dados = separarFrontmatterSeguro(skill ?? '') ?? {};
      const base = nomeItem(typeof dados.name === 'string' ? dados.name : pasta);
      if (!base || skill === null) {
        relatorio.erros.push({ caminho: origem, mensagem: 'Não foi importada: falta o SKILL.md ou o nome não serve.' });
        continue;
      }
      let nome = base;
      for (let i = 2; (await listarArquivos(this.raiz, `${SKILLS}/${nome}`)).length > 0; i++) nome = `${base}-${i}`;
      for (const arquivo of arquivos) {
        const rel = arquivo.slice(origem.length + 1);
        const destino = `${SKILLS}/${nome}/${rel}`;
        if (!ehArquivoDeSkillFonte(destino)) continue;
        if (rel === 'SKILL.md') {
          const { corpo } = separarFrontmatterSeguroCompleto(skill);
          const descricao = typeof dados.description === 'string' && dados.description.trim() !== '' ? dados.description : `Skill importada de ${origem}.`;
          await gravar(this.raiz, destino, montarFrontmatter({ ...dados, name: nome, description: descricao }, corpo));
        } else {
          await gravar(this.raiz, destino, (await ler(this.raiz, arquivo)) ?? Buffer.alloc(0));
        }
        if (pasta !== nome) await apagar(this.raiz, arquivo, '.claude');
      }
      relatorio.importados.push({ de: `${origem}/`, para: `${SKILLS}/${nome}/` });
    }
  }

  // ── operações ─────────────────────────────────────────────────────────────

  async gerar(opcoes: { sobrescrever?: string[] } = {}): Promise<RelatorioGeracao> {
    const relatorio: RelatorioGeracao = { criados: [], atualizados: [], removidos: [], importados: [], pulados: [], erros: [] };
    const sobrescrever = new Set(opcoes.sobrescrever ?? []);
    const registro = (await this.lerRegistro()) ?? {};
    const primeira = !(await ler(this.raiz, CAMINHO_REGISTRO));

    const preservar = new Set<string>();
    await this.importar(registro, relatorio, preservar);
    await this.garantirFontes(primeira, relatorio);
    const plano = await this.planejar();
    relatorio.erros.push(...plano.erros);

    for (const [caminho, conteudo] of plano.esperados) {
      const disco = await ler(this.raiz, caminho);
      const anterior = registro[caminho];
      if (iguais(disco, conteudo)) {
        registro[caminho] = { hash: hashDe(conteudo) };
        continue;
      }
      const editadoAMao = disco !== null && anterior !== undefined && hashDe(disco) !== anterior.hash;
      if ((editadoAMao && !sobrescrever.has(caminho)) || preservar.has(caminho)) {
        relatorio.pulados.push(caminho);
        continue;
      }
      await gravar(this.raiz, caminho, conteudo);
      registro[caminho] = { hash: hashDe(conteudo) };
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

    await this.gravarRegistro(registro);
    return relatorio;
  }

  private estadoDoGerado(disco: Buffer | null, esperado: Buffer | null, anterior: string | undefined): EstadoArquivo {
    if (disco === null) return 'ausente';
    if (esperado !== null && disco.equals(esperado)) return 'ok';
    if (anterior !== undefined && hashDe(disco) === anterior) return 'fonte-mudou';
    return 'editado-a-mao';
  }

  /** Liga ou desliga a geração no manifesto e regenera (desligar apaga os gerados que não foram editados à mão). */
  async mudarGerarArquivos(ligado: boolean): Promise<RelatorioGeracao> {
    let dados: Record<string, unknown>;
    try {
      dados = JSON.parse((await lerTexto(this.raiz, CAMINHO_MANIFESTO)) ?? '{}') as Record<string, unknown>;
      if (!dados || typeof dados !== 'object' || Array.isArray(dados)) throw new Error('não é objeto');
    } catch {
      throw new UnprocessableEntityException({ mensagem: 'O .bayeux/bayeux.json está inválido. Abra a pasta de novo para recriá-lo.' });
    }
    if (ligado) delete dados.gerarArquivos;
    else dados.gerarArquivos = false;
    await gravar(this.raiz, CAMINHO_MANIFESTO, `${JSON.stringify(dados, null, 2)}\n`);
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
      plano.esperados.get('.claude/settings.json')?.toString('utf8') ?? paraSettings(null, await lerTexto(this.raiz, EXTRAS_IGNORE));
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

    const fontes = new Set<string>(['AGENTS.md', PROJETO_MD]);
    for (const pasta of ['.bayeux/memoria', AGENTES, REGRAS, `${EXTRAS}/agentes`]) {
      for (const a of await listarArquivos(this.raiz, pasta, 1)) fontes.add(a);
    }
    for (const nome of await listarPastas(this.raiz, SKILLS)) fontes.add(`${SKILLS}/${nome}/SKILL.md`);
    for (const a of [EXTRAS_CLAUDE_MD, EXTRAS_SETTINGS, EXTRAS_IGNORE]) fontes.add(a);
    for (const caminho of [...fontes].sort()) {
      const classe = classificar(caminho);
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
        if (classificar(caminho)?.papel !== 'gerado') continue;
        const disco = await ler(this.raiz, caminho);
        const estado = this.estadoDoGerado(disco, plano.esperados.get(caminho) ?? null, registro[caminho]?.hash);
        if (disco === null && !plano.esperados.has(caminho)) continue;
        arquivos.push({ caminho, papel: 'gerado', grupo: 'gerados', estado });
      }
    }
    return { gerado, gerarArquivos: await this.gerarArquivos(), arquivos };
  }

  private classificarOu404(caminho: string) {
    const classe = classificar(caminho);
    if (!classe) throw new BadRequestException({ mensagem: `${caminho} não é um arquivo de instruções do Bayeux.` });
    return classe;
  }

  async ler(caminho: string): Promise<ArquivoInstrucao & { conteudo: string | null }> {
    const classe = this.classificarOu404(caminho);
    const conteudo = await lerTexto(this.raiz, caminho);
    const item = (await this.listar()).arquivos.find((a) => a.caminho === caminho);
    if (conteudo === null && !item) throw new NotFoundException({ mensagem: `${caminho} não existe.` });
    return { caminho, ...classe, estado: item?.estado ?? (conteudo === null ? 'ausente' : 'ok'), ...(item?.erro ? { erro: item.erro } : {}), conteudo };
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
    const classe = classificar(caminho)!;
    try {
      if (classe.grupo === 'agentes') lerAgenteNeutro(conteudo);
      else if (classe.grupo === 'skills') validarSkill(caminho.split('/')[2]!, conteudo);
      else if (classe.grupo === 'regras') lerRegra(conteudo);
      else if (caminho === EXTRAS_SETTINGS) lerJsonObjeto(conteudo, 'O settings.json');
      else if (caminho.endsWith('.yaml')) lerExtrasAgente(conteudo);
    } catch (erro) {
      throw new UnprocessableEntityException({ mensagem: erroDaFonte(erro) });
    }
  }

  /** Grava uma fonte e, se o projeto já foi gerado, regenera os adaptadores. */
  async salvar(caminho: string, conteudo: string): Promise<RelatorioGeracao | null> {
    const classe = this.classificarOu404(caminho);
    if (classe.papel !== 'fonte') {
      throw new BadRequestException({ mensagem: 'Arquivos gerados não são editados pelo Bayeux: edite a fonte em .bayeux/ ou AGENTS.md.' });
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
        const extra = deClaudeMd(texto);
        await gravar(this.raiz, EXTRAS_CLAUDE_MD, `${EXTRAS_CLAUDE_MD_INICIAL}${extra === '' ? '' : `\n${extra}\n`}`);
      } else if (caminho === '.claudeignore') {
        await gravar(this.raiz, EXTRAS_IGNORE, `${EXTRAS_CLAUDEIGNORE_INICIAL}${deClaudeIgnore(texto)}`);
      } else if (caminho === '.claude/settings.json') {
        await gravar(this.raiz, EXTRAS_SETTINGS, deSettings(texto, await lerTexto(this.raiz, EXTRAS_IGNORE)));
      } else if (caminho.startsWith('.claude/agents/')) {
        const nome = posix.basename(caminho, '.md');
        if (!NOME_ITEM.test(nome)) throw new BadRequestException({ mensagem: 'Esse agente não tem fonte no Bayeux; gere de novo para importá-lo.' });
        const { neutro, extras } = deAgenteClaude(nome, texto);
        const anteriores = lerExtrasAgente(await lerTexto(this.raiz, extrasDoAgente(nome)));
        // `tools: null` só faz sentido quando o agente gerado não tinha `tools`.
        if (extras.tools === null && anteriores.tools !== null) delete extras.tools;
        await gravar(this.raiz, `${AGENTES}/${nome}.md`, neutro);
        const yaml = textoExtrasAgente(extras);
        if (yaml !== null) await gravar(this.raiz, extrasDoAgente(nome), yaml);
        else await apagar(this.raiz, extrasDoAgente(nome), EXTRAS);
      } else if (caminho.startsWith('.claude/rules/')) {
        const nome = posix.basename(caminho, '.md');
        if (!NOME_ITEM.test(nome)) throw new BadRequestException({ mensagem: 'Essa regra não tem fonte no Bayeux; gere de novo para importá-la.' });
        await gravar(this.raiz, `${REGRAS}/${nome}.md`, deRegraClaude(texto));
      } else if (caminho.startsWith('.claude/skills/')) {
        const [, , nome, ...resto] = caminho.split('/');
        const destino = `${SKILLS}/${nome}/${resto.join('/')}`;
        if (!ehArquivoDeSkillFonte(destino)) throw new BadRequestException({ mensagem: 'Essa skill não tem fonte no Bayeux.' });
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
    return lerFormularioProjeto((await lerTexto(this.raiz, PROJETO_MD)) ?? '');
  }

  async gravarFormulario(form: FormularioProjeto): Promise<FormularioProjeto> {
    const dados = await this.dados();
    const atual = (await lerTexto(this.raiz, PROJETO_MD)) ?? projetoMdInicial(dados.nome, dados.stack);
    await gravar(this.raiz, PROJETO_MD, gravarFormularioProjeto(atual, form));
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
