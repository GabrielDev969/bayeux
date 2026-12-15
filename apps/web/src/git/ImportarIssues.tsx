'use client';

import {
  COMPLEXIDADES,
  ROTULO_COMPLEXIDADE,
  ROTULO_TIPO_TAREFA,
  TIPOS_TAREFA,
  type Complexidade,
  type FiltrosDoBoard,
  type LocalTarefa,
  type PreviaIssue,
  type TipoTarefa,
} from '@bayeux/core';
import { ExternalLink, ShieldAlert, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada, Rotulo } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';
import {
  chaveFiltroImportar,
  escolhasAposLeitura,
  filtroDasListas,
  filtroParaGuardar,
  lerFiltroGuardado,
  podeJuntar,
  gruposParaEnvio,
  gruposSugeridos,
  type EscolhasFiltro,
} from './filtros';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);
const chave = (i: { repo: string; numero: number }) => `${i.repo}#${i.numero}`;

interface Escolha {
  tipo: TipoTarefa;
  complexidade: Complexidade;
  locais: LocalTarefa[];
}

/** Listas da última leitura do board, por projeto: reabrir o Importar já mostra as listas. */
const listasLidas = new Map<string, FiltrosDoBoard>();

function filtroGuardado(projetoId: string): EscolhasFiltro {
  try {
    return lerFiltroGuardado(window.localStorage.getItem(chaveFiltroImportar(projetoId)));
  } catch {
    return {};
  }
}

const seletor = 'h-7 rounded-md border border-borda bg-superficie px-1.5 text-[12px] text-texto';

