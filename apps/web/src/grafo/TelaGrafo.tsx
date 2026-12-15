'use client';

import {
  ESTADO_INDEXACAO_INICIAL,
  ROTULO_DO_TIPO,
  TIPOS_NO,
  type Aresta,
  type EstadoIndexacao,
  type Evento,
  type NoDetalhe,
  type NoResumo,
  type ProjetoDetalhe,
  type TipoNo,
} from '@bayeux/core';
import { Maximize2, Minus, Plus, RefreshCw, Search, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Carregando } from '@/componentes/Carregando';
import { Botao } from '@/componentes/ui/botao';
import { Entrada } from '@/componentes/ui/campo';
import { Segmentado } from '@/componentes/ui/segmentado';
import { useApp } from '@/estado/AppContexto';
import { ordenarPorPapel } from '@/workspaces/estado';
import { ResumosIA } from './ResumosIA';
import { cn } from '@/lib/utils';
import { NotaGrafo } from './NotaGrafo';
import { GRUPOS_DE_COR } from './cores';
import { VisaoGrafo, type ControleGrafo } from './VisaoGrafo';
import {
  TODOS,
  chaveEscolhaGrafo,
  idNoWorkspace,
  idOriginal,
  indicacaoDoRepo,
  juntarGrafos,
  lerEscolhaGrafo,
  resumoDosRepos,
} from './workspace';

/** "há 3 min", "há 2 h", "agora há pouco". */
export function tempoDesde(iso: string, agora = Date.now()): string {
  const segundos = Math.max(0, Math.round((agora - new Date(iso).getTime()) / 1000));
  if (segundos < 60) return 'agora há pouco';
  const minutos = Math.round(segundos / 60);
  if (minutos < 60) return `há ${minutos} min`;
  const horas = Math.round(minutos / 60);
  if (horas < 24) return `há ${horas} h`;
  const dias = Math.round(horas / 24);
  return `há ${dias} ${dias === 1 ? 'dia' : 'dias'}`;
}

function temaAtual(): string {
  return document.documentElement.dataset.tema ?? 'claro';
}

/**
 * Aba "Grafo do projeto". Num projeto comum, o grafo dele. No workspace (que não tem grafo próprio),
 * um seletor: todos os repositórios juntos ou um por vez.
 */
export function TelaGrafo({ projetoId, noInicial }: { projetoId: string; noInicial?: string }) {
  const { cliente, projetos } = useApp();
  const projeto = projetos.find((p) => p.id === projetoId);
  const [detalhe, setDetalhe] = useState<ProjetoDetalhe | null | undefined>(undefined);

  // A lista de projetos muda quando um repositório entra ou sai do workspace: relê o detalhe.
  useEffect(() => {
    if (!cliente) return;
    let ativo = true;
    cliente.obterProjeto(projetoId).then(
      (d) => ativo && setDetalhe(d),
      () => ativo && setDetalhe(null),
    );
    return () => {
      ativo = false;
    };
  }, [cliente, projetoId, projetos]);

  const fontes = useMemo<FonteGrafo[]>(() => [{ projetoId, repoId: null, disponivel: true }], [projetoId]);

  if (detalhe?.tipo === 'workspace') return <GrafoWorkspace detalhe={detalhe} noInicial={noInicial} />;
  if (detalhe === undefined && cliente) return <Carregando />;
  return <GrafoDasFontes titulo={`Grafo${projeto ? ` · ${projeto.nome}` : ''}`} fontes={fontes} todos={false} buscaEm={projetoId} noInicial={noInicial} />;
}

