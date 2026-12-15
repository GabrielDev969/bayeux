'use client';

import {
  COMPLEXIDADES,
  ROTULO_COMPLEXIDADE,
  ROTULO_TIPO_TAREFA,
  TIPOS_TAREFA,
  type EconomiaTarefa,
  type PromptGerado,
} from '@bayeux/core';
import { Check, ChevronLeft, ChevronRight, Copy, Play, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { AreaTexto, Entrada, Rotulo } from '@/componentes/ui/campo';
import { SeletorConta } from '@/contas/SeletorConta';
import { useApp } from '@/estado/AppContexto';
import { contaDoProjeto } from '@/estado/contas';
import { Editor } from '@/instrucoes/Editor';
import { cn } from '@/lib/utils';
import {
  CAMPOS_DO_TIPO,
  PASSOS,
  RASCUNHO_INICIAL,
  ROTULO_PASSO,
  erroDoPasso,
  paraFormulario,
  type Rascunho,
} from './formulario';
import { SeletorEconomia } from './SeletorEconomia';
import { CamposDaTarefa } from './CamposDaTarefa';
import { opcoesDosCampos } from './campos';
import { lerQuadroGuardado } from './quadro';
import { useQuadros } from '@/quadros/useQuadros';
import { repositoriosSugeridos, type RepositorioDoOnde } from './repositorios';
import { RepositoriosDaTarefa } from './RepositoriosDaTarefa';
import { SeletorLocal } from './SeletorLocal';
import { useCopiar } from './useCopiar';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

/** Página "Nova tarefa": tipo → onde → detalhes → complexidade → prompt. */
export function NovaTarefa({ projetoId }: { projetoId: string }) {
  const { cliente, projetos, ir, iniciarAgente, mostrarAviso, contas } = useApp();
  const projeto = projetos.find((p) => p.id === projetoId);
  const [passo, setPasso] = useState(0);
  const [r, setR] = useState<Rascunho>(RASCUNHO_INICIAL);
  const [sugestao, setSugestao] = useState<PromptGerado | null>(null);
  const [prompt, setPrompt] = useState<string | null>(null);
  const [versaoPrompt, setVersaoPrompt] = useState(0);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  /** Conta da tarefa; `null` usa a do projeto. */
  const [contaTarefa, setContaTarefa] = useState<string | null>(null);
  /** Modelo, esforço e MCP; `null` = automático / padrão do projeto. */
  const [economia, setEconomia] = useState<EconomiaTarefa>({
    modelo: null,
    esforco: null,
    mcps: null,
  });
  const { copiado, copiar } = useCopiar();
  /** Workspace (v0.12): os repositórios dele, na ordem por papel; `null` num projeto de um repositório. */
  const [reposDoWorkspace, setReposDoWorkspace] = useState<RepositorioDoOnde[] | null>(null);
  /** Lista escolhida pelo usuário; `null` segue os lugares escolhidos. */
  const [reposEscolhidos, setReposEscolhidos] = useState<string[] | null>(null);
  const workspace = projeto?.tipo === 'workspace';
  const { quadros } = useQuadros(projetoId);
  const boards = (quadros ?? []).filter((q) => q.tipo === 'github');
  const board = boards.find((q) => q.id === lerQuadroGuardado(projetoId)) ?? boards[0] ?? null;

  useEffect(() => {
    if (!cliente || !workspace) return;
    let vivo = true;
    cliente
      .obterProjeto(projetoId)
      .then(
        (d) =>
          vivo &&
          setReposDoWorkspace(
            (d.repositorios ?? []).map((r) => ({
              repoId: r.id,
              projetoId: r.projetoId,
              papel: r.papel,
            })),
          ),
      )
      .catch(() => vivo && setReposDoWorkspace([]));
    return () => {
      vivo = false;
    };
  }, [cliente, projetoId, workspace]);

  const reposDaTarefa = reposDoWorkspace
    ? (reposEscolhidos ?? repositoriosSugeridos(r.locais, reposDoWorkspace))
    : [];

  const atual = PASSOS[passo]!;
  const mudar = (parcial: Partial<Rascunho>) => setR((v) => ({ ...v, ...parcial }));

  async function irPara(destino: number) {
    setErro(null);
    // Para avançar, os passos do caminho precisam estar completos.
    for (let i = passo; i < destino; i++) {
      const problema = erroDoPasso(PASSOS[i]!, r);
      if (problema) {
        setPasso(i);
        setErro(problema);
        return;
      }
    }
    const alvo = PASSOS[destino]!;
    if (destino > passo && (alvo === 'complexidade' || alvo === 'saida')) {
      if (!cliente) return;
      setOcupado(true);
      try {
        // Complexidade: sugestão sem a escolha do usuário. Saída: prompt com a escolha.
        const gerado = await cliente.gerarPrompt(projetoId, paraFormulario(r, alvo === 'saida'));
        if (alvo === 'complexidade') setSugestao(gerado);
        else {
          setSugestao((s) => s ?? gerado);
          setPrompt(gerado.prompt);
          setVersaoPrompt((v) => v + 1);
        }
      } catch (e) {
        setErro(mensagem(e, 'Não foi possível gerar o prompt.'));
        return;
      } finally {
        setOcupado(false);
      }
    }
    setPasso(destino);
  }

  /** Cria a tarefa; com `comAgente`, já inicia o agente e abre a conversa dele numa aba. */
  async function criar(comAgente = false) {
    if (!cliente || !prompt) return;
    setOcupado(true);
    setErro(null);
    let criada: string | null = null;
    try {
      const { tarefa } = await cliente.criarTarefa(projetoId, {
        ...paraFormulario(r),
        prompt,
        ...(contaTarefa ? { contaId: contaTarefa } : {}),
        ...(economia.modelo ? { modelo: economia.modelo } : {}),
        ...(economia.esforco ? { esforco: economia.esforco } : {}),
        ...(economia.mcps ? { mcps: economia.mcps } : {}),
        ...(reposDaTarefa.length ? { repositorios: reposDaTarefa } : {}),
      });
      criada = tarefa.id;
      if (comAgente) await iniciarAgente(projetoId, tarefa.id);
      else ir({ tipo: 'tarefa', tarefaId: tarefa.id });
    } catch (e) {
      // A tarefa foi criada mas o agente não iniciou: mostra a tarefa (dá para iniciar de lá) com o aviso.
      if (criada) {
        ir({ tipo: 'tarefa', tarefaId: criada });
        mostrarAviso(mensagem(e, 'A tarefa foi criada, mas o agente não iniciou.'));
      } else {
        setErro(mensagem(e, 'Não foi possível criar a tarefa.'));
      }
    } finally {
      setOcupado(false);
    }
  }

  const complexidadeAtual = r.complexidade ?? sugestao?.complexidadeSugerida ?? 'media';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-borda px-4 py-2">
        <h1 className="truncate text-sm font-semibold text-texto">
          Nova tarefa{projeto ? ` · ${projeto.nome}` : ''}
        </h1>
        <ol aria-label="Passos" className="ml-auto flex items-center gap-1 text-[12px]">
          {PASSOS.map((p, i) => (
            <li key={p} className="flex items-center gap-1">
              {i > 0 && <ChevronRight size={12} strokeWidth={1.5} className="text-texto-2" />}
              <button
                type="button"
                aria-current={i === passo ? 'step' : undefined}
                disabled={ocupado || i > passo + 1}
                onClick={() => void irPara(i)}
                className={cn(
                  'rounded-md px-2 py-1 transicao transition-colors disabled:opacity-50',
                  i === passo
                    ? 'bg-azul-claro font-medium text-item-ativo-texto'
                    : 'text-texto-2 hover:bg-superficie-2 hover:text-texto',
                )}
              >
                {i + 1}. {ROTULO_PASSO[p]}
              </button>
            </li>
          ))}
        </ol>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <div
          className={cn(
            'mx-auto flex flex-col gap-4 px-6 py-5',
            atual === 'saida' ? 'h-full max-w-4xl' : 'max-w-2xl',
          )}
        >
          {erro && <Aviso>{erro}</Aviso>}

          {atual === 'tipo' && (
            <>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-[13px] font-medium text-texto">Tipo</legend>
                <div
                  className="grid grid-cols-3 gap-2"
                  role="radiogroup"
                  aria-label="Tipo da tarefa"
                >
                  {TIPOS_TAREFA.map((t) => (
                    <button
                      key={t}
                      type="button"
                      role="radio"
                      aria-checked={r.tipo === t}
                      onClick={() => mudar({ tipo: t })}
                      className={cn(
                        'h-10 rounded-lg border text-[13px] transicao transition-colors',
                        r.tipo === t
                          ? 'border-primaria bg-azul-claro font-medium text-item-ativo-texto'
                          : 'border-borda text-texto hover:bg-superficie-2',
                      )}
                    >
                      {ROTULO_TIPO_TAREFA[t]}
                    </button>
                  ))}
                </div>
              </fieldset>
              <div className="flex flex-col gap-1.5">
                <Rotulo htmlFor="tarefa-titulo">Título</Rotulo>
                <Entrada
                  id="tarefa-titulo"
                  value={r.titulo}
                  maxLength={200}
                  autoFocus
                  placeholder="Ex.: Total do carrinho errado com cupom"
                  onChange={(e) => mudar({ titulo: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void irPara(1);
                  }}
                />
              </div>
            </>
          )}

          {atual === 'onde' && (
            <>
              <p className="text-[13px] text-texto-2">
                Escolha onde o pedido acontece. O prompt vai citar as notas e os arquivos desses
                lugares, para a IA não sair procurando.
              </p>
              <SeletorLocal
                projetoId={projetoId}
                marcados={r.locais}
                aoMudar={(locais) => mudar({ locais })}
              />
              {reposDoWorkspace && reposDoWorkspace.length > 0 && (
                <RepositoriosDaTarefa
                  repositorios={reposDoWorkspace}
                  locais={r.locais}
                  lista={reposDaTarefa}
                  personalizada={reposEscolhidos !== null}
                  aoMudar={setReposEscolhidos}
                />
              )}
            </>
          )}

          {atual === 'detalhes' && (
            <>
              {CAMPOS_DO_TIPO[r.tipo].map((c) => {
                const id = `tarefa-${c.chave}`;
                const props = {
                  id,
                  value: r.campos[c.chave] ?? '',
                  placeholder: c.dica,
                  onChange: (e: { target: { value: string } }) =>
                    mudar({ campos: { ...r.campos, [c.chave]: e.target.value } }),
                };
                return (
                  <div key={c.chave} className="flex flex-col gap-1.5">
                    <Rotulo htmlFor={id}>
                      {c.rotulo}
                      {c.obrigatorio && <span className="text-texto-2"> (obrigatório)</span>}
                    </Rotulo>
                    {c.longo ? <AreaTexto rows={3} {...props} /> : <Entrada {...props} />}
                  </div>
                );
              })}
              <div className="flex flex-col gap-1.5">
                <Rotulo htmlFor="tarefa-criterios">Critérios de aceite</Rotulo>
                <AreaTexto
                  id="tarefa-criterios"
                  rows={3}
                  value={r.criterios}
                  placeholder="Um por linha. Em branco, o Bayeux usa critérios padrão do tipo."
                  onChange={(e) => mudar({ criterios: e.target.value })}
                />
              </div>
            </>
          )}

          {atual === 'complexidade' && sugestao && (
            <>
              <div className="flex flex-col gap-2">
                <span className="text-[13px] font-medium text-texto">Complexidade estimada</span>
                <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Complexidade">
                  {COMPLEXIDADES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={complexidadeAtual === c}
                      onClick={() => mudar({ complexidade: c })}
                      className={cn(
                        'flex h-10 items-center justify-center gap-1.5 rounded-lg border text-[13px] capitalize transicao transition-colors',
                        complexidadeAtual === c
                          ? 'border-primaria bg-azul-claro font-medium text-item-ativo-texto'
                          : 'border-borda text-texto hover:bg-superficie-2',
                      )}
                    >
                      {ROTULO_COMPLEXIDADE[c]}
                      {sugestao.complexidadeSugerida === c && (
                        <Sparkles size={13} strokeWidth={1.5} aria-label="sugerida" />
                      )}
                    </button>
                  ))}
                </div>
              </div>
              <div className="rounded-lg border border-borda bg-superficie-2 px-3 py-2 text-[13px] text-texto">
                <p className="mb-1 font-medium">
                  Sugestão do Bayeux: {ROTULO_COMPLEXIDADE[sugestao.complexidadeSugerida]}
                </p>
                <ul className="list-disc pl-5 text-texto-2">
                  {sugestao.motivos.map((m) => (
                    <li key={m}>{m}</li>
                  ))}
                </ul>
              </div>
              <section
                aria-label="Campos"
                className="flex flex-col gap-2 border-t border-borda pt-3"
              >
                <span className="text-[13px] font-medium text-texto">Campos</span>
                <CamposDaTarefa
                  modo="formulario"
                  valor={r.camposTarefa}
                  opcoes={opcoesDosCampos(board)}
                  aoMudar={(m) =>
                    setR((v) => ({ ...v, camposTarefa: { ...v.camposTarefa, ...m } }))
                  }
                  desativado={ocupado}
                />
              </section>
              <div className="flex flex-col gap-2 border-t border-borda pt-3">
                <span className="text-[13px] font-medium text-texto">Modelo e esforço</span>
                <SeletorEconomia
                  projetoId={projetoId}
                  complexidade={complexidadeAtual}
                  valor={economia}
                  aoMudar={setEconomia}
                  desativado={ocupado}
                />
              </div>
            </>
          )}

          {atual === 'saida' && prompt !== null && (
            <div className="flex min-h-[420px] flex-1 flex-col gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-medium text-texto">Prompt gerado</span>
                <span className="text-[12px] text-texto-2">
                  Editável. É o que vai para o pedido.md da tarefa.
                </span>
              </div>
              <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-borda">
                <Editor
                  key={versaoPrompt}
                  valor={prompt}
                  linguagem="markdown"
                  rotulo="Prompt gerado"
                  aoMudar={setPrompt}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 border-t border-borda px-4 py-2">
        <Botao
          tamanho="pequeno"
          variante="fantasma"
          disabled={passo === 0 || ocupado}
          onClick={() => void irPara(passo - 1)}
        >
          <ChevronLeft strokeWidth={1.5} />
          Voltar
        </Botao>
        <div className="flex-1" />
        {atual === 'saida' ? (
          <>
            {contas && contas.contas.length > 1 && projeto && (
              <SeletorConta
                valor={contaTarefa}
                herdada={{ contaId: contaDoProjeto(projeto, contas), origem: 'A do projeto' }}
                aoEscolher={setContaTarefa}
                desativado={ocupado}
                lado="top"
                rotulo="Conta da tarefa"
              />
            )}
            <Botao
              tamanho="pequeno"
              disabled={!prompt}
              onClick={() => prompt && void copiar(prompt)}
            >
              {copiado ? <Check strokeWidth={1.5} /> : <Copy strokeWidth={1.5} />}
              {copiado ? 'Copiado' : 'Copiar'}
            </Botao>
            <Botao
              tamanho="pequeno"
              disabled={ocupado || !prompt?.trim()}
              onClick={() => void criar()}
            >
              {ocupado ? 'Criando…' : 'Criar tarefa'}
            </Botao>
            <Botao
              tamanho="pequeno"
              variante="primaria"
              disabled={ocupado || !prompt?.trim()}
              onClick={() => void criar(true)}
            >
              <Play strokeWidth={1.5} />
              Abrir em nova conversa
            </Botao>
          </>
        ) : (
          <Botao
            tamanho="pequeno"
            variante="primaria"
            disabled={ocupado}
            onClick={() => void irPara(passo + 1)}
          >
            {ocupado ? 'Gerando…' : 'Continuar'}
            <ChevronRight strokeWidth={1.5} />
          </Botao>
        )}
      </div>
    </div>
  );
}
