import {
  ArquivoItem,
  MetadadosItem,
  type AnalisarImportacao,
  type AnaliseImportacao,
  type AplicarImportacao,
  type ItemImportacao,
  type OrigensImportacao,
  type RelatorioGeracao,
  type ResultadoImportacao,
  type ResultadoTirarGlobais,
  type TipoItem,
  type TirarGlobais,
} from '@bayeux/core';
import { verificarInjecao } from '@bayeux/docs';
import { pastaDoItem } from '@bayeux/library';
import type { AIProvider, UsoModelo } from '@bayeux/providers';
import { BadRequestException, ConflictException, HttpException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { lstat, mkdir, readdir, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { PROVEDOR } from '../agentes/provedor';
import { trechosQueConflitam } from '../processo/conflitos';
import { BANCO, type Banco } from '../banco/banco';
import { BibliotecaService } from '../biblioteca/biblioteca.service';
import { gravar, ler, lerTexto } from '../comum/arquivos';
import { dadosDe, projetoQueGrava, type LinhaProjeto } from '../comum/projeto';
import { OPCOES_DAEMON, type OpcoesDaemon } from '../config';
import { ContasService } from '../contas/contas.service';
import { ehArquivoDeSkillFonte } from '../instrucoes/classificacao';
import { deAgenteClaude, deClaudeMd, ID_TRECHO_CLAUDE_MD, textoExtrasAgente } from '../instrucoes/claude-code';
import { InstrucoesService } from '../instrucoes/instrucoes.service';
import { EXTRAS_CLAUDE_MD_INICIAL } from '../instrucoes/modelos';
import { montarFrontmatter, removerTrecho, separarFrontmatter } from '../instrucoes/texto';
import { UsoService } from '../uso/uso.service';
import { WorkspacesService } from '../workspaces/workspaces.service';
import { MODELO_IMPORTACAO, sugerirDestinos } from './sugestao';
import { apontar, corretorDeCaminhos, ErroOrigem, pastaClaude, varrerOrigem, type ItemBruto } from './varredura';

/** A biblioteca aceita até 50 arquivos por item (`CriarItem`). */
const MAX_ARQUIVOS_BIBLIOTECA = 50;

async function realOuNull(caminho: string): Promise<string | null> {
  try {
    return await realpath(caminho);
  } catch {
    return null;
  }
}

/**
 * Item de primeiro nível de `<claude>/skills` (pasta) ou `<claude>/agents` (arquivo), sem `..`. O item pode ser
 * um link (skill ligada a um repositório de dotfiles): aí vem com `link` (o caminho real do alvo), e quem o move
 * leva só o link, nunca o alvo. `null` para qualquer outro caminho.
 */
async function itemGlobal(claude: string, caminho: string): Promise<{ caminho: string; pasta: 'skills' | 'agents'; link?: string } | null> {
  if (!isAbsolute(caminho)) return null;
  const absoluto = resolve(caminho);
  const nome = basename(absoluto);
  if (!nome || nome === '.' || nome === '..') return null;
  const pai = await realOuNull(dirname(absoluto));
  if (!pai) return null;
  for (const pasta of ['skills', 'agents'] as const) {
    const permitida = await realOuNull(join(claude, pasta));
    if (!permitida || pai !== permitida) continue;
    const lexico = join(pai, nome);
    const real = await realOuNull(lexico);
    if (!real) return null;
    const ehLink = (await lstat(lexico).catch(() => null))?.isSymbolicLink() ?? false;
    if (!ehLink && dirname(real) !== permitida) return null;
    const info = await stat(real).catch(() => null);
    if (!info || (pasta === 'skills' ? !info.isDirectory() : !info.isFile())) return null;
    return { caminho: lexico, pasta, ...(ehLink ? { link: real } : {}) };
  }
  return null;
}

/** `SKILL.md` com `name` igual ao nome do item e `description` (o que a fonte e a biblioteca exigem). */
function skillNormalizada(nome: string, conteudo: string): string {
  let dados: Record<string, unknown> = {};
  let corpo = conteudo;
  try {
    const separado = separarFrontmatter(conteudo);
    dados = separado.dados ?? {};
    corpo = separado.corpo;
  } catch {
    // Cabeçalho YAML inválido: o texto inteiro vira o corpo.
  }
  const descricao =
    typeof dados.description === 'string' && dados.description.trim() !== '' ? dados.description.trim().slice(0, 1024) : `Skill importada (${nome}).`;
  return montarFrontmatter({ ...dados, name: nome, description: descricao }, corpo.startsWith('\n') ? corpo : `\n${corpo}`);
}

function descricaoDe(conteudo: string): string {
  try {
    const d = separarFrontmatter(conteudo).dados?.description;
    return typeof d === 'string' ? d.replace(/\s+/g, ' ').trim().slice(0, 1024) : '';
  } catch {
    return '';
  }
}

/** Texto seguro dentro de um comentário HTML. */
const paraComentario = (texto: string) => texto.replace(/--+/g, '-').replace(/[<>]/g, '');

interface Analise {
  itens: Map<string, ItemBruto>;
}

/**
 * Importar skills, agentes e regras de uma pasta (v0.12): analisa a origem (só leitura), pede à IA uma
 * sugestão de destino e copia o que o usuário confirmou para as fontes do workspace (gerando na raiz) ou para
 * a biblioteca global. Nada roda e nada é apagado na origem; a cópia global só sai por `tirarGlobais`, que a
 * move para a lixeira do Bayeux (D-023).
 */
@Injectable()
export class ImportacaoService {
  /** Última análise de cada projeto: o `aplicar` grava exatamente o que o usuário viu. */
  private readonly analises = new Map<string, Analise>();

  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    @Inject(OPCOES_DAEMON) private readonly opcoes: OpcoesDaemon,
    @Inject(PROVEDOR) private readonly provedor: AIProvider,
    private readonly contas: ContasService,
    private readonly uso: UsoService,
    private readonly instrucoes: InstrucoesService,
    private readonly biblioteca: BibliotecaService,
    private readonly workspaces: WorkspacesService,
  ) {}

  /** `~/.claude/skills` e `~/.claude/agents` em caminho absoluto (a tela sugere; a análise só aceita absoluto). */
  async origens(): Promise<OrigensImportacao> {
    const claude = pastaClaude();
    const origens = [
      { caminho: join(claude, 'skills'), rotulo: '~/.claude/skills' },
      { caminho: join(claude, 'agents'), rotulo: '~/.claude/agents' },
    ];
    return {
      origens: await Promise.all(origens.map(async (o) => ({ ...o, existe: await stat(o.caminho).then((s) => s.isDirectory(), () => false) }))),
    };
  }

  async analisar(corpo: AnalisarImportacao): Promise<AnaliseImportacao> {
    const linha = projetoQueGrava(this.banco, corpo.projetoId);
    for (const origem of corpo.origens) {
      if (!isAbsolute(origem)) throw new BadRequestException({ mensagem: `Use um caminho absoluto: ${origem}` });
    }
    const brutos = new Map<string, ItemBruto>();
    const avisos: string[] = [];
    for (const origem of corpo.origens) {
      let achados: ItemBruto[];
      try {
        achados = await varrerOrigem(origem, avisos);
      } catch (erro) {
        if (erro instanceof ErroOrigem) throw new BadRequestException({ mensagem: erro.message });
        throw erro;
      }
      if (!achados.length) avisos.push(`Nada para importar em ${origem}.`);
      for (const item of achados) brutos.set(item.id, item);
    }

    const lista = [...brutos.values()];
    const sugestoes = await this.sugerir(linha, lista);
    const dados = dadosDe(this.banco, linha);
    const itens: ItemImportacao[] = [];
    for (const item of lista) {
      const { caminhosFixos, criaBranchOuWorktree } = apontar(item);
      const sugestao = sugestoes.get(item.id)!;
      itens.push({
        id: item.id,
        tipo: item.tipo,
        nome: item.nome,
        origem: item.origem,
        arquivos: item.arquivos.map((a) => a.caminho),
        sugestao: sugestao.sugestao,
        motivo: sugestao.motivo,
        caminhosFixos,
        criaBranchOuWorktree,
        conflitos: item.arquivos.flatMap((a) => trechosQueConflitam(a.conteudo).map((t) => ({ ...t, arquivo: a.caminho }))).slice(0, 100),
        achadosInjecao: verificarInjecao(item.arquivos.map((a) => ({ caminho: a.caminho, conteudo: a.conteudo }))),
        jaExiste: await this.jaExiste(linha.caminho, dados.relativa, item),
        pulados: item.pulados,
      });
    }
    this.analises.set(linha.id, { itens: brutos });
    return { itens, avisos };
  }

  async aplicar(corpo: AplicarImportacao): Promise<ResultadoImportacao> {
    const linha = projetoQueGrava(this.banco, corpo.projetoId);
    const analise = this.analises.get(linha.id);
    if (!analise) throw new BadRequestException({ mensagem: 'Analise a pasta antes de importar.' });

    // Achados do filtro de injeção só entram com a confirmação do usuário, item a item (antes de gravar qualquer coisa).
    const confirmados = new Set(corpo.confirmarAchados);
    const suspeitos = corpo.itens.flatMap((pedido) => {
      const item = analise.itens.get(pedido.id);
      if (!item || confirmados.has(item.id)) return [];
      return verificarInjecao(item.arquivos.map((a) => ({ caminho: a.caminho, conteudo: a.conteudo }))).length ? [item] : [];
    });
    if (suspeitos.length)
      throw new ConflictException({
        mensagem: `Confirme antes de importar: ${suspeitos.map((i) => i.nome).join(', ')} ${suspeitos.length === 1 ? 'tem trechos suspeitos' : 'têm trechos suspeitos'} (filtro de injeção).`,
        detalhes: { precisaConfirmar: true, itens: suspeitos.map((i) => i.id) },
      });

    const resultado: ResultadoImportacao = { importados: [], duplicatasGlobais: [], ignorados: [], geracao: null, avisos: [] };
    const paraWorkspace: { item: ItemBruto; corrigirCaminhos: boolean }[] = [];
    const importados: ItemBruto[] = [];
    for (const pedido of corpo.itens) {
      const item = analise.itens.get(pedido.id);
      if (!item) {
        resultado.ignorados.push({ id: pedido.id, motivo: 'Item fora da última análise: analise a pasta de novo.' });
        continue;
      }
      if (!item.arquivos.length) {
        resultado.ignorados.push({ id: item.id, motivo: 'Nenhum arquivo legível na origem.' });
        continue;
      }
      if (pedido.destino === 'workspace') {
        paraWorkspace.push({ item, corrigirCaminhos: pedido.corrigirCaminhos });
        continue;
      }
      const caminho = await this.paraBiblioteca(linha, item, pedido.corrigirCaminhos, resultado);
      if (caminho) {
        resultado.importados.push({ id: item.id, destino: 'biblioteca', caminho });
        importados.push(item);
      }
    }

    if (paraWorkspace.length) {
      const gravados: ItemBruto[] = [];
      let relatorio = await this.instrucoes.aplicarFontes(linha.id, async (raiz, dados) => {
        const caminhos: string[] = [];
        for (const { item, corrigirCaminhos } of paraWorkspace) {
          const gravado = await this.paraFontes(raiz, dados.relativa, item, corrigirCaminhos, resultado);
          if (!gravado) continue;
          caminhos.push(...gravado.arquivos);
          resultado.importados.push({ id: item.id, destino: 'workspace', caminho: gravado.caminho });
          gravados.push(item);
        }
        return caminhos;
      });
      // O workspace leva as fontes para o `.claude/` da raiz mesmo que ainda não tenha sido gerado.
      if (relatorio === null && gravados.length && linha.tipo === 'workspace') relatorio = await this.instrucoes.gerar(linha.id);
      resultado.geracao = relatorio;
      if (relatorio) resultado.avisos.push(...this.avisosDaGeracao(relatorio, gravados));
      importados.push(...gravados);
    }

    resultado.duplicatasGlobais = await this.duplicatasGlobais(importados);
    return resultado;
  }

  /** Move cada skill ou agente global pedido para `<dirBase>/lixeira/<carimbo>/` (recuperável). */
  async tirarGlobais(corpo: TirarGlobais): Promise<ResultadoTirarGlobais> {
    const claude = await realOuNull(pastaClaude());
    if (!claude) throw new NotFoundException({ mensagem: 'A pasta do Claude Code (~/.claude) não foi encontrada.' });
    const validos = new Map<string, { pasta: 'skills' | 'agents'; link?: string }>();
    for (const caminho of corpo.caminhos) {
      const item = await itemGlobal(claude, caminho);
      if (!item) {
        throw new BadRequestException({ mensagem: `Só dá para tirar skills de ~/.claude/skills e agentes de ~/.claude/agents: ${caminho}` });
      }
      validos.set(item.caminho, { pasta: item.pasta, ...(item.link ? { link: item.link } : {}) });
    }
    const carimbo = new Date().toISOString().replace(/[:.]/g, '-');
    let lixeira = join(this.opcoes.dirBase, 'lixeira', carimbo);
    for (let n = 2; await lstat(lixeira).then(() => true, () => false); n++) lixeira = join(this.opcoes.dirBase, 'lixeira', `${carimbo}-${n}`);
    const movidos: ResultadoTirarGlobais['movidos'] = [];
    for (const [de, { pasta, link }] of validos) {
      const destino = join(lixeira, pasta, basename(de));
      // Item que é um link: `rename` move o próprio link; o alvo (ex.: repositório de dotfiles) fica onde está.
      await mkdir(dirname(destino), { recursive: true, mode: 0o700 });
      try {
        await rename(de, destino);
      } catch (erro) {
        if ((erro as NodeJS.ErrnoException).code === 'EXDEV') {
          throw new ConflictException({
            mensagem: `${de} está em outro disco que o Bayeux: mova à mão. ${movidos.length ? `Já foram para a lixeira: ${movidos.map((m) => m.de).join(', ')}.` : ''}`.trim(),
          });
        }
        throw erro;
      }
      movidos.push({ de, para: destino, ...(link ? { link } : {}) });
      // Para devolver à mão: de onde cada item saiu (gravado a cada movimento, para uma falha no meio deixar o rastro).
      await writeFile(join(lixeira, 'origem.json'), `${JSON.stringify({ movidos }, null, 2)}\n`, { mode: 0o600 });
    }
    return { lixeira, movidos };
  }

  // ── análise ────────────────────────────────────────────────────────────────

  private async sugerir(linha: LinhaProjeto, itens: ItemBruto[]) {
    const contaId = this.contas.resolver(null, null, linha.contaId ?? null);
    const repositorios = linha.tipo === 'workspace' ? (await this.workspaces.repositorios(linha.id)).map((r) => r.id) : [];
    return sugerirDestinos(itens, { nomeWorkspace: linha.nome, repositorios }, this.provedor, {
      cwd: this.opcoes.dirBase,
      ambiente: await this.contas.ambiente(contaId),
      aoResponder: (r) => {
        const uso: UsoModelo[] = r.uso?.length
          ? r.uso
          : [{ modelo: MODELO_IMPORTACAO, tokensEntrada: 0, tokensSaida: 0, tokensCacheLido: 0, tokensCacheCriado: 0, usd: r.usd, estimado: true }];
        this.uso.registrarAvulso({ contaId, projetoId: linha.id }, 'importacao', uso);
      },
    });
  }

  /** Já há uma skill ou um agente com o mesmo nome nas fontes do projeto. */
  private async jaExiste(raiz: string, relativa: string, item: ItemBruto): Promise<boolean> {
    if (item.tipo === 'skill') {
      const pasta = join(raiz, relativa, 'skills', item.nome);
      return (await readdir(pasta).catch(() => [])).length > 0;
    }
    if (item.tipo === 'agente') return (await ler(raiz, `${relativa}/agentes/${item.nome}.md`)) !== null;
    return false;
  }

  // ── aplicar ────────────────────────────────────────────────────────────────

  /**
   * O conteúdo gravado é o que a análise leu (guardado em memória): o `aplicar` não volta à origem, então um
   * link trocado depois da análise não vaza nada.
   */
  private textos(item: ItemBruto, corrigirCaminhos: boolean): { caminho: string; conteudo: string }[] {
    const corrigir = corrigirCaminhos ? corretorDeCaminhos(item) : null;
    return item.arquivos.map((a) => ({ caminho: a.caminho, conteudo: corrigir ? corrigir(a.conteudo) : a.conteudo }));
  }

  /** Grava o item nas fontes do projeto (dentro da fila das instruções). `null` se ficou de fora. */
  private async paraFontes(
    raiz: string,
    relativa: string,
    item: ItemBruto,
    corrigirCaminhos: boolean,
    resultado: ResultadoImportacao,
  ): Promise<{ caminho: string; arquivos: string[] } | null> {
    const ignorar = (motivo: string) => {
      resultado.ignorados.push({ id: item.id, motivo });
      return null;
    };
    const arquivos = this.textos(item, corrigirCaminhos);

    if (item.tipo === 'skill') {
      if (await this.jaExiste(raiz, relativa, item)) return ignorar(`Já existe a skill "${item.nome}" no workspace; nada foi sobrescrito.`);
      const pasta = `${relativa}/skills/${item.nome}`;
      const gravados: string[] = [];
      for (const a of arquivos) {
        const destino = `${pasta}/${a.caminho}`;
        if (!ehArquivoDeSkillFonte(destino, relativa)) {
          resultado.avisos.push(`${item.nome}: o arquivo ${a.caminho} ficou de fora (nome não aceito nas fontes).`);
          continue;
        }
        await gravar(raiz, destino, a.caminho === 'SKILL.md' ? skillNormalizada(item.nome, a.conteudo) : a.conteudo);
        gravados.push(destino);
      }
      return { caminho: `${pasta}/`, arquivos: gravados };
    }

    if (item.tipo === 'agente') {
      if (await this.jaExiste(raiz, relativa, item)) return ignorar(`Já existe o agente "${item.nome}" no workspace; nada foi sobrescrito.`);
      const destino = `${relativa}/agentes/${item.nome}.md`;
      const { neutro, extras } = deAgenteClaude(item.nome, arquivos[0]!.conteudo);
      await gravar(raiz, destino, neutro);
      const gravados = [destino];
      const yaml = textoExtrasAgente(extras);
      const extrasDestino = `${relativa}/adaptadores/claude-code/agentes/${item.nome}.yaml`;
      if (yaml !== null && (await ler(raiz, extrasDestino)) === null) {
        await gravar(raiz, extrasDestino, yaml);
        gravados.push(extrasDestino);
      }
      return { caminho: destino, arquivos: gravados };
    }

    // Regras: o texto entra nos extras do CLAUDE.md do workspace (vai para o CLAUDE.md gerado na raiz).
    const destino = `${relativa}/adaptadores/claude-code/CLAUDE.md`;
    const texto = deClaudeMd(removerTrecho(arquivos[0]!.conteudo, ID_TRECHO_CLAUDE_MD));
    if (texto === '') return ignorar('O arquivo não tem regras para importar.');
    const atual = (await lerTexto(raiz, destino)) ?? EXTRAS_CLAUDE_MD_INICIAL;
    if (atual.includes(texto)) return ignorar('Essas regras já estão nas instruções do workspace.');
    const origem = paraComentario(`${basename(dirname(item.origem))}/${basename(item.origem)}`);
    await gravar(raiz, destino, `${atual.replace(/\s*$/, '')}\n\n<!-- Importado de ${origem} -->\n${texto}\n`);
    return { caminho: destino, arquivos: [destino] };
  }

  /** Cria o item na biblioteca global da conta do projeto. `null` se ficou de fora. */
  private async paraBiblioteca(linha: LinhaProjeto, item: ItemBruto, corrigirCaminhos: boolean, resultado: ResultadoImportacao): Promise<string | null> {
    const ignorar = (motivo: string) => {
      resultado.ignorados.push({ id: item.id, motivo });
      return null;
    };
    if (item.tipo === 'regras') return ignorar('Regras vão para as instruções do workspace, não para a biblioteca.');
    const textos = this.textos(item, corrigirCaminhos);
    const tipo: TipoItem = item.tipo === 'skill' ? 'skill' : 'agente';
    let arquivos: ArquivoItem[];
    if (tipo === 'skill') {
      arquivos = [];
      for (const a of textos) {
        const arquivo = { caminho: a.caminho, conteudo: a.caminho === 'SKILL.md' ? skillNormalizada(item.nome, a.conteudo) : a.conteudo };
        if (ArquivoItem.safeParse(arquivo).success) arquivos.push(arquivo);
        else resultado.avisos.push(`${item.nome}: o arquivo ${a.caminho} ficou de fora (a biblioteca não aceita).`);
      }
      if (arquivos.length > MAX_ARQUIVOS_BIBLIOTECA) return ignorar(`A biblioteca aceita até ${MAX_ARQUIVOS_BIBLIOTECA} arquivos por skill; importe no workspace.`);
    } else {
      arquivos = [{ caminho: 'agente.md', conteudo: deAgenteClaude(item.nome, textos[0]!.conteudo).neutro }];
    }
    const metadados = MetadadosItem.parse({ id: item.nome, tipo, versao: '1.0.0', descricao: descricaoDe(textos[0]!.conteudo) });
    const contaId = linha.contaId ?? undefined;
    try {
      await this.biblioteca.criar({ ...(contaId ? { contaId } : {}), metadados, arquivos });
    } catch (erro) {
      if (erro instanceof HttpException) {
        const resposta = erro.getResponse() as { mensagem?: string };
        return ignorar(resposta.mensagem ?? erro.message);
      }
      throw erro;
    }
    return pastaDoItem(this.biblioteca.daConta(contaId).raiz, null, tipo, item.nome);
  }

  /** O que a geração não fez com os itens importados (D-023: item de fora com o mesmo nome não é sobrescrito). */
  private avisosDaGeracao(relatorio: RelatorioGeracao, itens: ItemBruto[]): string[] {
    const avisos: string[] = [];
    for (const item of itens) {
      const gerado = item.tipo === 'skill' ? `.claude/skills/${item.nome}/` : item.tipo === 'agente' ? `.claude/agents/${item.nome}.md` : null;
      if (!gerado) continue;
      const casa = (c: string) => (gerado.endsWith('/') ? c.startsWith(gerado) : c === gerado);
      if (relatorio.preservados.some(casa) || relatorio.pulados.some(casa)) {
        avisos.push(`Já existe ${gerado.replace(/\/$/, '')} na raiz e ele não é do Bayeux: ficou como está. Renomeie ou assuma o arquivo na tela de instruções.`);
      }
      const daFonte = new RegExp(`(^|/)(skills|agentes)/${item.nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.md|\\.yaml)?(/|$)`);
      for (const e of relatorio.erros) if (casa(e.caminho) || daFonte.test(e.caminho)) avisos.push(`${item.nome}: ${e.mensagem}`);
    }
    return [...new Set(avisos)];
  }

  /** Origens importadas que continuam em `~/.claude/skills` ou `~/.claude/agents`. */
  private async duplicatasGlobais(itens: ItemBruto[]): Promise<string[]> {
    const claude = await realOuNull(pastaClaude());
    if (!claude) return [];
    const duplicatas = new Set<string>();
    for (const item of itens) {
      if (item.tipo === 'regras') continue;
      const global = await itemGlobal(claude, item.origem);
      if (global) duplicatas.add(global.caminho);
    }
    return [...duplicatas];
  }
}