/** Workspace: seletor "Todos" · um item por repositório (infra → backend → frontend → outro), lembrado por workspace. */
function GrafoWorkspace({ detalhe, noInicial }: { detalhe: ProjetoDetalhe; noInicial?: string }) {
  const workspaceId = detalhe.projeto.id;
  const repos = useMemo(() => ordenarPorPapel(detalhe.repositorios ?? []), [detalhe.repositorios]);
  const idsRepos = repos.map((r) => r.id).join('\n');
  const [escolha, setEscolha] = useState<string>(() =>
    typeof window === 'undefined' ? TODOS : lerEscolhaGrafo(window.localStorage.getItem(chaveEscolhaGrafo(workspaceId)), repos.map((r) => r.id)),
  );
  const [estados, setEstados] = useState<Record<string, EstadoIndexacao>>({});
  const [noPedido, setNoPedido] = useState(noInicial);

  // Um repositório que saiu do workspace deixa de ser escolha.
  useEffect(() => {
    const ids = idsRepos.split('\n');
    setEscolha((atual) => (atual === TODOS || ids.includes(atual) ? atual : TODOS));
  }, [idsRepos]);

  const mudar = useCallback(
    (valor: string) => {
      setEscolha(valor);
      window.localStorage.setItem(chaveEscolhaGrafo(workspaceId), valor);
    },
    [workspaceId],
  );

  const aoMudarEstados = useCallback((novos: Record<string, EstadoIndexacao>) => setEstados((atual) => ({ ...atual, ...novos })), []);

  const fontes = useMemo<FonteGrafo[]>(
    () =>
      repos
        .filter((r) => escolha === TODOS || r.id === escolha)
        .map((r) => ({ projetoId: r.projetoId, repoId: r.id, disponivel: r.disponivel })),
    [repos, escolha],
  );

  const rotulo = (r: (typeof repos)[number]) => {
    const indicacao = indicacaoDoRepo({ disponivel: r.disponivel, estado: estados[r.projetoId] ?? null });
    return indicacao ? `${r.id} (${indicacao})` : r.id;
  };
  const opcoes = [{ valor: TODOS, rotulo: 'Todos' }, ...repos.map((r) => ({ valor: r.id, rotulo: rotulo(r) }))];
  const seletor =
    repos.length === 0 ? null : opcoes.length <= 6 ? (
      <Segmentado rotulo="Repositórios do grafo" valor={escolha} opcoes={opcoes} aoMudar={mudar} />
    ) : (
      <select
        aria-label="Repositórios do grafo"
        value={escolha}
        onChange={(e) => mudar(e.target.value)}
        className="h-8 rounded-md border border-borda bg-superficie px-1.5 text-[13px] text-texto"
      >
        {opcoes.map((o) => (
          <option key={o.valor} value={o.valor}>
            {o.rotulo}
          </option>
        ))}
      </select>
    );

  return (
    <GrafoDasFontes
      key={escolha}
      titulo={`Grafo · ${detalhe.projeto.nome}`}
      fontes={fontes}
      todos={escolha === TODOS}
      buscaEm={workspaceId}
      noInicial={noPedido}
      seletor={seletor}
      aoMudarEstados={aoMudarEstados}
      aoAbrirEmOutroRepo={(repoId, noId) => {
        setNoPedido(noId);
        mudar(repoId);
      }}
    />
  );
}

/** De onde vem o grafo: o projeto comum (sem `repoId`) ou um repositório do workspace. */
interface FonteGrafo {
  projetoId: string;
  repoId: string | null;
  /** `false` quando a pasta do repositório não está no disco: não busca o grafo nem reindexa. */
  disponivel: boolean;
}

type NoNaTela = NoResumo & { repoId?: string };
type Achado = NoResumo & { projetoId?: string; repoId?: string };

/**
 * Mapa navegável, busca, filtros por tipo e a nota do nó selecionado, para uma fonte (ids originais)
 * ou, com `todos`, para a união dos repositórios (ids prefixados com o repositório).
 */
