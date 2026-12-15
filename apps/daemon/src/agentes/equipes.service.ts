import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  AGENTE_UNICO,
  CabecalhoSkill,
  EQUIPE_PADRAO,
  ID_EQUIPE_PADRAO,
  MODELOS_EQUIPE,
  equipeParaYaml,
  validarEquipe,
  type AgenteDaEquipe,
  type AgentesDoProjeto,
  type Equipe,
  type EquipeDoProjeto,
  type NovaEquipe,
  type ResultadoValidacaoEquipe,
  type SalvarEquipe,
  type Tarefa,
} from '@bayeux/core';
import { parse, stringify } from 'yaml';
import { BANCO, type Banco } from '../banco/banco';
import { apagar, gravar, lerTexto, listarArquivos, listarPastas } from '../comum/arquivos';
import { FilaPorChave } from '../comum/fila';
import { buscarProjeto, dadosDe, projetoQueGrava } from '../comum/projeto';
import { EventosService } from '../eventos/eventos.service';
import { lerAgenteNeutro } from '../instrucoes/claude-code';
import { InstrucoesService } from '../instrucoes/instrucoes.service';
import { separarFrontmatter } from '../instrucoes/texto';
import { ManifestoService } from '../projetos/manifesto.service';
import { EconomiaService } from '../uso/economia.service';
import { AGENTES_EMBUTIDOS, resolverAgente, textoDoEmbutido } from './agentes-equipe';
import type { DadosDoProjeto } from '../projetos/dados';

const pastaEquipes = (dados: DadosDoProjeto): string => `${dados.relativa}/equipes`;
const pastaAgentes = (dados: DadosDoProjeto): string => `${dados.relativa}/agentes`;
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Texto do `equipe.yaml` de uma equipe (editor visual → arquivo). */
export function textoDaEquipe(equipe: Equipe): string {
  return stringify(equipeParaYaml(equipe), { lineWidth: 0 });
}

/** Equipes do projeto (`.bayeux/equipes/*.yaml`), a padrão do projeto e a embutida do Bayeux (v0.10). */
@Injectable()
export class EquipesService {
  constructor(
    @Inject(BANCO) private readonly banco: Banco,
    private readonly manifestos: ManifestoService,
    private readonly eventos: EventosService,
    private readonly instrucoes: InstrucoesService,
    private readonly economia: EconomiaService,
  ) {}

  private readonly fila = new FilaPorChave();