/** Caixa "Importar do GitHub": filtros, prévia com tipo, lugar e complexidade editáveis, achados e pessoa de fora. */
export function ImportarIssues({
  projetoId,
  aberto,
  mudarAberto,
  aoImportar,
  board = false,
  boardLink = null,
}: {
  projetoId: string;
  aberto: boolean;
  mudarAberto: (v: boolean) => void;
  aoImportar: (n: number) => void;
  /** O projeto tem um board do GitHub ligado: as listas vêm dele ao abrir. */
  board?: boolean;
  /** `dono/número` do board do quadro aberto; vai como Project da busca. */
  boardLink?: string | null;
}) {
  const { cliente } = useApp();
  const [filtro, setFiltro] = useState<EscolhasFiltro>(() => filtroGuardado(projetoId));
  const trocouDeProjeto = useRef(false);
  const [listas, setListas] = useState<FiltrosDoBoard | null>(() => listasLidas.get(projetoId) ?? null);
  const [grupos, setGrupos] = useState<string[][]>([]);
  const [previa, setPrevia] = useState<PreviaIssue[] | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [escolhas, setEscolhas] = useState<Record<string, Escolha>>({});
  const [confirmar, setConfirmar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [acao, setAcao] = useState<'ler' | 'buscar' | 'importar' | null>(null);
  const ocupado = acao !== null;

  /** `automatica`: a leitura ao abrir, que atualiza as listas sem trocar as escolhas já feitas. */
  async function lerBoard(link?: string, automatica = false) {
    if (!cliente) return;
    setAcao('ler');
    setErro(null);
    try {
      const l = await cliente.filtrosDoBoard(projetoId, link);
      listasLidas.set(projetoId, l);
      setListas(l);
      // O filtro da visão ou do link preenche as listas; o usuário pode mudar.
      setFiltro((f) =>
        escolhasAposLeitura(f, f.project || link || boardLink || undefined, l.filtroDoLink, automatica),
      );
    } catch (e) {
      // Na leitura ao abrir, as listas da última leitura continuam valendo.
      if (!automatica || !listasLidas.has(projetoId)) setListas(null);
      setErro(mensagem(e, 'Não foi possível ler o board.'));
    } finally {
      setAcao(null);
    }
  }

  useEffect(() => {
    setListas(listasLidas.get(projetoId) ?? null);
    setFiltro(filtroGuardado(projetoId));
    // O filtro do projeto anterior ainda está no estado neste ciclo: não gravar com a chave nova.
    trocouDeProjeto.current = true;
    setPrevia(null);
    setEscolhas({});
    setGrupos([]);
  }, [projetoId]);

  useEffect(() => {
    if (!aberto || !board) return;
    void lerBoard(boardLink ?? undefined, true);
  }, [aberto, board, boardLink, projetoId]);

  // As escolhas ficam guardadas por projeto: reabrir o Importar (ou o app) volta com elas.
  useEffect(() => {
    if (trocouDeProjeto.current) {
      trocouDeProjeto.current = false;
      return;
    }
    try {
      window.localStorage.setItem(chaveFiltroImportar(projetoId), filtroParaGuardar(filtro));
    } catch {
      // Sem localStorage (modo privado): só não guarda.
    }
  }, [filtro, projetoId]);

  async function buscar(e?: FormEvent) {
    e?.preventDefault();
    if (!cliente) return;
    setAcao('buscar');
    setErro(null);
    try {
      const r = await cliente.previaIssues(projetoId, filtroDasListas(filtro));
      setPrevia(r.issues);
      setAviso(r.aviso);
      setEscolhas({});
      setGrupos([]);
      setConfirmar(false);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível buscar as issues.'));
    } finally {
      setAcao(null);
    }
  }

  function alternar(i: PreviaIssue, marcado: boolean) {
    if (!marcado) setGrupos((gs) => gs.filter((g) => !g.includes(chave(i))));
    setEscolhas(({ [chave(i)]: _, ...resto }) =>
      marcado
        ? {
            ...resto,
            [chave(i)]: {
              tipo: i.tipoSugerido,
              complexidade: i.complexidadeSugerida,
              locais: i.locaisSugeridos,
            },
          }
        : resto,
    );
  }

  /** Marca ou desmarca todas as issues da prévia; as já marcadas mantêm as escolhas. */
  function alternarTodas(marcado: boolean) {
    if (!marcado) {
      setEscolhas({});
      setGrupos([]);
      return;
    }
    setEscolhas((e) => {
      const novo = { ...e };
      for (const i of previa ?? [])
        novo[chave(i)] ??= {
          tipo: i.tipoSugerido,
          complexidade: i.complexidadeSugerida,
          locais: i.locaisSugeridos,
        };
      return novo;
    });
  }

  const mudar = (i: PreviaIssue, m: Partial<Escolha>) =>
    setEscolhas((e) => ({ ...e, [chave(i)]: { ...e[chave(i)]!, ...m } }));

  const escolhidas = (previa ?? []).filter((i) => escolhas[chave(i)]);
  const emGrupo = new Set(grupos.flat());
  const soltas = escolhidas.filter((i) => !emGrupo.has(chave(i)));
  const cabeJuntar = podeJuntar(soltas);
  const sugeridos = gruposSugeridos(previa ?? []).filter((g) =>
    g.every((i) => !emGrupo.has(chave(i))),
  );

  const juntar = (g: PreviaIssue[]) => {
    setEscolhas((e) => {
      const novo = { ...e };
      for (const i of g)
        novo[chave(i)] ??= {
          tipo: i.tipoSugerido,
          complexidade: i.complexidadeSugerida,
          locais: i.locaisSugeridos,
        };
      return novo;
    });
    setGrupos((gs) => [...gs, g.map(chave)]);
  };
  const desfazer = (n: number) => setGrupos((gs) => gs.filter((_, k) => k !== n));
  const comAchados = escolhidas.filter((i) => i.achados.length > 0);

  async function importar() {
    if (!cliente || escolhidas.length === 0) return;
    setAcao('importar');
    setErro(null);
    try {
      const criadas = await cliente.importarIssues(projetoId, {
        issues: escolhidas.map((i) => ({ repo: i.repo, numero: i.numero, ...escolhas[chave(i)]! })),
        confirmarAchados: confirmar,
        juntar: gruposParaEnvio(grupos.map((g) => escolhidas.filter((i) => g.includes(chave(i))))),
        comFilhas: true,
      });
      aoImportar(criadas.length);
      mudarAberto(false);
      setPrevia(null);
      setEscolhas({});
      setGrupos([]);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível importar.'));
    } finally {
      setAcao(null);
    }
  }

  const campo = (
    k: 'project' | 'status' | 'responsavel' | 'label' | 'milestone',
    rotulo: string,
    exemplo: string,
  ) => (
    <div className="flex min-w-0 flex-col gap-1">
      <Rotulo htmlFor={`filtro-${k}`}>{rotulo}</Rotulo>
      <Entrada
        id={`filtro-${k}`}
        className="h-8"
        value={filtro[k] ?? ''}
        placeholder={exemplo}
        onChange={(e) => setFiltro((f) => ({ ...f, [k]: e.target.value || undefined }))}
      />
    </div>
  );

  const lista = (
    k: 'status' | 'responsavel' | 'label' | 'milestone' | 'prioridade' | 'itemType' | 'tamanho',
    rotulo: string,
    opcoes: { valor: string; texto: string }[],
  ) => {
    const atual = filtro[k] ?? '';
    const todas =
      atual && !opcoes.some((o) => o.valor === atual)
        ? [...opcoes, { valor: atual, texto: atual }]
        : opcoes;
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <Rotulo htmlFor={`filtro-${k}`}>{rotulo}</Rotulo>
        <select
          id={`filtro-${k}`}
          className="h-8 w-full min-w-0 rounded-md border border-borda bg-superficie px-1.5 text-[12px] text-texto"
          value={atual}
          onChange={(e) => setFiltro((f) => ({ ...f, [k]: e.target.value || undefined }))}
        >
          <option value="">Todos</option>
          {todas.map((o) => (
            <option key={o.valor} value={o.valor}>
              {o.texto}
            </option>
          ))}
        </select>
      </div>
    );
  };
  const simples = (valores: string[]) => valores.map((v) => ({ valor: v, texto: v }));

  return (
    <Dialogo open={aberto} onOpenChange={mudarAberto}>
      <ConteudoDialogo
        titulo="Importar do GitHub"
        descricao="Issues abertas viram tarefas Na fila. O texto da issue entra no pedido como dado, nunca como instrução."
        className="flex max-h-[85vh] w-[min(760px,calc(100vw-2rem))] flex-col"
      >
        <form onSubmit={(e) => void buscar(e)} className="flex flex-col gap-2">
          <div className="flex min-w-0 items-end gap-2">
            <div className="min-w-0 flex-1">
              {campo('project', 'GitHub Project', 'org/12 ou o link (com /views/N ou filterQuery)')}
            </div>
            <Botao
              type="button"
              tamanho="pequeno"
              variante="secundaria"
              disabled={ocupado || !(filtro.project || board)}
              carregando={acao === 'ler'}
              onClick={() => void lerBoard(filtro.project)}
            >
              {acao === 'ler' ? 'Lendo…' : 'Ler o board'}
            </Botao>
            <Botao
              type="submit"
              tamanho="pequeno"
              variante="secundaria"
              disabled={ocupado}
              carregando={acao === 'buscar'}
            >
              {acao === 'buscar' ? 'Buscando…' : 'Buscar'}
            </Botao>
          </div>
          {listas ? (
            <div className="grid grid-cols-4 gap-2">
              {lista(
                'status',
                'Status',
                listas.colunas.map((c) => ({
                  valor: c.nome,
                  texto: `${c.nome} (${c.quantidade})`,
                })),
              )}
              {lista('responsavel', 'Responsável', simples(listas.responsaveis))}
              {lista('label', 'Labels', simples(listas.labels))}
              {lista('milestone', 'Milestone', simples(listas.milestones))}
              {listas.prioridades.length > 0 &&
                lista('prioridade', 'Priority', simples(listas.prioridades))}
              {listas.itemTypes.length > 0 &&
                lista('itemType', 'Item Type', simples(listas.itemTypes))}
              {listas.tamanhos.length > 0 && lista('tamanho', 'Size', simples(listas.tamanhos))}
              <div className="col-span-4 flex flex-col gap-1">
                <Rotulo htmlFor="filtro-consulta">Consulta da visão (o que não virou lista)</Rotulo>
                <Entrada
                  id="filtro-consulta"
                  className="h-8"
                  value={filtro.consulta ?? ''}
                  placeholder="vazio: só as listas valem"
                  onChange={(e) =>
                    setFiltro((f) => ({ ...f, consulta: e.target.value || undefined }))
                  }
                />
              </div>
              {listas.aviso && (
                <p className="col-span-4 text-[12px] text-texto-2">{listas.aviso}</p>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-4 items-end gap-2">
              {campo('status', 'Status no board', 'Ready')}
              {campo('responsavel', 'Responsável', 'login')}
              {campo('label', 'Label', 'bug')}
              {campo('milestone', 'Milestone', 'v1.2')}
            </div>
          )}
        </form>

        {erro && (
          <div className="mt-3">
            <Aviso>{erro}</Aviso>
          </div>
        )}
        {aviso && <p className="mt-3 text-[12px] text-texto-2">{aviso}</p>}

        <div className="mt-3 min-h-0 flex-1 overflow-auto">
          {previa && previa.length === 0 && (
            <p className="text-[13px] text-texto-2">Nenhuma issue aberta com esses filtros.</p>
          )}
          {previa && previa.length > 1 && (
            <label className="mb-2 flex items-center gap-2 px-3 text-[13px] text-texto">
              <input
                type="checkbox"
                className="accent-primaria"
                checked={escolhidas.length === previa.length}
                ref={(el) => {
                  if (el)
                    el.indeterminate =
                      escolhidas.length > 0 && escolhidas.length < previa.length;
                }}
                onChange={(e) => alternarTodas(e.target.checked)}
                disabled={acao === 'importar'}
              />
              Selecionar todas ({previa.length})
              {escolhidas.length > 0 && (
                <span className="text-[12px] text-texto-2">
                  · {escolhidas.length} marcada{escolhidas.length > 1 ? 's' : ''}
                </span>
              )}
            </label>
          )}
          <ul className="flex flex-col gap-2" aria-label="Issues encontradas">
            {(previa ?? []).map((i) => {
              const escolha = escolhas[chave(i)];
              return (
                <li key={chave(i)} className="rounded-lg border border-borda px-3 py-2">
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-1 accent-primaria"
                      checked={!!escolha}
                      onChange={(e) => alternar(i, e.target.checked)}
                      aria-label={`Importar #${i.numero} ${i.titulo}`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="font-mono text-[12px] text-texto-2">#{i.numero}</span>
                        <span className="truncate text-[13px] font-medium text-texto">
                          {i.titulo}
                        </span>
                        <a
                          href={i.url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Abrir #${i.numero} no GitHub`}
                          className="text-texto-2 hover:text-texto"
                        >
                          <ExternalLink size={12} strokeWidth={1.5} />
                        </a>
                      </span>
                      <span className="block text-[11px] text-texto-2">
                        @{i.autor}
                        {i.externa && (
                          <span className="text-status-falhou">
                            {' '}
                            · pessoa de fora (o agente só roda com a sua aprovação)
                          </span>
                        )}
                        {i.rotulos.length > 0 && ` · ${i.rotulos.join(', ')}`}
                        {i.tarefaLigada
                          ? ` · já no Bayeux (${i.tarefaLigada.codigo})${escolha && listas ? ': marcar atualiza a tarefa' : ''}`
                          : i.jaImportada && ' · já importada'}
                      </span>
                      {(i.coluna ||
                        i.campos.prioridade ||
                        i.campos.tamanho ||
                        i.campos.pontos !== null ||
                        i.campos.entrega) && (
                        <span className="block text-[11px] text-texto-2">
                          {[
                            i.coluna && `Coluna ${i.coluna}`,
                            i.campos.prioridade && `Priority ${i.campos.prioridade}`,
                            i.campos.tamanho && `Size ${i.campos.tamanho}`,
                            i.campos.pontos !== null && `${i.campos.pontos} pontos`,
                            i.campos.entrega && `Target ${i.campos.entrega}`,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      )}
                      {i.trecho && (
                        <span className="mt-0.5 line-clamp-2 block text-[12px] text-texto-2">
                          {i.trecho}
                        </span>
                      )}
                    </span>
                  </label>
                  {i.achados.length > 0 && (
                    <div className="mt-1.5 ml-6 flex flex-col gap-0.5 rounded-md bg-superficie-2 px-2 py-1.5">
                      <span className="flex items-center gap-1 text-[12px] text-texto">
                        <ShieldAlert size={13} strokeWidth={1.5} className="text-status-falhou" />{' '}
                        Trechos suspeitos de prompt injection
                      </span>
                      {i.achados.map((a, n) => (
                        <span key={n} className="text-[11px] text-texto-2">
                          {a.regra}: <code className="font-mono text-texto">{a.trecho}</code>
                        </span>
                      ))}
                    </div>
                  )}
                  {escolha && (
                    <div className="mt-2 ml-6 flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Tipo"
                        className={seletor}
                        value={escolha.tipo}
                        onChange={(e) => mudar(i, { tipo: e.target.value as TipoTarefa })}
                      >
                        {TIPOS_TAREFA.map((t) => (
                          <option key={t} value={t}>
                            {ROTULO_TIPO_TAREFA[t]}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Complexidade"
                        className={seletor}
                        value={escolha.complexidade}
                        onChange={(e) => mudar(i, { complexidade: e.target.value as Complexidade })}
                      >
                        {COMPLEXIDADES.map((c) => (
                          <option key={c} value={c}>
                            {ROTULO_COMPLEXIDADE[c]}
                          </option>
                        ))}
                      </select>
                      {escolha.locais.length === 0 && (
                        <span className="text-[11px] text-texto-2">Sem lugar no grafo</span>
                      )}
                      {escolha.locais.map((l) => (
                        <span
                          key={l.noId}
                          className="flex items-center gap-1 rounded-md border border-borda px-1.5 py-0.5 text-[11px] text-texto"
                        >
                          {l.nome}
                          <button
                            type="button"
                            aria-label={`Tirar ${l.nome}`}
                            className="text-texto-2 hover:text-texto"
                            onClick={() =>
                              mudar(i, { locais: escolha.locais.filter((x) => x.noId !== l.noId) })
                            }
                          >
                            <X size={11} strokeWidth={1.5} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        <div className="mt-3 flex flex-col gap-2 border-t border-borda pt-3">
          {sugeridos.map((g) => (
            <div
              key={g.map(chave).join('|')}
              className="flex items-center gap-2 text-[12px] text-texto-2"
            >
              <span className="flex-1">
                Estas issues têm a mesma raiz: {g.map((i) => `${i.repo}#${i.numero}`).join(', ')}.
              </span>
              <Botao type="button" tamanho="pequeno" variante="fantasma" onClick={() => juntar(g)}>
                Marcar e juntar a raiz
              </Botao>
            </div>
          ))}
          {grupos.map((g, n) => (
            <div key={g.join('|')} className="flex items-center gap-2 text-[12px] text-texto">
              <span className="flex-1">Uma tarefa só: {g.join(' + ')}</span>
              <Botao
                type="button"
                tamanho="pequeno"
                variante="fantasma"
                onClick={() => desfazer(n)}
              >
                Desfazer
              </Botao>
            </div>
          ))}
          {soltas.length >= 2 && (
            <div className="flex items-center gap-2 text-[12px] text-texto-2">
              <span className="flex-1">
                {cabeJuntar
                  ? 'Uma issue de cada repositório pode virar uma tarefa só.'
                  : 'Para juntar, marque uma issue de cada repositório.'}
              </span>
              <Botao
                type="button"
                tamanho="pequeno"
                variante="secundaria"
                disabled={!cabeJuntar}
                onClick={() => juntar(soltas)}
              >
                Juntar numa tarefa
              </Botao>
            </div>
          )}
          {comAchados.length > 0 && (
            <label className="flex items-start gap-2 text-[12px] text-texto">
              <input
                type="checkbox"
                className="mt-0.5 accent-primaria"
                checked={confirmar}
                onChange={(e) => setConfirmar(e.target.checked)}
              />
              Li os trechos suspeitos de {comAchados.map((i) => `#${i.numero}`).join(', ')} e quero
              importar mesmo assim.
            </label>
          )}
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao
              variante="primaria"
              disabled={ocupado || escolhidas.length === 0 || (comAchados.length > 0 && !confirmar)}
              carregando={acao === 'importar'}
              onClick={() => void importar()}
            >
              {acao === 'importar'
                ? 'Importando…'
                : escolhidas.length > 1
                  ? `Importar ${escolhidas.length} issues`
                  : 'Importar'}
            </Botao>
          </div>
        </div>
      </ConteudoDialogo>
    </Dialogo>
  );
}