function GrafoDasFontes({
  titulo,
  fontes,
  todos,
  buscaEm,
  noInicial,
  seletor,
  aoMudarEstados,
  aoAbrirEmOutroRepo,
}: {
  titulo: string;
  fontes: FonteGrafo[];
  todos: boolean;
  /** Projeto onde buscar nós (no workspace, o próprio workspace: a busca cobre todos os repositórios). */
  buscaEm: string;
  noInicial?: string;
  seletor?: ReactNode;
  aoMudarEstados?: (estados: Record<string, EstadoIndexacao>) => void;
  aoAbrirEmOutroRepo?: (repoId: string, noId: string) => void;
}) {
  const { cliente, ouvirEventos } = useApp();
  const [nos, setNos] = useState<NoNaTela[]>([]);
  const [arestas, setArestas] = useState<Aresta[]>([]);
  const [estados, setEstados] = useState<Record<string, EstadoIndexacao> | null>(null);
  const [progresso, setProgresso] = useState<Record<string, { processados: number; total: number }>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [tipos, setTipos] = useState<ReadonlySet<TipoNo>>(() => new Set(TIPOS_NO));
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [detalhe, setDetalhe] = useState<NoDetalhe | null>(null);
  const [carregandoNo, setCarregandoNo] = useState(false);
  const [termo, setTermo] = useState('');
  const [resultados, setResultados] = useState<Achado[] | null>(null);
  const [indiceResultado, setIndiceResultado] = useState(0);
  const [tema, setTema] = useState('claro');
  const [, forcarRelogio] = useState(0);
  const controle = useRef<ControleGrafo>(null);
  const idLista = useId();
  const pedidoNo = useRef(0);

  const disponiveis = useMemo(() => fontes.filter((f) => f.disponivel), [fontes]);
  const porProjeto = useMemo(() => new Map(fontes.map((f) => [f.projetoId, f])), [fontes]);
  const porRepo = useMemo(() => new Map(fontes.map((f) => [f.repoId, f])), [fontes]);
  /** Fonte e id original de um nó da tela. */
  const origem = useCallback(
    (id: string) => {
      if (!todos) return { fonte: fontes[0], noId: id };
      const { repoId, noId } = idOriginal(id);
      return { fonte: porRepo.get(repoId), noId };
    },
    [todos, fontes, porRepo],
  );
  const idNaTela = useCallback((fonte: FonteGrafo, noId: string) => (todos && fonte.repoId ? idNoWorkspace(fonte.repoId, noId) : noId), [todos]);

  const nomes = useMemo(() => new Map(nos.map((n) => [n.id, n])), [nos]);
  const contagem = useMemo(() => {
    const c = new Map<TipoNo, number>();
    for (const n of nos) c.set(n.tipo, (c.get(n.tipo) ?? 0) + 1);
    return c;
  }, [nos]);
  /** Em "Todos", cada repositório numa cor de borda (a ordem das fontes). */
  const grupos = useMemo(() => {
    if (!todos) return undefined;
    const indice = new Map(fontes.map((f, i) => [f.repoId, i]));
    return new Map(nos.map((n) => [n.id, indice.get(n.repoId ?? null) ?? 0]));
  }, [todos, fontes, nos]);

  // Tema: o Sigma precisa reler as cores quando ele muda.
  useEffect(() => {
    setTema(temaAtual());
    const observador = new MutationObserver(() => setTema(temaAtual()));
    observador.observe(document.documentElement, { attributes: true, attributeFilter: ['data-tema'] });
    return () => observador.disconnect();
  }, []);

  // "indexado há X" envelhece sozinho.
  useEffect(() => {
    const timer = setInterval(() => forcarRelogio((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (estados) aoMudarEstados?.(estados);
  }, [estados, aoMudarEstados]);

  const carregar = useCallback(async () => {
    if (!cliente) return undefined;
    const lidos = await Promise.all(
      disponiveis.map((f) =>
        cliente.obterGrafo(f.projetoId).then(
          (grafo) => ({ fonte: f, grafo, falha: null }),
          (e: unknown) => ({ fonte: f, grafo: null, falha: e instanceof ErroDaemon ? e.message : 'Não foi possível carregar o grafo.' }),
        ),
      ),
    );
    const novos: Record<string, EstadoIndexacao> = {};
    for (const l of lidos) if (l.grafo) novos[l.fonte.projetoId] = l.grafo.estado;
    if (todos) {
      const juntos = juntarGrafos(lidos.map((l) => ({ repoId: l.fonte.repoId ?? '', grafo: l.grafo })));
      setNos(juntos.nos);
      setArestas(juntos.arestas);
      const falhas = lidos.filter((l) => l.falha);
      setErro(falhas.length > 0 ? `Não foi possível carregar o grafo de ${falhas.map((l) => l.fonte.repoId).join(', ')}.` : null);
    } else {
      const lido = lidos[0];
      if (lido?.grafo) {
        setNos(lido.grafo.nos);
        setArestas(lido.grafo.arestas);
      }
      setErro(lido?.falha ?? null);
    }
    setEstados(novos);
    return novos;
  }, [cliente, disponiveis, todos]);

  const indexarFontes = useCallback(
    async (alvos: FonteGrafo[], completo: boolean) => {
      if (!cliente || alvos.length === 0) return;
      const feitos = await Promise.all(
        alvos.map((f) =>
          cliente.indexarGrafo(f.projetoId, completo).then(
            (estado) => ({ f, estado, falha: null }),
            (e: unknown) => ({ f, estado: null, falha: e instanceof ErroDaemon ? e.message : 'Não foi possível indexar.' }),
          ),
        ),
      );
      setEstados((atual) => {
        const novo = { ...(atual ?? {}) };
        for (const r of feitos) if (r.estado) novo[r.f.projetoId] = r.estado;
        return novo;
      });
      setProgresso((atual) => {
        const novo = { ...atual };
        for (const r of feitos) delete novo[r.f.projetoId];
        return novo;
      });
      const falhas = feitos.filter((r) => r.falha);
      if (falhas.length === 0) setErro(null);
      else if (!todos) setErro(falhas[0]!.falha);
      else setErro(`Não foi possível indexar ${falhas.map((r) => r.f.repoId).join(', ')}.`);
    },
    [cliente, todos],
  );

  // Carga inicial; o que nunca foi indexado começa a indexar sozinho.
  useEffect(() => {
    let ativo = true;
    void carregar().then((lidos) => {
      if (!ativo || !lidos) return;
      void indexarFontes(
        disponiveis.filter((f) => lidos[f.projetoId]?.status === 'nunca'),
        false,
      );
    });
    return () => {
      ativo = false;
    };
  }, [carregar, indexarFontes, disponiveis]);

  const carregarNo = useCallback(
    async (id: string) => {
      if (!cliente) return;
      const pedido = ++pedidoNo.current;
      const { fonte, noId } = origem(id);
      setCarregandoNo(true);
      try {
        if (!fonte) throw new Error('fonte');
        const d = await cliente.obterNo(fonte.projetoId, noId);
        if (pedido === pedidoNo.current) setDetalhe(d);
      } catch {
        if (pedido === pedidoNo.current) setDetalhe(null);
      } finally {
        if (pedido === pedidoNo.current) setCarregandoNo(false);
      }
    },
    [cliente, origem],
  );

  useEffect(() => {
    if (selecionado) void carregarNo(selecionado);
    else setDetalhe(null);
  }, [selecionado, carregarNo]);

  // Eventos ao vivo do grafo das fontes.
  const selecionadoRef = useRef(selecionado);
  selecionadoRef.current = selecionado;
  const nosRef = useRef(nos);
  nosRef.current = nos;
  useEffect(
    () =>
      ouvirEventos((evento: Evento) => {
        if (!evento.tipo.startsWith('grafo.') || !('projetoId' in evento)) return;
        const fonte = porProjeto.get(evento.projetoId);
        if (!fonte) return;
        const pid = fonte.projetoId;
        const daFonte = (n: NoNaTela) => !todos || n.repoId === fonte.repoId;
        switch (evento.tipo) {
          case 'grafo.indexacao.iniciada':
            setEstados((e) => ({ ...(e ?? {}), [pid]: { ...(e?.[pid] ?? ESTADO_INDEXACAO_INICIAL), status: 'indexando' } }));
            setProgresso((p) => {
              const novo = { ...p };
              delete novo[pid];
              return novo;
            });
            break;
          case 'grafo.indexacao.progresso':
            setProgresso((p) => ({ ...p, [pid]: { processados: evento.processados, total: evento.total } }));
            break;
          case 'grafo.indexacao.concluida': {
            setProgresso((p) => {
              const novo = { ...p };
              delete novo[pid];
              return novo;
            });
            setEstados((e) => ({ ...(e ?? {}), [pid]: evento.estado }));
            const daqui = nosRef.current.filter(daFonte);
            // Recarrega quando algo mudou ou quando há nós marcados que a reindexação confirmou iguais.
            if (
              evento.estado.totalNos !== daqui.length ||
              daqui.some((n) => n.desatualizado) ||
              Object.values(evento.alterados).some((l) => l.length > 0)
            ) {
              void carregar();
              const sel = selecionadoRef.current;
              if (sel) {
                const o = origem(sel);
                if (o.fonte === fonte && evento.alterados.removidos.includes(o.noId)) setSelecionado(null);
                else void carregarNo(sel);
              }
            }
            break;
          }
          case 'grafo.indexacao.falhou':
            setProgresso((p) => {
              const novo = { ...p };
              delete novo[pid];
              return novo;
            });
            setEstados((e) => ({
              ...(e ?? {}),
              [pid]: { ...(e?.[pid] ?? ESTADO_INDEXACAO_INICIAL), status: 'falhou', erro: evento.mensagem },
            }));
            break;
          case 'grafo.nos.desatualizados': {
            const ids = new Set(evento.ids.map((id) => idNaTela(fonte, id)));
            setNos((atual) => atual.map((n) => (ids.has(n.id) ? { ...n, desatualizado: true } : n)));
            const sel = selecionadoRef.current;
            if (sel && ids.has(sel)) setDetalhe((d) => (d ? { ...d, no: { ...d.no, desatualizado: true } } : d));
            break;
          }
          case 'grafo.nos.atualizados':
            // Já tratado em `grafo.indexacao.concluida`, que chega antes com os mesmos `alterados`.
            break;
          case 'grafo.resumos.atualizados': {
            // Um resumo novo pode ter entrado na nota aberta.
            const sel = selecionadoRef.current;
            if (sel) void carregarNo(sel);
            break;
          }
        }
      }),
    [ouvirEventos, porProjeto, todos, carregar, carregarNo, origem, idNaTela],
  );

  // Busca no daemon (sem acento e sem diferenciar maiúsculas), com uma pequena espera.
  useEffect(() => {
    const q = termo.trim();
    if (!cliente || q.length === 0) {
      setResultados(null);
      return;
    }
    let ativo = true;
    const timer = setTimeout(() => {
      cliente
        .buscarNos(buscaEm, q)
        .then((r) => {
          if (!ativo) return;
          setResultados(r);
          setIndiceResultado(0);
        })
        .catch(() => ativo && setResultados([]));
    }, 150);
    return () => {
      ativo = false;
      clearTimeout(timer);
    };
  }, [termo, cliente, buscaEm]);

  const selecionar = useCallback(
    (id: string | null, focar = false) => {
      setSelecionado(id);
      if (id && focar) {
        // O nó pode estar escondido pelo filtro: mostra o tipo dele.
        setTipos((atual) => {
          const tipo = nomes.get(id)?.tipo;
          return tipo && !atual.has(tipo) ? new Set([...atual, tipo]) : atual;
        });
        requestAnimationFrame(() => controle.current?.focar(id));
      }
    },
    [nomes],
  );

  // Nó pedido de fora (paleta de comandos ou busca em outro repositório): seleciona quando o grafo já tiver o nó.
  const noAplicado = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!noInicial || noAplicado.current === noInicial) return;
    // Em "Todos", o pedido pode vir com o id original (a paleta não sabe do prefixo): o primeiro repositório que o tiver.
    const alvo = nomes.has(noInicial) ? noInicial : todos ? nos.find((n) => idOriginal(n.id).noId === noInicial)?.id : undefined;
    if (!alvo) return;
    noAplicado.current = noInicial;
    selecionar(alvo, true);
  }, [noInicial, nomes, nos, todos, selecionar]);

  const escolherResultado = (r: Achado) => {
    setTermo('');
    setResultados(null);
    // No workspace, o resultado diz o repositório: em "Todos" foca o nó; num repositório, troca se for de outro.
    if (r.repoId) {
      const fonte = porRepo.get(r.repoId);
      if (!fonte) {
        aoAbrirEmOutroRepo?.(r.repoId, r.id);
        return;
      }
      selecionar(idNaTela(fonte, r.id), true);
      return;
    }
    selecionar(r.id, true);
  };

  const alternarTipo = (tipo: TipoNo) =>
    setTipos((atual) => {
      const novo = new Set(atual);
      if (novo.has(tipo)) novo.delete(tipo);
      else novo.add(tipo);
      return novo;
    });

  // Nota do nó selecionado: os nomes e os links são do repositório dele, com os ids originais.
  const repoSelecionado = selecionado ? origem(selecionado).fonte : undefined;
  const nomesDaNota = useMemo(() => {
    if (!todos) return nomes;
    const m = new Map<string, NoResumo>();
    for (const n of nos) if (n.repoId === repoSelecionado?.repoId) m.set(idOriginal(n.id).noId, { ...n, id: idOriginal(n.id).noId });
    return m;
  }, [todos, nomes, nos, repoSelecionado]);

  const listaEstados = fontes.map((f) => ({ fonte: f, estado: estados?.[f.projetoId] ?? null }));
  const indexando = listaEstados.some((e) => e.estado?.status === 'indexando');
  const progressos = Object.values(progresso);
  const totalProgresso = progressos.reduce((s, p) => s + p.total, 0);
  const percentual = totalProgresso > 0 ? Math.round((progressos.reduce((s, p) => s + p.processados, 0) / totalProgresso) * 100) : null;
  const tiposPresentes = TIPOS_NO.filter((t) => (contagem.get(t) ?? 0) > 0);
  const estadoUnico = todos ? null : (listaEstados[0]?.estado ?? null);
  const resumo = todos
    ? resumoDosRepos(
        listaEstados.map((e) => ({ repoId: e.fonte.repoId ?? '', disponivel: e.fonte.disponivel, estado: e.estado })),
        nos.length,
      )
    : estadoUnico?.concluidoEm
      ? `${nos.length} nós · indexado ${tempoDesde(estadoUnico.concluidoEm)}`
      : `${nos.length} nós`;
  const falhas = listaEstados.filter((e) => e.estado?.status === 'falhou');
  const avisoFalha =
    falhas.length === 0
      ? null
      : todos
        ? `A indexação falhou em ${falhas.map((e) => `${e.fonte.repoId} (${e.estado?.erro ?? 'erro desconhecido'})`).join(', ')}.`
        : `A indexação falhou: ${falhas[0]!.estado?.erro ?? 'erro desconhecido'}.`;
  const semFontes = fontes.length === 0;
  const semPasta = !semFontes && disponiveis.length === 0;
  const unica = !todos ? fontes[0] : undefined;
  const idDica = useId();

  let vazio: string;
  if (semFontes) vazio = 'Adicione repositórios ao workspace para ver o grafo.';
  else if (semPasta) vazio = `A pasta ${unica?.repoId ? `de ${unica.repoId} ` : ''}não está no disco. Ligue o volume ou ajuste o caminho no workspace.`;
  else if (indexando || estados === null) vazio = todos ? 'Montando o grafo dos repositórios…' : 'Montando o grafo do projeto…';
  else vazio = 'Nenhum nó encontrado. O indexador reconhece projetos TypeScript e JavaScript.';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-borda px-4 py-2">
        <h1 className="mr-2 truncate text-sm font-semibold text-texto">{titulo}</h1>
        {seletor}

        <div className="relative w-64">
          <Search size={14} strokeWidth={1.5} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-texto-2" />
          <Entrada
            role="combobox"
            aria-label="Buscar nó"
            aria-expanded={resultados !== null}
            aria-controls={idLista}
            aria-activedescendant={resultados?.[indiceResultado] ? `${idLista}-${indiceResultado}` : undefined}
            aria-autocomplete="list"
            placeholder="Buscar nó…"
            value={termo}
            onChange={(e) => setTermo(e.target.value)}
            onKeyDown={(e) => {
              if (!resultados || resultados.length === 0) {
                if (e.key === 'Escape') setTermo('');
                return;
              }
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setIndiceResultado((i) => Math.min(resultados.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setIndiceResultado((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const r = resultados[indiceResultado];
                if (r) escolherResultado(r);
              } else if (e.key === 'Escape') {
                setTermo('');
              }
            }}
            className="h-8 pl-8 text-[13px]"
          />
          {resultados !== null && (
            <ul
              id={idLista}
              role="listbox"
              aria-label="Resultados da busca"
              className="absolute top-full right-0 left-0 z-20 mt-1 max-h-80 overflow-auto rounded-lg border border-borda bg-superficie p-1 shadow-lg"
            >
              {resultados.length === 0 ? (
                <li className="px-2 py-1.5 text-[13px] text-texto-2">Nenhum nó encontrado.</li>
              ) : (
                resultados.map((r, i) => (
                  <li
                    key={`${r.repoId ?? ''}:${r.id}`}
                    id={`${idLista}-${i}`}
                    role="option"
                    aria-selected={i === indiceResultado}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => escolherResultado(r)}
                    onMouseEnter={() => setIndiceResultado(i)}
                    className={cn(
                      'flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px]',
                      i === indiceResultado ? 'bg-azul-claro text-texto' : 'text-texto',
                    )}
                  >
                    <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: `var(--no-${r.tipo})` }} />
                    <span className="truncate">{r.nome}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-texto-2">
                      {r.repoId ? `${r.repoId} · ` : ''}
                      {ROTULO_DO_TIPO[r.tipo]}
                    </span>
                  </li>
                ))
              )}
            </ul>
          )}
        </div>

        <div className="flex-1" />
        {unica?.disponivel ? (
          <ResumosIA projetoId={unica.projetoId} />
        ) : todos && !semFontes ? (
          <span title="Escolha um repositório">
            <Botao tamanho="pequeno" disabled aria-describedby={idDica}>
              <Sparkles strokeWidth={1.5} />
              Resumos com IA
            </Botao>
            <span id={idDica} className="sr-only">
              Escolha um repositório
            </span>
          </span>
        ) : null}
        <span className="text-[12px] text-texto-2" aria-live="polite">
          {indexando ? (percentual !== null ? `Indexando… ${percentual}%` : 'Indexando…') : resumo}
        </span>
        <Botao tamanho="pequeno" onClick={() => void indexarFontes(disponiveis, false)} disabled={indexando || !cliente || disponiveis.length === 0}>
          <RefreshCw strokeWidth={1.5} className={cn(indexando && 'animate-spin')} />
          Reindexar
        </Botao>
      </div>

      {indexando && (
        <div
          role="progressbar"
          aria-label="Progresso da indexação"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percentual ?? undefined}
          className="h-0.5 w-full bg-superficie-2"
        >
          <div className="h-full bg-primaria transition-[width]" style={{ width: `${percentual ?? 5}%` }} />
        </div>
      )}

      {(tiposPresentes.length > 0 || (todos && disponiveis.length > 1)) && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-borda px-4 py-2">
          <div role="group" aria-label="Filtrar por tipo" className="flex flex-wrap gap-1.5">
            {tiposPresentes.map((t) => {
              const ativo = tipos.has(t);
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={ativo}
                  onClick={() => alternarTipo(t)}
                  className={cn(
                    'flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] transicao transition-colors',
                    ativo ? 'border-borda bg-superficie text-texto' : 'border-transparent bg-transparent text-texto-2 line-through',
                  )}
                >
                  <span aria-hidden="true" className="size-2 rounded-full" style={{ background: `var(--no-${t})`, opacity: ativo ? 1 : 0.4 }} />
                  {ROTULO_DO_TIPO[t]}
                  <span className="text-texto-2">{contagem.get(t)}</span>
                </button>
              );
            })}
          </div>
          {todos && disponiveis.length > 1 && (
            <ul aria-label="Cor da borda de cada repositório" className="ml-auto flex flex-wrap items-center gap-3 text-[12px] text-texto-2">
              {fontes.map((f, i) =>
                f.disponivel ? (
                  <li key={f.projetoId} className="flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="size-2.5 rounded-full border-2 bg-transparent"
                      style={{ borderColor: `var(${GRUPOS_DE_COR[i % GRUPOS_DE_COR.length]})` }}
                    />
                    {f.repoId}
                  </li>
                ) : null,
              )}
            </ul>
          )}
        </div>
      )}

      {(erro || avisoFalha) && (
        <div className="px-4 pt-3">
          <Aviso>{erro ?? avisoFalha}</Aviso>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1 bg-superficie">
          {nos.length === 0 ? (
            <div className="flex h-full items-center justify-center p-6 text-center text-[13px] text-texto-2">{vazio}</div>
          ) : (
            <>
              <VisaoGrafo
                ref={controle}
                nos={nos}
                arestas={arestas}
                tiposVisiveis={tipos}
                selecionado={selecionado}
                aoSelecionar={(id) => selecionar(id)}
                tema={tema}
                grupos={grupos}
              />
              <div className="absolute right-3 bottom-3 flex flex-col gap-1 rounded-lg border border-borda bg-superficie p-1 shadow-sm">
                <Botao variante="fantasma" tamanho="icone" aria-label="Aproximar" onClick={() => controle.current?.aproximar()}>
                  <Plus strokeWidth={1.5} />
                </Botao>
                <Botao variante="fantasma" tamanho="icone" aria-label="Afastar" onClick={() => controle.current?.afastar()}>
                  <Minus strokeWidth={1.5} />
                </Botao>
                <Botao variante="fantasma" tamanho="icone" aria-label="Enquadrar o grafo" onClick={() => controle.current?.enquadrar()}>
                  <Maximize2 strokeWidth={1.5} />
                </Botao>
              </div>
            </>
          )}
        </div>

        {selecionado && (
          <aside aria-label="Nota do nó" className="w-96 shrink-0 overflow-y-auto border-l border-borda bg-fundo">
            <NotaGrafo
              detalhe={detalhe}
              carregando={carregandoNo}
              nomes={nomesDaNota}
              aoSelecionar={(id) => selecionar(todos && repoSelecionado ? idNaTela(repoSelecionado, id) : id, true)}
              aoFechar={() => setSelecionado(null)}
            />
          </aside>
        )}
      </div>
    </div>
  );
}