  /** Lê e confere uma equipe do projeto (YAML, schema e agentes existentes). */
  async lerEquipe(caminhoProjeto: string, dados: DadosDoProjeto, id: string): Promise<{ equipe: Equipe | null; erros: string[] }> {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) return { equipe: null, erros: ['Id de equipe inválido.'] };
    const texto = await lerTexto(caminhoProjeto, `${pastaEquipes(dados)}/${id}.yaml`);
    if (texto === null) return { equipe: null, erros: [`Equipe "${id}" não encontrada em ${pastaEquipes(dados)}/.`] };
    let bruto: unknown;
    try {
      bruto = parse(texto);
    } catch (erro) {
      return { equipe: null, erros: [`YAML inválido: ${(erro as Error).message}`] };
    }
    const r = validarEquipe(bruto);
    if (!r.ok) return { equipe: null, erros: r.erros };
    const faltando: string[] = [];
    for (const e of r.equipe.etapas) {
      if (!(await resolverAgente(caminhoProjeto, dados.relativa, e.agente))) faltando.push(`Etapa ${e.etapa}: agente "${e.agente}" não existe em ${pastaAgentes(dados)}/ nem entre os embutidos.`);
    }
    return faltando.length ? { equipe: null, erros: faltando } : { equipe: r.equipe, erros: [] };
  }

  async estado(projetoId: string): Promise<EquipeDoProjeto> {
    const projeto = buscarProjeto(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    const manifesto = await this.manifestos.lerSeValido(dados);
    const arquivos = (await listarArquivos(projeto.caminho, pastaEquipes(dados), 1).catch(() => [] as string[]))
      .map((a) => /([^/]+)\.yaml$/.exec(a)?.[1])
      .filter((x): x is string => !!x)
      .sort();
    const equipes = await Promise.all(
      arquivos.map(async (id) => ({
        id,
        ...(await this.lerEquipe(projeto.caminho, dados, id)),
        yaml: (await lerTexto(projeto.caminho, `${pastaEquipes(dados)}/${id}.yaml`)) ?? '',
      })),
    );
    return { padrao: manifesto?.equipe ?? null, equipes, embutida: EQUIPE_PADRAO };
  }

  /** Equipe padrão do projeto (`bayeux.json` → `equipe`); `null` volta para a do Bayeux. */
  async mudarPadrao(projetoId: string, padrao: string | null): Promise<EquipeDoProjeto> {
    const projeto = projetoQueGrava(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    if (padrao && padrao !== AGENTE_UNICO && padrao !== ID_EQUIPE_PADRAO) {
      const { equipe, erros } = await this.lerEquipe(projeto.caminho, dados, padrao);
      if (!equipe) throw new BadRequestException({ mensagem: erros.join(' ') });
    }
    const manifesto = await this.manifestos.lerSeValido(dados);
    if (!manifesto) throw new BadRequestException({ mensagem: `O projeto ainda não tem ${dados.relativa}/bayeux.json válido.` });
    const { equipe: _antiga, ...resto } = manifesto;
    await this.manifestos.gravar(dados, padrao ? { ...resto, equipe: padrao } : resto);
    this.eventos.emitir({ tipo: 'projeto.biblioteca', projetoId });
    return this.estado(projetoId);
  }

  /**
   * Equipe que roda a tarefa: a dela, senão a padrão do projeto, senão a do Bayeux. `null` = agente único.
   * Equipe inválida é erro (o usuário corrige o YAML ou escolhe outra).
   */
  async daTarefa(tarefa: Tarefa, escolha?: string | null): Promise<Equipe | null> {
    const projeto = buscarProjeto(this.banco, tarefa.projetoId);
    const dados = dadosDe(this.banco, projeto);
    const manifesto = await this.manifestos.lerSeValido(dados);
    // `BAYEUX_EQUIPE_PADRAO` troca a do Bayeux para projetos sem equipe (os e2e das versões anteriores usam `agente-unico`).
    const id = escolha ?? tarefa.equipe ?? manifesto?.equipe ?? (process.env.BAYEUX_EQUIPE_PADRAO || ID_EQUIPE_PADRAO);
    if (id === AGENTE_UNICO) return null;
    const doProjeto = await this.lerEquipe(projeto.caminho, dados, id);
    if (doProjeto.equipe) return doProjeto.equipe;
    if (id === ID_EQUIPE_PADRAO) return EQUIPE_PADRAO;
    throw new BadRequestException({ mensagem: `A equipe "${id}" não pode rodar: ${doProjeto.erros.join(' ')}` });
  }

  // ── Editar equipes (ajuste da v0.10) ──────────────────────────────────────

  /** Confere um YAML sem gravar (a aba YAML do editor e o formulário falam por aqui). */
  async validarYaml(projetoId: string, yaml: string): Promise<ResultadoValidacaoEquipe> {
    const projeto = buscarProjeto(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    let bruto: unknown;
    try {
      bruto = parse(yaml);
    } catch (erro) {
      return { equipe: null, erros: [`YAML inválido: ${(erro as Error).message.split('\n')[0]}`], yaml };
    }
    const r = validarEquipe(bruto);
    if (!r.ok) return { equipe: null, erros: r.erros, yaml };
    const erros = await this.agentesFaltando(projeto.caminho, dados, r.equipe);
    return { equipe: erros.length ? null : r.equipe, erros, yaml: textoDaEquipe(r.equipe) };
  }

  /** Só o YAML e o schema (sem conferir os agentes): propostas que trazem agentes novos junto. */
  validarYamlSemAgentes(yaml: string): { equipe: Equipe | null; erros: string[] } {
    let bruto: unknown;
    try {
      bruto = parse(yaml);
    } catch (erro) {
      return { equipe: null, erros: [`YAML inválido: ${(erro as Error).message.split('\n')[0]}`] };
    }
    const r = validarEquipe(bruto);
    return r.ok ? { equipe: r.equipe, erros: [] } : { equipe: null, erros: r.erros };
  }

  async agentesFaltando(caminhoProjeto: string, dados: DadosDoProjeto, equipe: Equipe): Promise<string[]> {
    const erros: string[] = [];
    for (const e of equipe.etapas) {
      if (!(await resolverAgente(caminhoProjeto, dados.relativa, e.agente))) erros.push(`Etapa ${e.nome}: o agente "${e.agente}" não existe. Crie o agente ou escolha outro.`);
    }
    return erros;
  }

  /** Cria uma equipe no projeto a partir de um modelo (ou duplicando outra). */
  async criar(projetoId: string, corpo: NovaEquipe): Promise<EquipeDoProjeto> {
    const projeto = projetoQueGrava(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    if (corpo.id === AGENTE_UNICO) throw new BadRequestException({ mensagem: 'Esse nome é reservado.' });
    return this.fila.rodar(projetoId, async () => {
      if ((await lerTexto(projeto.caminho, `${pastaEquipes(dados)}/${corpo.id}.yaml`)) !== null) {
        throw new ConflictException({ mensagem: `Já existe a equipe "${corpo.id}" no projeto.` });
      }
      let base: Equipe = MODELOS_EQUIPE[corpo.modelo ?? 'padrao'].equipe;
      if (corpo.copiarDe) {
        const origem = await this.lerEquipe(projeto.caminho, dados, corpo.copiarDe);
        if (!origem.equipe) throw new BadRequestException({ mensagem: origem.erros.join(' ') });
        base = origem.equipe;
      }
      await gravar(projeto.caminho, `${pastaEquipes(dados)}/${corpo.id}.yaml`, textoDaEquipe({ ...base, nome: corpo.id }));
      this.eventos.emitir({ tipo: 'projeto.biblioteca', projetoId });
      return this.estado(projetoId);
    });
  }

  /** Grava a equipe (do formulário ou do YAML). Só grava válida: os erros voltam para a tela. */
  async salvar(projetoId: string, id: string, corpo: SalvarEquipe): Promise<EquipeDoProjeto> {
    const projeto = projetoQueGrava(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    if (!ID.test(id) || id === AGENTE_UNICO) throw new BadRequestException({ mensagem: 'Id de equipe inválido.' });
    const yaml = corpo.yaml ?? textoDaEquipe(corpo.equipe!);
    const r = await this.validarYaml(projetoId, yaml);
    if (!r.equipe) throw new BadRequestException({ mensagem: `A equipe tem erros: ${r.erros.join(' ')}`, detalhes: { erros: r.erros } });
    if (r.equipe.nome !== id) throw new BadRequestException({ mensagem: `O nome da equipe no arquivo ("${r.equipe.nome}") precisa ser "${id}".` });
    return this.fila.rodar(projetoId, async () => {
      // O YAML escrito à mão é gravado como veio (comentários ficam); o do formulário, normalizado.
      await gravar(projeto.caminho, `${pastaEquipes(dados)}/${id}.yaml`, corpo.yaml ?? yaml);
      this.eventos.emitir({ tipo: 'projeto.biblioteca', projetoId });
      return this.estado(projetoId);
    });
  }

  async apagar(projetoId: string, id: string): Promise<EquipeDoProjeto> {
    const projeto = projetoQueGrava(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    if (!ID.test(id)) throw new BadRequestException({ mensagem: 'Id de equipe inválido.' });
    const manifesto = await this.manifestos.lerSeValido(dados);
    if (manifesto?.equipe === id) throw new ConflictException({ mensagem: 'Esta é a equipe padrão do projeto. Escolha outra padrão antes de apagar.' });
    return this.fila.rodar(projetoId, async () => {
      if ((await lerTexto(projeto.caminho, `${pastaEquipes(dados)}/${id}.yaml`)) === null) throw new NotFoundException({ mensagem: `Equipe "${id}" não encontrada.` });
      await apagar(projeto.caminho, `${pastaEquipes(dados)}/${id}.yaml`, dados.relativa);
      this.eventos.emitir({ tipo: 'projeto.biblioteca', projetoId });
      return this.estado(projetoId);
    });
  }

  // ── Agentes das equipes (ajuste da v0.10) ─────────────────────────────────

  async agentes(projetoId: string): Promise<AgentesDoProjeto> {
    const projeto = buscarProjeto(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    const estado = await this.estado(projetoId);
    const equipes = [
      ...(estado.equipes.some((e) => e.id === ID_EQUIPE_PADRAO) ? [] : [{ id: `${ID_EQUIPE_PADRAO} (Bayeux)`, equipe: EQUIPE_PADRAO }]),
      ...estado.equipes,
    ];
    const usadoEm = (id: string) => equipes.filter((e) => e.equipe?.etapas.some((x) => x.agente === id)).map((e) => e.id);
    const doProjeto = (await listarArquivos(projeto.caminho, pastaAgentes(dados), 1).catch(() => [] as string[]))
      .map((a) => /([^/]+)\.md$/.exec(a)?.[1])
      .filter((x): x is string => !!x && ID.test(x));
    const ids = [...new Set([...Object.keys(AGENTES_EMBUTIDOS), ...doProjeto])].sort();
    const agentes: AgenteDaEquipe[] = [];
    for (const id of ids) {
      const texto = await lerTexto(projeto.caminho, `${pastaAgentes(dados)}/${id}.md`);
      let erro: string | null = null;
      if (texto !== null) {
        try {
          lerAgenteNeutro(texto);
        } catch (e) {
          erro = (e as Error).message;
        }
      }
      const a = await resolverAgente(projeto.caminho, dados.relativa, id);
      if (!a && !erro) continue;
      const embutido = !!AGENTES_EMBUTIDOS[id];
      agentes.push({
        id,
        origem: texto === null ? 'embutido' : embutido ? 'personalizado' : 'projeto',
        papel: a?.papel ?? '',
        modelo: a?.modelo ?? null,
        esforco: a?.esforco ?? null,
        maxVoltas: a?.maxVoltas ?? null,
        skills: a?.skills ?? [],
        docs: a?.docs ?? [],
        mcp: a?.mcp ?? [],
        usadoEm: usadoEm(id),
        texto: texto ?? textoDoEmbutido(id, dados.relativa) ?? '',
        erro,
      });
    }
    const skills: AgentesDoProjeto['skills'] = [];
    for (const pasta of await listarPastas(projeto.caminho, `${dados.relativa}/skills`).catch(() => [] as string[])) {
      const id = pasta.replace(/^.*\//, '');
      const t = await lerTexto(projeto.caminho, `${dados.relativa}/skills/${id}/SKILL.md`);
      if (t === null) continue;
      try {
        const c = CabecalhoSkill.safeParse(separarFrontmatter(t).dados);
        skills.push({ id, descricao: c.success ? c.data.description : '' });
      } catch {
        skills.push({ id, descricao: '' });
      }
    }
    const manifesto = await this.manifestos.lerSeValido(dados);
    return {
      agentes,
      skills,
      docs: manifesto?.biblioteca.docs ?? [],
      conjuntosMcp: this.economia.conjuntos().conjuntos.map((c) => ({ id: c.id, nome: c.nome })),
    };
  }

  /** Grava o agente no projeto (`.bayeux/agentes/<id>.md`) e regenera o adaptador. */
  async salvarAgente(projetoId: string, id: string, texto: string): Promise<AgentesDoProjeto> {
    projetoQueGrava(this.banco, projetoId);
    if (!ID.test(id)) throw new BadRequestException({ mensagem: 'Use só letras minúsculas, números e hífens no nome do agente.' });
    try {
      lerAgenteNeutro(texto);
    } catch (e) {
      throw new BadRequestException({ mensagem: (e as Error).message });
    }
    await this.instrucoes.aplicarFontes(projetoId, async (raiz, dadosFonte) => {
      await gravar(raiz, `${pastaAgentes(dadosFonte)}/${id}.md`, texto.endsWith('\n') ? texto : `${texto}\n`);
      return [`${pastaAgentes(dadosFonte)}/${id}.md`];
    });
    return this.agentes(projetoId);
  }

  /** "Personalizar": copia o embutido para o projeto, onde fica editável. */
  async personalizar(projetoId: string, id: string): Promise<AgentesDoProjeto> {
    const projeto = projetoQueGrava(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    const texto = textoDoEmbutido(id, dados.relativa);
    if (!texto) throw new NotFoundException({ mensagem: `"${id}" não é um agente embutido.` });
    if ((await lerTexto(projeto.caminho, `${pastaAgentes(dados)}/${id}.md`)) !== null) return this.agentes(projetoId);
    return this.salvarAgente(projetoId, id, texto);
  }

  /** Apaga o arquivo do projeto: o embutido de mesmo nome volta a valer ("Voltar ao padrão"). */
  async apagarAgente(projetoId: string, id: string): Promise<AgentesDoProjeto> {
    const projeto = projetoQueGrava(this.banco, projetoId);
    const dados = dadosDe(this.banco, projeto);
    if (!ID.test(id)) throw new BadRequestException({ mensagem: 'Id de agente inválido.' });
    if ((await lerTexto(projeto.caminho, `${pastaAgentes(dados)}/${id}.md`)) === null) throw new NotFoundException({ mensagem: `O projeto não tem o agente "${id}".` });
    if (!AGENTES_EMBUTIDOS[id]) {
      const usando = (await this.agentes(projetoId)).agentes.find((a) => a.id === id)?.usadoEm ?? [];
      if (usando.length) throw new ConflictException({ mensagem: `O agente está nas equipes ${usando.join(', ')}. Troque o agente nelas antes de apagar.` });
    }
    await this.instrucoes.aplicarFontes(projetoId, async (raiz, dadosFonte) => {
      await apagar(raiz, `${pastaAgentes(dadosFonte)}/${id}.md`, dadosFonte.relativa);
      return [`${pastaAgentes(dadosFonte)}/${id}.md`];
    });
    return this.agentes(projetoId);
  }
}
